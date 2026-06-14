# DECISIONS.md — Decision Log

Each entry: what the decision was, options considered, and why I chose what I chose.
These are the decisions most likely to be probed in the live session.

---

## 1. Stack: Node/Express + React (Vite) + Prisma + PostgreSQL

**Options considered:**
- Next.js full-stack (one repo, server + client together)
- Node/Express + React separately (two repos / two servers)
- Django + React

**Why Express + React separately:**
- Easier to explain in a live session — the API is a plain HTTP server with
  explicit routes, no framework magic to trace through.
- Prisma gives a human-readable `schema.prisma` file that the interviewer
  can look at and immediately understand the data model.
- Vite + React is the fastest way to get a working frontend without a build
  config to explain.
- Tradeoff: two servers to run locally and two deployments. Worth it for
  clarity.

---

## 2. GroupMember has joinedAt + leftAt (time-bounded membership)

**Options considered:**
- A simple boolean `isActive` flag
- A single `leftAt` nullable date (everyone implicitly joined at time zero)
- Full `joinedAt`+`leftAt` date range per row, with multiple rows per user
  if they leave and rejoin

**Why full date range:**
- Sam's requirement: "I moved in mid-April. Why would March electricity
  affect my balance?" — you can't answer this question correctly without
  knowing *when* each person joined.
- Meera's requirement flows from the same logic in reverse.
- Dev visits twice (Feb 8 weekend + March Goa trip). A single
  `(groupId, userId)` row can't represent two separate periods. Multiple
  rows with `(groupId, userId, joinedAt)` as the unique key can.
