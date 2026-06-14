import { parse } from 'csv-parse/sync';
import { prisma } from '../db';
import { calculateSplits, SplitInput } from './splitCalculator';
import { SplitType } from '@prisma/client';

// ---------------------------------------------------------------------
// POLICY CONSTANTS - documented further in DECISIONS.md
// ---------------------------------------------------------------------

// Fixed exchange rate used for the whole CSV import (March 2026 trip).
// A real app might look up historical rates per-date; for this dataset we
// use one rate and flag every USD row so a human can confirm/adjust later.
const USD_TO_INR_RATE = 83.0;

// Name aliases seen in the CSV -> canonical name. Keys are lowercased.
// "Priya S" and "priya" both map to "Priya". Extend this list as new
// variants are found.
const NAME_ALIASES: Record<string, string> = {
  priya: 'Priya',
  'priya s': 'Priya',
  rohan: 'Rohan',
  aisha: 'Aisha',
  meera: 'Meera',
  dev: 'Dev',
  sam: 'Sam',
};

function normalizeName(raw: string): string {
  const key = raw.trim().toLowerCase();
  return NAME_ALIASES[key] || raw.trim();
}

// Normalizes a description for duplicate detection: lowercase, strip
// non-alphanumeric characters, collapse whitespace.
function normalizeDescription(desc: string): string {
  return desc
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

// Parses amount strings that may contain commas as thousands separators
// (e.g. "1,200") and rounds to 2 decimals (paise). Returns
// { value, wasReformatted } so callers can flag rounding/format fixes.
function parseAmount(raw: string): { value: number; wasReformatted: boolean } {
  const cleaned = raw.replace(/,/g, '').trim();
  const value = parseFloat(cleaned);
  const rounded = Math.round(value * 100) / 100;
  return { value: rounded, wasReformatted: rounded !== value || cleaned !== raw.trim() };
}

// Parses dates in the three formats seen in the CSV:
//  - YYYY-MM-DD            (ISO, unambiguous)
//  - DD/MM/YYYY            (the group's spreadsheet convention - day first)
//  - "Mon D" (e.g. "Mar 14") with no year - we infer the year from context
//    (the row's position in the CSV / surrounding dates), defaulting to 2026.
//
// POLICY: For DD/MM/YYYY we assume day-first (Indian convention), NOT
// US month-first. The one row where this is genuinely ambiguous
// ("04/05/2026") is caught separately by detectAmbiguousDate() and flagged
// rather than silently resolved.
function parseDate(raw: string, fallbackYear = 2026): { date: Date; ambiguous: boolean } {
  const trimmed = raw.trim();

  // YYYY-MM-DD
  let m = trimmed.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (m) {
    return { date: new Date(Date.UTC(+m[1], +m[2] - 1, +m[3])), ambiguous: false };
  }

  // DD/MM/YYYY
  m = trimmed.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
  if (m) {
    const day = +m[1];
    const month = +m[2];
    // Ambiguous if both day and month are <= 12 (could be swapped) AND
    // they differ - e.g. 04/05/2026 could be 4 May or 5 Apr.
    const ambiguous = day <= 12 && month <= 12 && day !== month;
    return { date: new Date(Date.UTC(+m[3], month - 1, day)), ambiguous };
  }

  // "Mon D" e.g. "Mar 14"
  m = trimmed.match(/^([A-Za-z]{3})\s+(\d{1,2})$/);
  if (m) {
    const months = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];
    const monthIdx = months.findIndex((mo) => mo.toLowerCase() === m![1].toLowerCase());
    return { date: new Date(Date.UTC(fallbackYear, monthIdx, +m[2])), ambiguous: false };
  }

  // Unparseable - fall back to "now" and let the row be flagged separately.
  return { date: new Date(), ambiguous: true };
}

export interface ImportRowResult {
  rowNumber: number;
  rawRow: Record<string, string>;
  anomalies: {
    type: string;
    description: string;
    action: string;
  }[];
  createdExpenseId?: string;
  createdSettlementId?: string;
  skipped?: boolean;
}

interface ImportContext {
  groupId: string;
  importedById: string;
  importBatchId: string;
  // canonical name -> userId, for users who are members of this group
  nameToUserId: Map<string, string>;
  // canonical name -> { joinedAt, leftAt } for membership-window checks
  membership: Map<string, { joinedAt: Date; leftAt: Date | null }>;
  // tracks normalized (date|description|payer) -> rowNumber, for duplicate detection
  seenDescriptions: Map<string, number>;
}

