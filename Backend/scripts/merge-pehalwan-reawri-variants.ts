/**
 * One-off: merge Pehalwan Reawri 250g + 500g into one parent listing.
 * Run (with DB tunnel up):
 *   npx tsx scripts/merge-pehalwan-reawri-variants.ts
 */
import { PrismaClient } from '@prisma/client';

const prisma = new PrismaClient();

async function main() {
  const packs = await prisma.product.findMany({
    where: {
      OR: [
        { name: { equals: 'Pehalwan Reawri (250gms)', mode: 'insensitive' } },
        { name: { equals: 'Pehalwan Reawri (500gms)', mode: 'insensitive' } },
        { name: { contains: 'Pehalwan Reawri', mode: 'insensitive' } },
      ],
      parent_id: null,
      is_variant_parent: false,
    },
    orderBy: { name: 'asc' },
  });

  const byLabel = new Map<string, (typeof packs)[0]>();
  for (const p of packs) {
    const n = p.name.toLowerCase();
    if (n.includes('250')) byLabel.set('250gms', p);
    else if (n.includes('500')) byLabel.set('500gms', p);
  }

  const v250 = byLabel.get('250gms');
  const v500 = byLabel.get('500gms');
  if (!v250 || !v500) {
    console.error('Expected both 250gms and 500gms Pehalwan Reawri products. Found:', packs.map((p) => p.name));
    process.exit(1);
  }

  const existingParent = await prisma.product.findFirst({
    where: {
      is_variant_parent: true,
      name: { equals: 'Pehalwan Reawri', mode: 'insensitive' },
    },
  });

  let parentId = existingParent?.id;
  if (!parentId) {
    const code = await prisma.product.aggregate({ _max: { code: true } });
    const nextCode = String(Number(code._max.code || '50000') + 1);
    const parent = await prisma.product.create({
      data: {
        code: nextCode,
        sku: String(Math.floor(100000000 + Math.random() * 899999999)),
        name: 'Pehalwan Reawri',
        description: v250.description || v500.description,
        unit_id: v250.unit_id,
        category_id: v250.category_id,
        subcategory_id: v250.subcategory_id,
        tax_id: v250.tax_id,
        supplier_id: v250.supplier_id,
        brand_id: v250.brand_id,
        purchase_rate: v250.purchase_rate,
        sales_rate_exc_dis_and_tax: v250.sales_rate_exc_dis_and_tax,
        sales_rate_inc_dis_and_tax: v250.sales_rate_inc_dis_and_tax,
        is_variant_parent: true,
        display_on_pos: false,
        display_on_website: true,
        is_active: true,
        is_featured: v250.is_featured || v500.is_featured,
      },
    });
    parentId = parent.id;

    const img = await prisma.productImage.findFirst({
      where: { product_id: v250.id, status: 'COMPLETE' },
      orderBy: { created_at: 'asc' },
    });
    if (img) {
      await prisma.productImage.create({
        data: {
          product_id: parentId,
          image: img.image,
          status: 'COMPLETE',
        },
      });
    }
    console.log('Created parent', parentId, parent.name);
  } else {
    await prisma.product.update({
      where: { id: parentId },
      data: {
        is_variant_parent: true,
        display_on_pos: false,
        display_on_website: true,
        name: 'Pehalwan Reawri',
      },
    });
    console.log('Using existing parent', parentId);
  }

  for (const [label, child] of [
    ['250gms', v250],
    ['500gms', v500],
  ] as const) {
    await prisma.product.update({
      where: { id: child.id },
      data: {
        parent_id: parentId,
        is_variant_parent: false,
        variant_label: label,
        variant_option: 'weight',
        display_on_website: false,
        display_on_pos: true,
        name: `Pehalwan Reawri (${label})`,
      },
    });
    console.log('Linked', child.id, label, 'sku', child.sku, 'barcode', child.label_barcode);
  }

  const check = await prisma.product.findUnique({
    where: { id: parentId },
    include: {
      variants: {
        select: {
          id: true,
          name: true,
          variant_label: true,
          sku: true,
          label_barcode: true,
          sales_rate_inc_dis_and_tax: true,
          display_on_pos: true,
          display_on_website: true,
        },
      },
    },
  });
  console.log(JSON.stringify(check, null, 2));
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
