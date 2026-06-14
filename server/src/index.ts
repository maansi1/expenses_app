import express from 'express';
import cors from 'cors';
import dotenv from 'dotenv';
import authRoutes from './routes/auth';
import groupRoutes from './routes/groups';
import expenseRoutes from './routes/expenses';
import miscRoutes from './routes/misc';

dotenv.config();

const app = express();
app.use(cors());
app.use(express.json());

app.use('/auth', authRoutes);
app.use('/groups', groupRoutes);
app.use('/', expenseRoutes); // mounts /groups/:groupId/expenses, /expenses/:id, /groups/:groupId/balances, /users/:id/balance-summary
app.use('/', miscRoutes);    // mounts /groups/:groupId/settlements, /groups/:groupId/import

app.get('/health', (_req, res) => res.json({ ok: true }));

const PORT = process.env.PORT || 4000;
app.listen(PORT, () => console.log(`Server running on port ${PORT}`));
