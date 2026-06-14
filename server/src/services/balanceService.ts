import { prisma } from '../db';

export interface MemberBalance {
  userId: string;
  name: string;
  balanceInr: number; // positive = group owes this person, negative = this person owes the group
}

export interface SettlementSuggestion {
  fromUserId: string;
  fromName: string;
  toUserId: string;
  toName: string;
  amountInr: number;
}

// Net balance per member of a group:
//   + amount they paid for expenses (not ignored)
//   - amount they owe via splits (excluded splits don't count)
//   + amount they received via settlements
//   - amount they paid out via settlements
export async function getGroupBalances(groupId: string): Promise<MemberBalance[]> {
  const members = await prisma.groupMember.findMany({
    where: { groupId },
    include: { user: true },
  });

  // Use a map keyed by userId in case the same user has multiple membership
  // periods (left and rejoined).
  const balances = new Map<string, MemberBalance>();
  for (const m of members) {
    if (!balances.has(m.userId)) {
      balances.set(m.userId, { userId: m.userId, name: m.user.name, balanceInr: 0 });
    }
  }

  const expenses = await prisma.expense.findMany({
    where: { groupId, ignored: false },
    include: { splits: true },
  });

  for (const exp of expenses) {
    const payer = balances.get(exp.paidById);
    if (payer) payer.balanceInr += exp.amountInr;

    for (const split of exp.splits) {
      if (split.excluded) continue;
      const person = balances.get(split.userId);
      if (person) person.balanceInr -= split.amountInr;
    }
  }

  const settlements = await prisma.settlement.findMany({ where: { groupId } });
  for (const s of settlements) {
    const payer = balances.get(s.paidById);
    const receiver = balances.get(s.paidToId);
    if (payer) payer.balanceInr -= s.amountInr;
    if (receiver) receiver.balanceInr += s.amountInr;
  }

  return Array.from(balances.values()).map((b) => ({
    ...b,
    balanceInr: Math.round(b.balanceInr * 100) / 100,
  }));
}

// Greedy debt simplification: repeatedly match the largest debtor with the
// largest creditor. Minimizes the number of "who pays whom" transactions,
// which is what Aisha asked for ("one number per person... done").
export function simplifyDebts(balances: MemberBalance[]): SettlementSuggestion[] {
  const debtors = balances
    .filter((b) => b.balanceInr < -0.005)
    .map((b) => ({ ...b }))
    .sort((a, b) => a.balanceInr - b.balanceInr); // most negative first

  const creditors = balances
    .filter((b) => b.balanceInr > 0.005)
    .map((b) => ({ ...b }))
    .sort((a, b) => b.balanceInr - a.balanceInr); // most positive first

  const suggestions: SettlementSuggestion[] = [];
  let i = 0;
  let j = 0;

  while (i < debtors.length && j < creditors.length) {
    const debtor = debtors[i];
    const creditor = creditors[j];
    const amount = Math.min(-debtor.balanceInr, creditor.balanceInr);
    const rounded = Math.round(amount * 100) / 100;

    if (rounded > 0) {
      suggestions.push({
        fromUserId: debtor.userId,
        fromName: debtor.name,
        toUserId: creditor.userId,
        toName: creditor.name,
        amountInr: rounded,
      });
    }

    debtor.balanceInr += rounded;
    creditor.balanceInr -= rounded;

    if (Math.abs(debtor.balanceInr) < 0.005) i++;
    if (Math.abs(creditor.balanceInr) < 0.005) j++;
  }

  return suggestions;
}
