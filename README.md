# Flat Expenses App

A shared-expenses app for a group of flatmates with changing membership over
time, multi-currency expenses, multiple split types, and an importer for a
messy historical spreadsheet export.

## Stack

- **Backend:** Node.js + Express + TypeScript, Prisma ORM, PostgreSQL
- **Frontend:** React (Vite) + React Router
- **Auth:** JWT (email/password, bcrypt-hashed)

## AI tools used

Claude (Anthropic) was used as a development collaborator for scaffolding,
the import-anomaly logic, and documentation drafts. See `AI_USAGE.md` for
prompts and specific corrections made to its output.

## Project structure

```
server/   Express API, Prisma schema, importer, seed script
client/   React frontend (Vite)
```

## Setup

### 1. Database

You need a PostgreSQL database (local, Docker, or a free hosted instance
e.g. Neon/Supabase/Railway).

```bash
# example with Docker
docker run --name expenses-db -e POSTGRES_PASSWORD=postgres -e POSTGRES_DB=expenses -p 5432:5432 -d postgres
```

### 2. Backend

```bash
cd server
cp .env.example .env
# edit .env: set DATABASE_URL to your Postgres connection string,
# and JWT_SECRET to any random string

npm install
npx prisma migrate dev --name init
npm run seed     # creates the 6 flatmates + "Flat 4B" group with correct
                  # membership windows (Meera left, Dev's two visits, Sam joined)
npm run dev       # starts API on http://localhost:4000
```

Seeded login (all users, password `password123`):
- aisha@flat.test
- rohan@flat.test
- priya@flat.test
- meera@flat.test
- dev@flat.test
- sam@flat.test

### 3. Frontend

```bash
cd client
npm install
npm run dev       # starts on http://localhost:5173
```

If your API isn't on `http://localhost:4000`, set `VITE_API_URL` in a
`client/.env` file.

### 4. Importing the CSV

1. Log in as any seeded user.
2. Open the "Flat 4B" group (created by the seed script).
3. Go to the **Import CSV** tab and upload `expenses_export.csv` exactly as
   provided.
4. Review the import report — every detected anomaly is listed with the
   action taken. See `SCOPE.md` for the full anomaly log and `DECISIONS.md`
   for why each policy was chosen.

## Deployment

(Fill in once deployed — e.g. backend on Railway/Render, frontend on Vercel/
Netlify, DB on Neon. Update `VITE_API_URL` and `DATABASE_URL`/`JWT_SECRET`
env vars accordingly.)
