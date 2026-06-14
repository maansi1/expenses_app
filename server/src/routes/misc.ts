import { Router } from 'express';
import multer from 'multer';
import { prisma } from '../db';
import { authMiddleware, AuthedRequest } from '../middleware/auth';
import { runImport } from '../services/importService';

const router = Router();
router.use(authMiddleware);
const upload = multer({ storage: multer.memoryStorage() });

// POST /groups/:groupId/settlements  { paidToId, amount, currency?, exchangeRate?, date, notes? }
// Manually record a settlement ("Aisha: who pays whom, done").
router.post('/groups/:groupId/settlements', async (req: AuthedRequest, res) => {
  const { paidToId, amount, currency = 'INR', exchangeRate = 1, date, notes } = req.body;
  if (!paidToId || !amount || !date) {
    return res.status(400).json({ error: 'paidToId, amount and date are required' });
  }
  const amountInr = Math.round(amount * exchangeRate * 100) / 100;

  const settlement = await prisma.settlement.create({
    data: {
      groupId: req.params.groupId,
      paidById: req.userId!,
      paidToId,
      date: new Date(date),
      amount,
      currency,
      exchangeRate,
      amountInr,
      notes,
    },
  });
  res.status(201).json(settlement);
});

// GET /groups/:groupId/settlements
router.get('/groups/:groupId/settlements', async (req, res) => {
  const settlements = await prisma.settlement.findMany({
    where: { groupId: req.params.groupId },
    include: {
      paidBy: { select: { id: true, name: true } },
      paidTo: { select: { id: true, name: true } },
    },
    orderBy: { date: 'asc' },
  });
  res.json(settlements);
});

// POST /groups/:groupId/import  (multipart form, field name "file")
// Runs the CSV importer and returns the full import report.
router.post('/groups/:groupId/import', upload.single('file'), async (req: AuthedRequest, res) => {
  if (!req.file) return res.status(400).json({ error: 'No file uploaded (expected field "file")' });

  const csvText = req.file.buffer.toString('utf-8');
  const { importBatchId, results } = await runImport(req.params.groupId, req.userId!, csvText);

  const summary = {
    totalRows: results.length,
    skipped: results.filter((r) => r.skipped).length,
    flagged: results.filter((r) => r.anomalies.some((a) => a.action === 'FLAGGED_FOR_REVIEW')).length,
    settlementsCreated: results.filter((r) => r.createdSettlementId).length,
    expensesCreated: results.filter((r) => r.createdExpenseId).length,
  };

  res.status(201).json({ importBatchId, summary, rows: results });
});

// GET /groups/:groupId/import-reports/:importBatchId
// Re-fetches a past import report (e.g. for the SCOPE.md deliverable / demo).
router.get('/groups/:groupId/import-reports/:importBatchId', async (req, res) => {
  const anomalies = await prisma.importAnomaly.findMany({
    where: { importBatchId: req.params.importBatchId },
    orderBy: { rowNumber: 'asc' },
  });
  res.json(anomalies);
});

export default router;