export async function runImport(
  groupId: string,
  importedById: string,
  csvText: string
): Promise<{ importBatchId: string; results: ImportRowResult[] }> {
  const records: Record<string, string>[] = parse(csvText, {
    columns: true,
    skip_empty_lines: true,
    trim: true,
  });

  const importBatch = await prisma.importBatch.create({
    data: { groupId, importedById, fileName: 'expenses_export.csv' },
  });

  const members = await prisma.groupMember.findMany({
    where: { groupId },
    include: { user: true },
  });

  const nameToUserId = new Map<string, string>();
  const membership = new Map<string, { joinedAt: Date; leftAt: Date | null }>();
  for (const m of members) {
    nameToUserId.set(m.user.name, m.userId);
    membership.set(m.user.name, { joinedAt: m.joinedAt, leftAt: m.leftAt });
  }

  const ctx: ImportContext = {
    groupId,
    importedById,
    importBatchId: importBatch.id,
    nameToUserId,
    membership,
    seenDescriptions: new Map(),
  };

  const results: ImportRowResult[] = [];

  for (let i = 0; i < records.length; i++) {
    const result = await processRow(records[i], i + 2, ctx); // +2 = header row + 1-indexing
    results.push(result);
  }

  return { importBatchId: importBatch.id, results };
}

async function logAnomaly(
  ctx: ImportContext,
  rowNumber: number,
  rawRow: Record<string, string>,
  type: string,
  description: string,
  action: string,
  relatedExpenseId?: string
) {
  await prisma.importAnomaly.create({
    data: {
      importBatchId: ctx.importBatchId,
      rowNumber,
      rawRow: JSON.stringify(rawRow),
      anomalyType: type,
      description,
      action: action as any,
      relatedExpenseId,
    },
  });
}