- The balance calculator asks "was this person an active member on the
  expense date?" by checking `expense.date >= joinedAt && (leftAt == null ||
  expense.date <= leftAt)`. This is the single piece of logic that satisfies
  Sam, Meera, and the Dev-guest cases simultaneously.
- Tradeoff: slightly more complex to query; worth it given it's a core
  product requirement.

---

## 3. Settlements are a separate table from Expenses

**Options considered:**
- A single `transactions` table with a `type` column (EXPENSE vs SETTLEMENT)
- A separate `settlements` table
- Treating settlements as UNEQUAL expenses where payer = only participant

**Why a separate table:**
- A settlement has no split. Forcing it into the `Expense`+`ExpenseSplit`
  shape adds fake rows and makes the balance formula harder to read and
  explain.
- Rohan's requirement: "I want to see exactly which expenses make up ₹2,300."
  If settlements are in the same table as expenses, you need a WHERE clause
  every time you want just expenses. Separate tables make intent clear.
- The balance formula is then two clean pieces:
  `paid for expenses - owed via splits ± settlements`. Easy to walk through
  in a live session.

---

## 4. Rounding policy: round to 2 decimals (paise), assign drift to first participant

**Options considered:**
- Truncate instead of round
- Round each split independently and accept that totals might drift by ±1 paise
- Round each split independently and assign the residual to the *payer*
- Round each split and assign the residual to the *first participant* in the list

**Why round + assign drift to first participant:**
- Paise is the smallest meaningful unit in INR, so >2 decimal places are
  fake precision. We always round.
- If 4 people split ₹899.995 equally: 899.995 / 4 = 224.99875 each.
  Rounded independently: 225.00 × 4 = 900.00, which rounds up from the
  actual (already-rounded) 899.995 → 900.00. The drift in this case is zero
  after rounding the total first, but in general we assign any ±0.01 drift
  to the first participant in the split list.
- Assigning drift to the payer was tempting but adds a special case (what if
  the payer isn't in the split?). First participant is simpler and equally
  arbitrary — amounts to less than one paisa in practice.
- This policy is documented in `splitCalculator.ts` at the exact line that
  applies it, so the interviewer can be shown the code for this decision.

---

## 5. Duplicate detection: flag both, never auto-delete

**Options considered:**
- Auto-delete the second row if normalized description + date + payer match
- Auto-delete the lower-amount row (for Thalassa where amounts differ)
- Flag both, require human review

**Why flag both:**
- Meera's explicit requirement: "I want to approve anything the app deletes
  or changes."
- For the Marina Bites duplicate: same date, payer, amount → almost certain
  duplicate, but "almost certain" is still not certain.
- For the Thalassa duplicate: same date, similar description, *different*
  payers and amounts. The note says "Aisha's is wrong" but that's a comment
  in a CSV — we can't treat it as ground truth. A human must pick.
- The `ignored` boolean on `Expense` is how a human marks their choice: the
  losing row is kept in the DB (audit trail) but excluded from balance
  calculations (`WHERE ignored = false`).

---

## 6. Percentage splits that don't sum to 100: import literal, flag

**Options considered:**
- Auto-rescale (divide each % by the total, so they sum to 100)
- Reject the row entirely
- Import literal percentages and flag

**Why import literal:**
- Auto-rescaling is a silent guess. Rohan's requirement: "No magic numbers."
  If we rescale 30/30/30/20 to 27.27/27.27/27.27/18.18, the resulting
  amounts differ from what anyone in the group remembers paying.
- Rejecting the row loses the expense from the history.
- Importing literally + flagging means the expense is in the system (balance
  is approximately right), a human can see the flag and fix the percentages
  manually via the edit endpoint. The importer report tells them exactly
  what the percentages sum to.

---

## 7. USD → INR: fixed rate of ₹83/$, documented, flagged

**Options considered:**
- Look up the exact rate for each expense date via a live API
- Use the RBI reference rate from a fixed date (March 2026)
- Use a hardcoded rate and flag every USD row for human review
- Store USD amounts only and ask the user to set their own rate

**Why fixed rate + flag:**
- Looking up historical rates requires an external API dependency, a network
  call during import, error handling for rate-lookup failures, and increases
  complexity significantly for a 2-day build.
- Priya's requirement: "The sheet pretends a dollar is a rupee. That can't
  be right." — the key requirement is *not* treating $1 as ₹1. Any
  documented non-1 rate satisfies the spirit of this.
- ₹83/$ was a commonly cited USD/INR rate for early-mid 2026. It is
  hardcoded as a named constant (`USD_TO_INR_RATE` in `importService.ts`)
  so it can be changed in one line. Every USD row is flagged in the import
  report so the user can audit or correct.
- Tradeoff: if the actual trip rate was ₹84 or ₹82, balances will be
  slightly off. Acceptable given the alternative is either fake precision
  or breaking the import entirely.

---

## 8. Settlement-as-expense detection rule

**Detection rule:** a row is treated as a settlement (not an expense) if:
1. `split_type` is empty, AND
2. `split_with` contains exactly one name

**Options considered:**
- Detect on keywords in description ("paid back", "deposit share")
- Detect on `split_type` being empty + single `split_with` person
- Always require user to mark manually

**Why the structural rule:**
- Keyword detection is fragile — anyone can phrase a settlement differently.
- The structural rule is based on what makes a row semantically a settlement:
  no split type means it's not a shared expense, and a single recipient means
  it's a direct payment.
- Both rows that need this treatment in the CSV ("Rohan paid Aisha back",
  "Sam deposit share") satisfy the rule without any keyword matching.
- Applied consistently in the importer so the live session can trace the
  exact condition in code.

---

## 9. Missing payer: skip entirely

**Options considered:**
- Default to the group's "primary" member (e.g. Aisha)
- Leave paidBy null and handle null in balance calculations
- Skip the row

**Why skip:**
- Defaulting is a silent guess about who paid a real expense — directly
  affects money calculations.
- A null `paidById` violates the FK constraint in the schema (a correct
  choice — an expense must have a payer to mean anything).
- Skipping is the safest answer: the expense is logged in `ImportAnomaly`
  with action `SKIPPED` so it's visible, and the group can add it manually
  with the correct payer once they remember.

---

## 10. Ambiguous date (04/05/2026): import as day-first, flag

**Options considered:**
- Use month-first (US convention) → May 4
- Use day-first (Indian/European convention) → April 5
- Skip the row

**Why day-first + flag:**
- All other DD/MM/YYYY dates in the CSV follow day-first convention (e.g.
  01/03/2026 = 1 March, 28/03/2026 = 28 March). Day-first is also the
  norm in India (where this group lives).
- The note in the CSV itself says "is this April 5 or May 4? format is a
  mess" — acknowledging the ambiguity.
- We apply the consistent convention (day-first → April 5) so the date isn't
  just random, but flag it explicitly so the group can confirm.
- Not skipping because we'd lose the expense; not silently importing because
  the date is genuinely uncertain.
