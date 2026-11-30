-- Parent product + pack/color variant SKUs (one website listing, many sizes)
ALTER TABLE "Product" ADD COLUMN IF NOT EXISTS "is_variant_parent" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "Product" ADD COLUMN IF NOT EXISTS "parent_id" TEXT;
ALTER TABLE "Product" ADD COLUMN IF NOT EXISTS "variant_label" TEXT;
ALTER TABLE "Product" ADD COLUMN IF NOT EXISTS "variant_option" TEXT;

DO $$ BEGIN
  ALTER TABLE "Product"
    ADD CONSTRAINT "Product_parent_id_fkey"
    FOREIGN KEY ("parent_id") REFERENCES "Product"("id")
    ON DELETE SET NULL ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

CREATE INDEX IF NOT EXISTS "Product_parent_id_idx" ON "Product"("parent_id");
CREATE INDEX IF NOT EXISTS "Product_is_variant_parent_display_on_website_idx"
  ON "Product"("is_variant_parent", "display_on_website");
