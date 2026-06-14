# SCOPE.md — Anomaly Log & Database Schema

## Anomaly Log

Every row below references the CSV by its `description` + `date` for
clarity. "Action" matches the `AnomalyAction` enum used in
`ImportAnomaly.action` and shown in the in-app import report.

| # | Row(s) | Problem | Detection | Action taken |
|---|--------|---------|-----------|---------------|
| 1 | "Dinner at Marina Bites" / "dinner - marina bites" (2026-02-08, Dev) | Same expense logged twice with different casing/punctuation | Normalize description (lowercase, strip punctuation) + match on date+payer | **FLAGGED_FOR_REVIEW** — both imported, flagged as possible duplicate. Neither auto-deleted (Meera asked to approve deletions herself). |
| 2 | "Electricity Feb" (2026-02-10), amount `1,200` | Comma as thousands separator | Strip commas before `parseFloat` | **IMPORTED_WITH_FIX** — parsed as 1200, flagged that reformatting occurred |
| 3 | "Cylinder refill" (2026-02-15), amount `899.995` | Sub-paisa precision (3 decimals) | Round to 2 decimals after parsing | **IMPORTED_WITH_FIX** — rounded to 900.00 (see Rounding policy in DECISIONS.md), flagged |
| 4 | "Movie night snacks" payer `priya`, "Groceries DMart" payer `Priya S`, "Airport cab" payer `rohan` | Inconsistent name casing / aliases | Lowercase + alias table (`NAME_ALIASES`) maps to canonical member name | **IMPORTED_WITH_FIX** — normalized to `Priya` / `Rohan`, flagged as normalization |
| 5 | "House cleaning supplies" (2026-02-22) | `paid_by` is empty; note says "can't remember who paid" | Empty `paid_by` field | **SKIPPED** — cannot guess a payer. Logged prominently for manual entry by the group. |
| 6 | "Rohan paid Aisha back" (2026-02-25) | Settlement logged as an expense row (no `split_type`, single person in `split_with`) | `split_type` empty AND `split_with` has exactly 1 name | **IMPORTED_AS_SETTLEMENT** — created as a `Settlement` (Rohan → Aisha), not an `Expense` |
| 7 | "Pizza Friday" (2026-02-28), percentages 30/30/30/20 = 110% | Percentage split doesn't sum to 100% | Sum percentages for PERCENTAGE split type | **FLAGGED_FOR_REVIEW** — imported with the literal percentages given (not rescaled), flagged for a human to confirm/correct |
| 8 | Dates in `01/03/2026`, `2026-02-01`, and `Mar 14` formats | Three different date formats in one file | Format-specific regexes; `DD/MM/YYYY` assumed day-first | **IMPORTED_WITH_FIX** (normalized) — see #9 for the one genuinely ambiguous date |
| 9 | "Deep cleaning service" `04/05/2026` | Could be 4 May or 5 Apr (day/month both ≤12) | Both components ≤ 12 and unequal → ambiguous | **FLAGGED_FOR_REVIEW** — imported using day-first convention (5 Apr 2026) but explicitly flagged for manual confirmation |
| 10 | "Goa villa booking", "Beach shack lunch", "Parasailing", "Parasailing refund" — all `USD` | Multi-currency; sheet otherwise assumes ₹=$ | `currency == "USD"` | **FLAGGED_FOR_REVIEW** — converted at a fixed documented rate (₹83/$, see DECISIONS.md), flagged so the rate can be corrected |
| 11 | "Groceries DMart" (2026-03-15) | `currency` column empty ("forgot to set currency") | Empty currency field | **FLAGGED_FOR_REVIEW** — defaulted to INR, flagged for confirmation |
| 12 | "Parasailing" (2026-03-11) `split_with` includes "Dev's friend Kabir" | Non-member listed in a split | Name not found in group membership | **FLAGGED_FOR_REVIEW** — Kabir excluded from the split entirely; his share is implicitly redistributed among the remaining (actual) participants |
| 13 | "Dinner at Thalassa" (Aisha, ₹2400) vs "Thalassa dinner" (Rohan, ₹2450), same date | Same event logged by two people with different amounts | Same date + normalized description, different payer | **FLAGGED_FOR_REVIEW** — both imported (different amounts means we can't assume which is "right"); flagged for a human to pick one and mark the other as a duplicate via the UI |
| 14 | "Parasailing refund" (2026-03-12), amount `-30 USD` | Negative amount | `amount < 0` | **IMPORTED_AS_IS** — imported as a normal (negative) expense; reduces the payer's paid-total and each participant's share, netting against the original Parasailing charge. Flagged for visibility. |
| 15 | "Dinner order Swiggy" (2026-03-22), amount `0`, note "counted twice earlier - fixing later" | Zero-amount row, looks like a manual correction attempt | `amount == 0` | **IMPORTED_AS_IS** — has no effect on balances; kept for audit trail, flagged with its note |
| 16 | "Groceries BigBasket" (2026-04-02) includes Meera in `split_with`, but Meera left 2026-03-28 | Stale group membership reference | `split_with` name's membership window (`joinedAt`–`leftAt`) doesn't cover the expense date | **FLAGGED_FOR_REVIEW** — Meera excluded from this expense's split (her `ExpenseSplit.excluded = true`), so it doesn't affect her balance, but she remains visible in the row for audit |
| 17 | "Furniture for common room" (2026-04-18) — `split_type=equal` but `split_details` also given (1/1/1/1) | split_type and split_details disagree on method | `split_type == EQUAL` and `split_details` non-empty | **FLAGGED_FOR_REVIEW** — `split_type` treated as authoritative (EQUAL applied), `split_details` ignored, flagged for review (in this case the two happen to agree numerically, but the app doesn't assume that in general) |
| 18 | "Sam deposit share" (2026-04-08) — Sam paid, `split_with = Aisha` only, `split_type = equal` | One-person "split" is really a transfer | `split_with` has exactly 1 name (same rule as #6) | **IMPORTED_AS_SETTLEMENT** — created as a `Settlement` (Sam → Aisha) |
| 19 | "Scooter rentals" (2026-03-10) — `split_type = share`, shares 1/2/1/2 | Weighted-share split type | `split_type == share` | **IMPORTED_AS_IS** — handled natively by the `SHARE` split calculator (amount distributed proportionally to shares) |
| 20 | "Airport cab" date `Mar 14` (no year) | Year-less date | `Mon D` format regex | **IMPORTED_WITH_FIX** — year inferred as 2026 (the only year present in this dataset), flagged in code comments as an assumption |

**Total: 20 distinct anomalies catalogued** (assignment required ≥12).

## Database Schema

Full schema: `server/prisma/schema.prisma`. Summary:

- **User** — id, name, email, passwordHash
- **Group** — id, name
- **GroupMember** — `groupId`, `userId`, `joinedAt`, `leftAt` (nullable).
  Membership is a *time range*, not a flag — this is how the app knows
  Sam shouldn't be affected by March electricity, and Meera shouldn't be
  charged for April groceries even though her name is still in the CSV row.
  A user can have multiple `GroupMember` rows for the same group (e.g. Dev's
  two separate visits), which is why uniqueness is on
  `(groupId, userId, joinedAt)` rather than `(groupId, userId)`.
- **Expense** — date, original `amount`/`currency`/`exchangeRate`, computed
  `amountInr`, `paidById`, `splitType`, plus `flagged`/`flagReason`/
  `duplicateOfId`/`ignored` for anomaly handling.
- **ExpenseSplit** — one row per participant per expense: `shareValue` (raw
  %, share count, or explicit amount, depending on split type), computed
  `amountInr`, and `excluded`/`excludedReason` (e.g. "not an active member
  on this date").
- **Settlement** — direct payment between two members (manual "settle up",
  or rows the importer recognized as disguised settlements). Separate from
  `Expense` because it has no split — it just moves balance.
- **ImportBatch** / **ImportAnomaly** — one row per CSV import run and one
  row per detected problem, respectively. This is what powers the import
  report (deliverable #6) and can be re-fetched later via
  `GET /groups/:groupId/import-reports/:importBatchId`.
