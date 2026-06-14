import bcrypt from 'bcryptjs';
import { prisma } from '../src/db';

// Membership windows are based on the story in the assignment + notes in
// the CSV:
//  - Aisha, Rohan, Priya: present for the whole period.
//  - Meera: present from Feb 1, moved out end of March (her farewell
//    dinner is dated 2026-03-28, so we use that as her last day).
//  - Dev: visited for the Feb 8 weekend AND the Mar 8-14 Goa trip. We
//    model this as TWO membership periods (join/leave/rejoin), which the
//    schema supports.
//  - Sam: moved in mid-April (deposit expense dated 2026-04-08).
const PEOPLE = [
  { name: 'Aisha', email: 'aisha@flat.test' },
  { name: 'Rohan', email: 'rohan@flat.test' },
  { name: 'Priya', email: 'priya@flat.test' },
  { name: 'Meera', email: 'meera@flat.test' },
  { name: 'Dev', email: 'dev@flat.test' },
  { name: 'Sam', email: 'sam@flat.test' },
];

const DEFAULT_PASSWORD = 'password123';

async function main() {
  const passwordHash = await bcrypt.hash(DEFAULT_PASSWORD, 10);

  const users: Record<string, { id: string }> = {};
  for (const p of PEOPLE) {
    const user = await prisma.user.upsert({
      where: { email: p.email },
      update: {},
      create: { name: p.name, email: p.email, passwordHash },
    });
    users[p.name] = user;
  }

  const group = await prisma.group.create({ data: { name: 'Flat 4B' } });

  const memberships: { name: string; joinedAt: string; leftAt?: string }[] = [
    { name: 'Aisha', joinedAt: '2026-02-01' },
    { name: 'Rohan', joinedAt: '2026-02-01' },
    { name: 'Priya', joinedAt: '2026-02-01' },
    { name: 'Meera', joinedAt: '2026-02-01', leftAt: '2026-03-28' },
    // Dev: weekend visit
    { name: 'Dev', joinedAt: '2026-02-08', leftAt: '2026-02-08' },
    // Dev: Goa trip
    { name: 'Dev', joinedAt: '2026-03-08', leftAt: '2026-03-14' },
    { name: 'Sam', joinedAt: '2026-04-08' },
  ];

  for (const m of memberships) {
    await prisma.groupMember.create({
      data: {
        groupId: group.id,
        userId: users[m.name].id,
        joinedAt: new Date(m.joinedAt),
        leftAt: m.leftAt ? new Date(m.leftAt) : null,
      },
    });
  }

  console.log('Seed complete.');
  console.log('Group ID:', group.id);
  console.log('All users have password:', DEFAULT_PASSWORD);
  for (const p of PEOPLE) {
    console.log(`  ${p.name}: ${p.email}`);
  }
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
