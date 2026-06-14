import { SplitType } from '@prisma/client';

export interface SplitInput {
  userId: string;
  shareValue?: number; // % for PERCENTAGE, share count for SHARE, explicit amount for UNEQUAL
  excluded?: boolean;
  excludedReason?: string;
}

export interface ComputedSplit {
  userId: string;
  shareValue: number | null;
  amountInr: number;
  excluded: boolean;
  excludedReason?: string;
}

// Rounds to 2 decimals (paise). Any leftover paise from rounding is assigned
// to the FIRST included participant in the list, so totals always sum
// exactly to amountInr. This is a documented policy decision - see
// DECISIONS.md "Rounding".
export function roundToPaise(n: number): number {
  return Math.round(n * 100) / 100;
}

export function calculateSplits(
  amountInr: number,
  splitType: SplitType,
  participants: SplitInput[]
): ComputedSplit[] {
  const included = participants.filter((p) => !p.excluded);
  const excluded = participants.filter((p) => p.excluded);

  let computed: ComputedSplit[] = [];

  switch (splitType) {
    case 'EQUAL': {
      const n = included.length;
      const each = n > 0 ? roundToPaise(amountInr / n) : 0;
      computed = included.map((p) => ({
        userId: p.userId,
        shareValue: null,
        amountInr: each,
        excluded: false,
      }));
      break;
    }

    case 'PERCENTAGE': {
      computed = included.map((p) => ({
        userId: p.userId,
        shareValue: p.shareValue ?? 0,
        amountInr: roundToPaise((amountInr * (p.shareValue ?? 0)) / 100),
        excluded: false,
      }));
      break;
    }

    case 'SHARE': {
      const totalShares = included.reduce((sum, p) => sum + (p.shareValue ?? 0), 0);
      computed = included.map((p) => ({
        userId: p.userId,
        shareValue: p.shareValue ?? 0,
        amountInr:
          totalShares > 0 ? roundToPaise((amountInr * (p.shareValue ?? 0)) / totalShares) : 0,
        excluded: false,
      }));
      break;
    }

    case 'UNEQUAL': {
      // shareValue holds the explicit amount for each person
      computed = included.map((p) => ({
        userId: p.userId,
        shareValue: p.shareValue ?? 0,
        amountInr: roundToPaise(p.shareValue ?? 0),
        excluded: false,
      }));
      break;
    }
  }

  // Fix rounding drift: make the splits sum exactly to amountInr by
  // adjusting the first included participant's share.
  const sum = computed.reduce((s, c) => s + c.amountInr, 0);
  const drift = roundToPaise(amountInr - sum);
  if (computed.length > 0 && Math.abs(drift) >= 0.01) {
    computed[0].amountInr = roundToPaise(computed[0].amountInr + drift);
  }

  const excludedComputed: ComputedSplit[] = excluded.map((p) => ({
    userId: p.userId,
    shareValue: p.shareValue ?? null,
    amountInr: 0,
    excluded: true,
    excludedReason: p.excludedReason,
  }));

  return [...computed, ...excludedComputed];
}
