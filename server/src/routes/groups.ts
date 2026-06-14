import { Router } from 'express';
import { prisma } from '../db';
import { authMiddleware, AuthedRequest } from '../middleware/auth';

const router = Router();
router.use(authMiddleware);

// POST /groups  { name, memberEmails: string[] }
// Creates a group and adds the creator + any given member emails as members
// with joinedAt = now. (For backdated joins, e.g. during CSV import, see
// the import service which sets joinedAt explicitly.)
router.post('/', async (req: AuthedRequest, res) => {
  const { name, memberEmails = [] } = req.body;
  if (!name) return res.status(400).json({ error: 'name is required' });

  const group = await prisma.group.create({ data: { name } });

  const now = new Date();
  const emails: string[] = Array.from(new Set([...memberEmails]));
  const users = await prisma.user.findMany({ where: { email: { in: emails } } });

  const memberUserIds = new Set(users.map((u) => u.id));
  memberUserIds.add(req.userId!); // creator is always a member

  await prisma.groupMember.createMany({
    data: Array.from(memberUserIds).map((userId) => ({
      groupId: group.id,
      userId,
      joinedAt: now,
    })),
  });

  res.status(201).json(group);
});

// GET /groups - groups the current user belongs to (active membership)
router.get('/', async (req: AuthedRequest, res) => {
  const memberships = await prisma.groupMember.findMany({
    where: { userId: req.userId, leftAt: null },
    include: { group: true },
  });
  res.json(memberships.map((m) => m.group));
});

// GET /groups/:id - group detail including full membership history
router.get('/:id', async (req, res) => {
  const group = await prisma.group.findUnique({
    where: { id: req.params.id },
    include: {
      members: { include: { user: { select: { id: true, name: true, email: true } } } },
    },
  });
  if (!group) return res.status(404).json({ error: 'Group not found' });
  res.json(group);
});

// POST /groups/:id/members  { email, joinedAt? }
// Add a new member to the group. Used for both "Sam moved in" and ad-hoc adds.
router.post('/:id/members', async (req, res) => {
  const { email, joinedAt } = req.body;
  const user = await prisma.user.findUnique({ where: { email } });
  if (!user) return res.status(404).json({ error: 'No user with that email' });

  const member = await prisma.groupMember.create({
    data: {
      groupId: req.params.id,
      userId: user.id,
      joinedAt: joinedAt ? new Date(joinedAt) : new Date(),
    },
  });
  res.status(201).json(member);
});

// PATCH /groups/:id/members/:memberId  { leftAt }
// Record that a member left the group (e.g. "Meera moved out end of March").
// We don't delete the row - membership history is needed to correctly
// attribute past expenses, which is why this is a date range, not a flag.
router.patch('/:id/members/:memberId', async (req, res) => {
  const { leftAt } = req.body;
  if (!leftAt) return res.status(400).json({ error: 'leftAt is required' });

  const member = await prisma.groupMember.update({
    where: { id: req.params.memberId },
    data: { leftAt: new Date(leftAt) },
  });
  res.json(member);
});

export default router;
