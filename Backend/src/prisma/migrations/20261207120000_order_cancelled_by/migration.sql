-- Track who cancelled a website/POS order (role + branch/user label).
ALTER TABLE "Order" ADD COLUMN IF NOT EXISTS "cancelled_by" TEXT;
ALTER TABLE "Order" ADD COLUMN IF NOT EXISTS "cancelled_by_role" TEXT;
ALTER TABLE "Order" ADD COLUMN IF NOT EXISTS "cancelled_at" TIMESTAMP(3);
