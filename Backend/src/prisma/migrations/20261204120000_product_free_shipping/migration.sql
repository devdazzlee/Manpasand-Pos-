-- AlterTable
ALTER TABLE "Product" ADD COLUMN IF NOT EXISTS "free_shipping" BOOLEAN NOT NULL DEFAULT false;