async function processRow(
  row: Record<string, string>,
  rowNumber: number,
  ctx: ImportContext
): Promise<ImportRowResult> {
  const anomalies: ImportRowResult['anomalies'] = [];
  const rawRow = row;

  const description = (row.description || '').trim();
  const notes = (row.notes || '').trim();

  // -------------------------------------------------------------
  // 1. DATE PARSING
  // -------------------------------------------------------------
  const { date, ambiguous: dateAmbiguous } = parseDate(row.date);
  if (dateAmbiguous) {
    anomalies.push({
      type: 'AMBIGUOUS_DATE',
      description: `Date "${row.date}" is ambiguous (could be read as DD/MM or MM/DD). Imported using day-first (DD/MM) convention; flagged for manual confirmation.`,
      action: 'FLAGGED_FOR_REVIEW',
    });
  }

  // -------------------------------------------------------------
  // 2. MISSING PAYER
  //    POLICY: cannot guess who paid. Skip the row entirely (don't
  //    create an expense), but log it prominently so a human can
  //    add it manually with the correct payer.
  // -------------------------------------------------------------
  const paidByRaw = (row.paid_by || '').trim();
  if (!paidByRaw) {
    await logAnomaly(
      ctx,
      rowNumber,
      rawRow,
      'MISSING_PAYER',
      `Row "${description}" on ${row.date} has no paid_by value. Note says: "${notes}". Skipped - cannot import an expense without knowing who paid.`,
      'SKIPPED'
    );
    return {
      rowNumber,
      rawRow,
      anomalies: [
        {
          type: 'MISSING_PAYER',
          description: 'No payer specified - row skipped, needs manual entry.',
          action: 'SKIPPED',
        },
      ],
      skipped: true,
    };
  }

  const paidByName = normalizeName(paidByRaw);
  if (paidByName !== paidByRaw) {
    anomalies.push({
      type: 'NAME_NORMALIZATION',
      description: `Payer name "${paidByRaw}" normalized to "${paidByName}".`,
      action: 'IMPORTED_WITH_FIX',
    });
  }
  const paidById = ctx.nameToUserId.get(paidByName);
  if (!paidById) {
    await logAnomaly(
      ctx,
      rowNumber,
      rawRow,
      'UNKNOWN_PAYER',
      `Payer "${paidByName}" is not a member of this group. Row skipped.`,
      'SKIPPED'
    );
    return {
      rowNumber,
      rawRow,
      anomalies: [
        { type: 'UNKNOWN_PAYER', description: `"${paidByName}" is not a group member.`, action: 'SKIPPED' },
      ],
      skipped: true,
    };
  }

  // -------------------------------------------------------------
  // 3. AMOUNT PARSING (commas, excess decimals)
  // -------------------------------------------------------------
  const { value: amount, wasReformatted } = parseAmount(row.amount || '0');
  if (wasReformatted) {
    anomalies.push({
      type: 'NUMBER_FORMAT',
      description: `Amount "${row.amount}" reformatted to ${amount} (removed thousands separators / rounded to paise).`,
      action: 'IMPORTED_WITH_FIX',
    });
  }

  // -------------------------------------------------------------
  // 4. ZERO AMOUNT
  //    POLICY: import as-is but flag. A zero-amount expense has no
  //    effect on balances but we keep it for audit (the notes often
  //    explain why, e.g. "counted twice earlier - fixing later").
  // -------------------------------------------------------------
  if (amount === 0) {
    anomalies.push({
      type: 'ZERO_AMOUNT',
      description: `Amount is 0. Notes: "${notes}". Imported with no effect on balances, kept for audit trail.`,
      action: 'IMPORTED_AS_IS',
    });
  }

  // -------------------------------------------------------------
  // 5. NEGATIVE AMOUNT (refund)
  //    POLICY: import as a normal expense with a negative amount.
  //    This reduces the payer's "amount paid" and reduces each
  //    participant's share proportionally - i.e. it nets directly
  //    against the original expense it refunds, which keeps every
  //    number traceable (Rohan's requirement).
  // -------------------------------------------------------------
  if (amount < 0) {
    anomalies.push({
      type: 'NEGATIVE_AMOUNT',
      description: `Negative amount (${amount}) treated as a refund: imported as a normal expense that reduces balances. Notes: "${notes}".`,
      action: 'IMPORTED_AS_IS',
    });
  }

  // -------------------------------------------------------------
  // 6. CURRENCY
  // -------------------------------------------------------------
  let currency = (row.currency || '').trim().toUpperCase();
  if (!currency) {
    currency = 'INR';
    anomalies.push({
      type: 'MISSING_CURRENCY',
      description: `No currency specified. Defaulted to INR. Notes: "${notes}". Flagged for confirmation.`,
      action: 'FLAGGED_FOR_REVIEW',
    });
  }

  let exchangeRate = 1;
  if (currency === 'USD') {
    exchangeRate = USD_TO_INR_RATE;
    anomalies.push({
      type: 'FOREIGN_CURRENCY',
      description: `USD amount converted to INR at a fixed rate of ${USD_TO_INR_RATE} (documented in DECISIONS.md). Flagged so this rate can be adjusted if needed.`,
      action: 'FLAGGED_FOR_REVIEW',
    });
  }

  const amountInr = Math.round(amount * exchangeRate * 100) / 100;

  // -------------------------------------------------------------
  // 7. SETTLEMENT-DISGUISED-AS-EXPENSE
  //    POLICY: if split_type is empty AND split_with names exactly one
  //    other person, this is a direct payment between two people, not
  //    a shared expense. Import as a Settlement: paidBy -> that person.
  //    Covers both "Rohan paid Aisha back" and "Sam deposit share".
  // -------------------------------------------------------------
  const splitTypeRaw = (row.split_type || '').trim().toLowerCase();
  const splitWithNames = (row.split_with || '')
    .split(';')
    .map((s) => s.trim())
    .filter(Boolean)
    .map(normalizeName);

  if (!splitTypeRaw && splitWithNames.length === 1) {
    const otherName = splitWithNames[0];
    const otherId = ctx.nameToUserId.get(otherName);
    if (!otherId) {
      await logAnomaly(
        ctx,
        rowNumber,
        rawRow,
        'UNKNOWN_SETTLEMENT_PARTY',
        `Settlement row references "${otherName}", who is not a group member. Skipped.`,
        'SKIPPED'
      );
      return {
        rowNumber,
        rawRow,
        anomalies: [{ type: 'UNKNOWN_SETTLEMENT_PARTY', description: `"${otherName}" not a member.`, action: 'SKIPPED' }],
        skipped: true,
      };
    }

    anomalies.push({
      type: 'SETTLEMENT_AS_EXPENSE',
      description: `Row has no split_type and a single split_with party ("${otherName}") - treated as a direct settlement (${paidByName} -> ${otherName}), not a shared expense.`,
      action: 'IMPORTED_AS_SETTLEMENT',
    });

    const settlement = await prisma.settlement.create({
      data: {
        groupId: ctx.groupId,
        paidById,
        paidToId: otherId,
        date,
        amount,
        currency,
        exchangeRate,
        amountInr,
        notes: `${description}${notes ? ' - ' + notes : ''}`,
        importBatchId: ctx.importBatchId,
      },
    });

    for (const a of anomalies) {
      await logAnomaly(ctx, rowNumber, rawRow, a.type, a.description, a.action, settlement.id);
    }

    return { rowNumber, rawRow, anomalies, createdSettlementId: settlement.id };
  }

  // -------------------------------------------------------------
  // 8. SPLIT TYPE
  // -------------------------------------------------------------
  let splitType: SplitType = 'EQUAL';
  if (splitTypeRaw === 'equal') splitType = 'EQUAL';
  else if (splitTypeRaw === 'unequal') splitType = 'UNEQUAL';
  else if (splitTypeRaw === 'percentage') splitType = 'PERCENTAGE';
  else if (splitTypeRaw === 'share') splitType = 'SHARE';
  else {
    anomalies.push({
      type: 'UNKNOWN_SPLIT_TYPE',
      description: `Unrecognized split_type "${row.split_type}". Defaulted to EQUAL.`,
      action: 'IMPORTED_WITH_FIX',
    });
  }

  // -------------------------------------------------------------
  // 9. SPLIT_TYPE vs SPLIT_DETAILS MISMATCH
  //    POLICY: the split_type column is authoritative. If split_details
  //    is also present for an EQUAL split, we ignore split_details and
  //    flag the mismatch rather than silently switching split types.
  // -------------------------------------------------------------
  const splitDetailsRaw = (row.split_details || '').trim();
  if (splitType === 'EQUAL' && splitDetailsRaw) {
    anomalies.push({
      type: 'SPLIT_TYPE_MISMATCH',
      description: `split_type is "equal" but split_details ("${splitDetailsRaw}") is also present. split_type was treated as authoritative; split_details ignored. Flagged for review.`,
      action: 'FLAGGED_FOR_REVIEW',
    });
  }

  // Parse split_details into a name -> value map for UNEQUAL/PERCENTAGE/SHARE
  const detailMap = new Map<string, number>();
  if (splitDetailsRaw) {
    for (const part of splitDetailsRaw.split(';')) {
      const m = part.trim().match(/^(.+?)\s+([\d.]+)%?$/);
      if (m) detailMap.set(normalizeName(m[1]), parseFloat(m[2]));
    }
  }

  // -------------------------------------------------------------
  // 10. PARTICIPANTS: resolve names, check group membership window,
  //     and drop unknown (non-member) participants.
  // -------------------------------------------------------------
  const participants: SplitInput[] = [];
  for (const name of splitWithNames) {
    const userId = ctx.nameToUserId.get(name);

    if (!userId) {
      // Non-member referenced in split_with (e.g. "Dev's friend Kabir")
      anomalies.push({
        type: 'NON_MEMBER_IN_SPLIT',
        description: `"${name}" appears in split_with but is not a group member. Excluded from the split - their share is redistributed among the remaining participants.`,
        action: 'FLAGGED_FOR_REVIEW',
      });
      continue; // not added to participants at all -> excluded from denominator too
    }

    // Check membership window: was this person an active member on the
    // expense date? If not (e.g. Meera listed on an April expense after
    // she moved out), exclude them from the split but keep them visible
    // in the row for audit.
    const win = ctx.membership.get(name);
    let excluded = false;
    let excludedReason: string | undefined;
    if (win) {
      if (date < win.joinedAt || (win.leftAt && date > win.leftAt)) {
        excluded = true;
        excludedReason = `${name} was not an active group member on ${date.toISOString().slice(0, 10)}`;
        anomalies.push({
          type: 'STALE_MEMBER_IN_SPLIT',
          description: `${name} is listed in split_with for an expense dated ${row.date}, but was not an active member of the group on that date. Excluded from this expense's split.`,
          action: 'FLAGGED_FOR_REVIEW',
        });
      }
    }

    participants.push({
      userId,
      shareValue: detailMap.get(name),
      excluded,
      excludedReason,
    });
  }

  if (participants.filter((p) => !p.excluded).length === 0) {
    await logAnomaly(
      ctx,
      rowNumber,
      rawRow,
      'NO_VALID_PARTICIPANTS',
      `After resolving names, no valid (active member) participants remain for this row. Skipped.`,
      'SKIPPED'
    );
    return {
      rowNumber,
      rawRow,
      anomalies: [{ type: 'NO_VALID_PARTICIPANTS', description: 'No valid participants.', action: 'SKIPPED' }],
      skipped: true,
    };
  }

  // -------------------------------------------------------------
  // 11. PERCENTAGE SUM CHECK
  //     POLICY: do not silently rescale percentages. Import the
  //     literal percentages given (so the math is traceable) and
  //     flag if they don't sum to 100.
  // -------------------------------------------------------------
  if (splitType === 'PERCENTAGE') {
    const total = participants
      .filter((p) => !p.excluded)
      .reduce((s, p) => s + (p.shareValue ?? 0), 0);
    if (Math.abs(total - 100) > 0.01) {
      anomalies.push({
        type: 'PERCENTAGE_MISMATCH',
        description: `Percentages sum to ${total}%, not 100%. Imported as literally entered (not rescaled). Flagged for review.`,
        action: 'FLAGGED_FOR_REVIEW',
      });
    }
  }

  // -------------------------------------------------------------
  // 12. DUPLICATE DETECTION
  //     POLICY: a row is a "possible duplicate" if another row has the
  //     same date + payer + normalized description (regardless of
  //     amount). We import BOTH rows but flag them - we never silently
  //     drop data (Meera's requirement: approve any deletion herself).
  // -------------------------------------------------------------
  const dupKey = `${date.toISOString().slice(0, 10)}|${paidByName}|${normalizeDescription(description)}`;
  // Also check the cross-payer "same event logged twice" case (Thalassa
  // dinner) by date + normalized description only.
  const looseDupKey = `${date.toISOString().slice(0, 10)}|${normalizeDescription(description)}`;

  let duplicateFlag: string | null = null;
  if (ctx.seenDescriptions.has(dupKey)) {
    duplicateFlag = `Possible duplicate of row ${ctx.seenDescriptions.get(dupKey)} (same date, payer, and description).`;
  } else if (ctx.seenDescriptions.has(looseDupKey)) {
    duplicateFlag = `Possible duplicate of row ${ctx.seenDescriptions.get(looseDupKey)} (same date and similar description, different payer/amount - may be the same event logged twice).`;
  }
  ctx.seenDescriptions.set(dupKey, rowNumber);
  ctx.seenDescriptions.set(looseDupKey, rowNumber);

  if (duplicateFlag) {
    anomalies.push({
      type: 'DUPLICATE_EXPENSE',
      description: `${duplicateFlag} Both rows imported; neither deleted automatically. A user can mark one as a duplicate (which excludes it from balances but keeps it for audit) in the UI.`,
      action: 'FLAGGED_FOR_REVIEW',
    });
  }

  // -------------------------------------------------------------
  // CREATE THE EXPENSE
  // -------------------------------------------------------------
  const splits = calculateSplits(amountInr, splitType, participants);
  const flagged = anomalies.some((a) => a.action === 'FLAGGED_FOR_REVIEW');

  const expense = await prisma.expense.create({
    data: {
      groupId: ctx.groupId,
      description,
      date,
      amount,
      currency,
      exchangeRate,
      amountInr,
      paidById,
      splitType,
      notes,
      flagged,
      flagReason: flagged ? anomalies.map((a) => a.description).join(' | ') : null,
      importBatchId: ctx.importBatchId,
      splits: {
        create: splits.map((s) => ({
          userId: s.userId,
          shareValue: s.shareValue,
          amountInr: s.amountInr,
          excluded: s.excluded,
          excludedReason: s.excludedReason,
        })),
      },
    },
  });

  for (const a of anomalies) {
    await logAnomaly(ctx, rowNumber, rawRow, a.type, a.description, a.action, expense.id);
  }

  return { rowNumber, rawRow, anomalies, createdExpenseId: expense.id };
}
