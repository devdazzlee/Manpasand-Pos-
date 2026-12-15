-- One saved transfer = one bill: its product lines share bill_no, in line_no order.
-- The default gives every row (and any saved by the previous server version while
-- deploying) its own bill straight away; the backfill below then joins old saves.
ALTER TABLE "Transfer" ADD COLUMN "bill_no" TEXT DEFAULT gen_random_uuid()::text;
ALTER TABLE "Transfer" ADD COLUMN "line_no" INTEGER NOT NULL DEFAULT 1;

-- Old saves wrote one transfer per product, under 2 seconds apart; the next save by
-- the same person on the same route is over a minute away. Join them back into bills.
WITH marked AS (
  SELECT
    id, reference_no, created_by, from_branch_id, to_branch_id, created_at,
    CASE WHEN created_at - lag(created_at) OVER route <= interval '5 seconds' THEN 0 ELSE 1 END AS starts_bill
  FROM "Transfer"
  WINDOW route AS (PARTITION BY created_by, from_branch_id, to_branch_id ORDER BY created_at, id)
), grouped AS (
  SELECT *, sum(starts_bill) OVER (PARTITION BY created_by, from_branch_id, to_branch_id ORDER BY created_at, id) AS save_no
  FROM marked
), numbered AS (
  SELECT
    id,
    first_value(coalesce(reference_no, id)) OVER bill AS bill_no,
    row_number() OVER bill AS line_no
  FROM grouped
  WINDOW bill AS (PARTITION BY created_by, from_branch_id, to_branch_id, save_no ORDER BY created_at, id)
)
UPDATE "Transfer" t
SET bill_no = n.bill_no, line_no = n.line_no
FROM numbered n
WHERE t.id = n.id;

ALTER TABLE "Transfer" ALTER COLUMN "bill_no" SET NOT NULL;

CREATE INDEX "Transfer_bill_no_idx" ON "Transfer"("bill_no");
