/**
 * Create website test products at Rs 50 with free_shipping enabled.
 * Run on VPS (or with DB tunnel): npx ts-node --transpile-only scripts/create-website-test-products.ts
 */
import { prisma } from '../src/prisma/client';
import { ProductService } from '../src/services/product.service';

async function main() {
  const category =
    (await prisma.category.findFirst({
      where: { is_active: true, display_on_website: true, name: { contains: 'Test', mode: 'insensitive' } },
      select: { id: true, name: true },
    })) ||
    (await prisma.category.findFirst({
      where: { is_active: true, display_on_website: true },
      orderBy: { name: 'asc' },
      select: { id: true, name: true },
    }));

  if (!category) {
    throw new Error('No website-visible category found');
  }

  const unit =
    (await prisma.unit.findFirst({
      where: { name: { equals: 'Pcs', mode: 'insensitive' } },
      select: { id: true, name: true },
    })) ||
    (await prisma.unit.findFirst({ select: { id: true, name: true } }));

  if (!unit) {
    throw new Error('No unit found');
  }

  const productService = new ProductService();
  const names = ['Website Test Product A (Rs 50)', 'Website Test Product B (Rs 50)'];
  const created: Array<{ id: string; name: string; sku: string }> = [];

  for (const name of names) {
    const existing = await prisma.product.findFirst({
      where: { name },
      select: { id: true, name: true, sku: true, free_shipping: true },
    });
    if (existing) {
      const updated = await prisma.product.update({
        where: { id: existing.id },
        data: {
          purchase_rate: 0,
          sales_rate_exc_dis_and_tax: 50,
          sales_rate_inc_dis_and_tax: 50,
          is_active: true,
          display_on_website: true,
          display_on_pos: false,
          free_shipping: true,
          category_id: category.id,
          unit_id: unit.id,
          description: 'Internal website checkout test product — free shipping, Rs 50.',
        },
        select: { id: true, name: true, sku: true },
      });
      created.push(updated);
      console.log(`Updated: ${updated.name} (${updated.sku})`);
      continue;
    }

    const product = await productService.createProductFromBulkUpload({
      name,
      category_name: category.name,
      unit_name: unit.name,
      purchase_rate: 0,
      sales_rate_exc_dis_and_tax: 50,
      sales_rate_inc_dis_and_tax: 50,
      min_qty: 1,
      max_qty: 100,
      description: 'Internal website checkout test product — free shipping, Rs 50.',
    });

    const updated = await prisma.product.update({
      where: { id: product.id },
      data: {
        free_shipping: true,
        display_on_website: true,
        display_on_pos: false,
        is_active: true,
      },
      select: { id: true, name: true, sku: true },
    });
    created.push(updated);
    console.log(`Created: ${updated.name} (${updated.sku})`);
  }

  console.log(
    JSON.stringify(
      {
        category: category.name,
        unit: unit.name,
        products: created.map((p) => ({
          id: p.id,
          name: p.name,
          sku: p.sku,
          price: 50,
          free_shipping: true,
          url: `/products/${p.id}`,
        })),
      },
      null,
      2,
    ),
  );
}

main()
  .catch((err) => {
    console.error(err);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
