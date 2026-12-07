import { z } from 'zod';

/** One pack/color row under a parent product (own price + SKU). */
const productVariantInputSchema = z.object({
    id: z.string().optional(),
    name: z.string().min(1).max(200).optional(),
    variant_label: z.string().min(1, 'Variation label is required').max(80),
    variant_option: z.enum(['weight', 'color', 'pack']).optional().default('weight'),
    purchase_rate: z.number().min(0).optional(),
    sales_rate_exc_dis_and_tax: z.number().min(0),
    sales_rate_inc_dis_and_tax: z.number().min(0),
    discount_amount: z.number().min(0).optional(),
    sku: z
        .string()
        .optional()
        .refine(
            (val) =>
                val === undefined ||
                val === null ||
                String(val).trim() === '' ||
                /^\d{9}$/.test(String(val).trim()),
            { message: 'SKU must be exactly 9 digits, or omit to auto-generate' },
        ),
    label_barcode: z.string().trim().max(64).nullable().optional(),
    is_active: z.boolean().optional().default(true),
});

const productBaseSchema = z.object({
    name: z.string().min(1, 'Name is required').max(200),
    unit_id: z.string().optional(),
    category_id: z.string().optional(),
    purchase_rate: z.number().min(0, 'Purchase rate must be positive'),
    sales_rate_exc_dis_and_tax: z.number().min(0, 'Sales rate must be positive'),
    sales_rate_inc_dis_and_tax: z.number().min(0, 'Sales rate must be positive'),
    description: z.string().optional(),
    pct_or_hs_code: z.string().optional(),
    sku: z
        .string()
        .optional()
        .refine(
            (val) =>
                val === undefined ||
                val === null ||
                String(val).trim() === '' ||
                /^\d{9}$/.test(String(val).trim()),
            { message: 'SKU must be exactly 9 digits (numbers only), or omit to auto-generate' }
        ),
    custom_code: z
        .string()
        .trim()
        .max(64)
        .regex(/^[\x20-\x7E]+$/, 'Custom code must be printable ASCII')
        .nullable()
        .optional(),
    label_barcode: z
        .string()
        .trim()
        .max(64)
        .regex(/^[\x20-\x7E]+$/, 'Label barcode must be printable ASCII')
        .nullable()
        .optional(),
    discount_amount: z.number().min(0).optional(),
    tax_id: z.string().optional(),
    subcategory_id: z.string().optional(),
    min_qty: z.number().int().min(0).optional().default(10),
    max_qty: z.number().int().min(0).optional().default(10),
    supplier_id: z.string().optional(),
    brand_id: z.string().optional(),
    collection: z.string().trim().max(80).nullable().optional(),
    stitch_type: z.enum(['STITCHED', 'UNSTITCHED']).nullable().optional(),
    // Website quantity choices in the product's unit. Form data sends it as a string.
    website_quantity_options: z
        .preprocess((v) => {
            if (v === undefined || v === null || v === '') return v === '' ? [] : v;
            if (Array.isArray(v)) return v.map(Number);
            if (typeof v === 'string') {
                const t = v.trim();
                if (!t) return [];
                try { const j = JSON.parse(t); if (Array.isArray(j)) return j.map(Number); } catch { /* comma list */ }
                return t.split(',').map((x) => Number(x.trim())).filter((x) => !Number.isNaN(x));
            }
            return v;
        }, z.array(z.number().positive('Each website quantity must be above 0')).max(20, 'At most 20 website quantities'))
        .optional(),
    color_id: z.string().optional(),
    size_id: z.string().optional(),
    is_active: z.boolean().optional().default(true),
    display_on_pos: z.boolean().optional().default(true),
    display_on_website: z.boolean().optional().default(true),
    is_batch: z.boolean().optional().default(false),
    auto_fill_on_demand_sheet: z.boolean().optional().default(false),
    non_inventory_item: z.boolean().optional().default(false),
    is_deal: z.boolean().optional().default(false),
    is_featured: z.boolean().optional().default(false),
    is_variant_parent: z.boolean().optional().default(false),
    parent_id: z.string().nullable().optional(),
    variant_label: z.string().max(80).nullable().optional(),
    variant_option: z.enum(['weight', 'color', 'pack']).nullable().optional(),
    /** When set on a parent, creates/updates child SKUs in one save. */
    variants: z.array(productVariantInputSchema).max(40).optional(),
});

export const createProductSchema = z.object({
    body: productBaseSchema.extend({
        image_urls: z.array(z.string()).optional(),
    }),
});

export const updateProductSchema = z.object({
    body: productBaseSchema.partial().extend({
        new_images: z.array(z.string()).optional(),
        existing_images: z.array(z.string()).optional(),
        variants: z.array(productVariantInputSchema).max(40).optional(),
    }),
    params: z.object({
        id: z.string().min(1, 'Product ID is required'),
    }),
});

export type ProductVariantInput = z.infer<typeof productVariantInputSchema>;

export const getProductSchema = z.object({
    params: z.object({
        id: z.string().min(1, 'Product ID is required'),
    }),
});

export const listProductsSchema = z.object({
    query: z.object({
        page: z.string().optional().default('1'),
        limit: z.string().optional().default('20'),
        search: z.string().optional(),
        category_id: z.string().optional(),
        subcategory_id: z.string().optional(),
        categoryIds: z.string().optional(),
        subcategoryIds: z.string().optional(),
        supplierIds: z.string().optional(),
        stitchTypes: z.string().optional(),
        is_active: z.string().optional(),
        display_on_pos: z.string().optional(),
        display_on_website: z.string().optional(),
        is_featured: z.string().optional(),
        stock_status: z.enum(['out', 'low']).optional(),
        branch_id: z.string().optional(),
        branchId: z.string().optional(),
        fetch_all: z.string().optional(),
    }),
});

export type CreateProductInput = z.infer<typeof createProductSchema>['body'];
export type UpdateProductInput = z.infer<typeof updateProductSchema>['body'];