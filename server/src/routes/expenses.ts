import { Router } from 'express';
import { prisma } from '../db';
import { authMiddleware, AuthedRequest } from '../middleware/auth';
import { calculateSplits, SplitInput } from '../services/splitCalculator';
import { getGroupBalances, simplifyDebts } from '../services/balanceService';
import { SplitType } from '@prisma/client';

const router = Router();
router.use(authMiddleware);

// GET /groups/:groupId/expenses
router.get('/groups/:groupId/expenses', async (req, res) => {
  const expenses = await prisma.expense.findMany({
    where: { groupId: req.params.groupId },
    include: { splits: { include: { user: { select: { id: true, name: true } } } }, paidBy: { select: { id: true, name: true } } },
    orderBy: { date: 'asc' },
  });
  res.json(expenses);
});

// POST /groups/:groupId/expenses
// body: {
//   description, date, amount, currency, exchangeRate (default 1),
//   paidById, splitType, notes,
//   participants: [{ userId, shareValue?, excluded?, excludedReason? }]
// }
// amountInr is computed server-side as amount * exchangeRate, then splits
// are computed from amountInr using splitCalculator.
router.post('/groups/:groupId/expenses', async (req: AuthedRequest, res) => {
  const {
    description,
    date,
    amount,
    currency = 'INR',
    exchangeRate = 1,
    paidById,
    splitType,
    notes,
    participants,
  } = req.body as {
    description: string;
    date: string;
    amount: number;
    currency?: string;
    exchangeRate?: number;
    paidById: string;
    splitType: SplitType;
    notes?: string;
    participants: SplitInput[];
  };

  if (!description || !date || amount == null || !paidById || !splitType || !participants) {
    return res.status(400).json({ error: 'Missing required expense fields' });
  }

  const amountInr = Math.round(amount * exchangeRate * 100) / 100;
  const splits = calculateSplits(amountInr, splitType, participants);

  const expense = await prisma.expense.create({
    data: {
      groupId: req.params.groupId,
      description,
      date: new Date(date),
      amount,
      currency,
      exchangeRate,
      amountInr,
      paidById,
      splitType,
      notes,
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
    include: { splits: true },
  });

  res.status(201).json(expense);
});

// PATCH /expenses/:id  - edit an expense (e.g. fix a flagged anomaly)
// Recomputes splits if amount/splitType/participants change.
router.patch('/expenses/:id', async (req, res) => {
  const existing = await prisma.expense.findUnique({
    where: { id: req.params.id },
    include: { splits: true },
  });
  if (!existing) return res.status(404).json({ error: 'Expense not found' });

  const {
    description,
    date,
    amount,
    currency,
    exchangeRate,
    paidById,
    splitType,
    notes,
    ignored,
    participants,
  } = req.body;

  const newAmount = amount ?? existing.amount;
  const newRate = exchangeRate ?? existing.exchangeRate;
  const newAmountInr = Math.round(newAmount * newRate * 100) / 100;
  const newSplitType = splitType ?? existing.splitType;

  let splits;
  if (participants) {
    splits = calculateSplits(newAmountInr, newSplitType, participants);
  } else {
    // re-run with existing participants but new total, preserving shareValue
    splits = calculateSplits(
      newAmountInr,
      newSplitType,
      existing.splits.map((s) => ({
        userId: s.userId,
        shareValue: s.shareValue ?? undefined,
        excluded: s.excluded,
        excludedReason: s.excludedReason ?? undefined,
      }))
    );
  }

  await prisma.expenseSplit.deleteMany({ where: { expenseId: existing.id } });

  const updated = await prisma.expense.update({
    where: { id: existing.id },
    data: {
      description: description ?? existing.description,
      date: date ? new Date(date) : existing.date,
      amount: newAmount,
      currency: currency ?? existing.currency,
      exchangeRate: newRate,
      amountInr: newAmountInr,
      paidById: paidById ?? existing.paidById,
      splitType: newSplitType,
      notes: notes ?? existing.notes,
      ignored: ignored ?? existing.ignored,
      flagged: false, // editing resolves the flag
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
    include: { splits: true },
  });

  res.json(updated);
});

// GET /groups/:groupId/balances - per-member net balance + simplified debts
router.get('/groups/:groupId/balances', async (req, res) => {
  const balances = await getGroupBalances(req.params.groupId);
  const suggestions = simplifyDebts(balances);
  res.json({ balances, suggestions });
});

// GET /users/:userId/balance-summary - across all groups
router.get('/users/:userId/balance-summary', async (req, res) => {
  const memberships = await prisma.groupMember.findMany({
    where: { userId: req.params.userId, leftAt: null },
    include: { group: true },
  });

  const result = [];
  for (const m of memberships) {
    const balances = await getGroupBalances(m.groupId);
    const mine = balances.find((b) => b.userId === req.params.userId);
    result.push({ groupId: m.groupId, groupName: m.group.name, balanceInr: mine?.balanceInr ?? 0 });
  }
  res.json(result);
});

export default router;
