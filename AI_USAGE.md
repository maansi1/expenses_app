# AI_USAGE.md

## Tool used

**Claude (Anthropic)** — used throughout the project as a pair-programmer
and sounding board. All code was reviewed, understood, and in several cases
corrected before committing.

---

## Key prompts

1. *"Here is a CSV of shared expenses. List every data problem you can
   find."* — used early to get a fast anomaly inventory before writing any
   code. I then went through the list and added several the AI missed (the
   ambiguous `04/05/2026` date and the `split_type`/`split_details` mismatch
   were initially skipped).

2. *"Design a Prisma schema for a shared expenses app where group membership
   is time-bounded."* — produced the initial `GroupMember` shape with
   `joinedAt`/`leftAt`. I changed the unique constraint from
   `@@unique([groupId, userId])` to `@@unique([groupId, userId, joinedAt])`
   because the original would have broken for Dev's two separate visits
   (same group + same user, but two different membership periods).

3. *"Write an Express route that computes per-member balances and then
   simplifies debts into the minimum number of payments."* — produced a
   working greedy algorithm. I verified it by hand against a simple 3-person
   example before trusting it.

---

## Three cases where the AI produced something wrong

### Case 1: Wrong uniqueness constraint on GroupMember

**What the AI produced:**
```prisma
model GroupMember {
  @@unique([groupId, userId])
}
```

**Why it was wrong:**
Dev visits twice (Feb 8 weekend + Goa trip March 8–14). Two membership rows
with the same `(groupId, userId)` pair would violate this constraint, so
Dev's second visit would crash the seed script.

**What I changed:**
```prisma
@@unique([groupId, userId, joinedAt])
```
Now each visit is a distinct row, and the uniqueness check guards against
accidentally adding the same membership period twice.

---

### Case 2: Balance formula treated settlements as reducing the payer's paid-total (wrong direction)

**What the AI produced (in balanceService.ts initially):**
```ts
// settlements
const payer = balances.get(s.paidById);
const receiver = balances.get(s.paidToId);
if (payer) payer.balanceInr += s.amountInr;   // ← AI had this as +
if (receiver) receiver.balanceInr -= s.amountInr; // ← and this as -
```

**Why it was wrong:**
If Rohan pays Aisha ₹5000 to settle a debt, Rohan's balance should go *down*
by ₹5000 (he's paid out money) and Aisha's should go *up* (she received
money). The AI had the signs backwards — it was treating a settlement the
same as paying for a shared expense, which doesn't make sense.

**What I changed:**
```ts
if (payer) payer.balanceInr -= s.amountInr;   // paying out → balance drops
if (receiver) receiver.balanceInr += s.amountInr; // receiving → balance rises
```
I caught this by tracing through the Feb 25 settlement manually:
Rohan's balance before = +X, after paying Aisha ₹5000 it should be X−5000,
not X+5000.

---

### Case 3: Duplicate detection used exact string match instead of normalized match

**What the AI produced:**
```ts
const dupKey = `${date}|${row.paid_by}|${row.description}`;
```

**Why it was wrong:**
"Dinner at Marina Bites" and "dinner - marina bites" would not match because
the raw strings differ in case and punctuation. The whole point of duplicate
detection in this dataset is to catch *exactly this kind of variation*.

**What I changed:**
```ts
function normalizeDescription(desc: string): string {
  return desc.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
}
const dupKey = `${date.toISOString().slice(0, 10)}|${paidByName}|${normalizeDescription(description)}`;
```
After normalization, "Dinner at Marina Bites" and "dinner - marina bites"
both become "dinner at marina bites" and correctly flag as a duplicate.
I also added a *loose* key (date + description only, no payer) to catch
the Thalassa dinner which was logged by two *different* people.
