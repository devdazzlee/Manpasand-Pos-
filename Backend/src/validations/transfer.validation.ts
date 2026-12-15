import { z } from 'zod';

const newLine = {
  productId: z.string().min(1, 'Product is required'),
  quantity: z.number().positive('Quantity must be positive'),
};

const createFields = {
  fromBranchId: z.string().min(1, 'Source branch is required'),
  toBranchId: z.string().min(1, 'Destination branch is required'),
  transferDate: z.string().datetime({ offset: true, message: 'Enter a valid transfer date' }).optional(),
  notes: z.string().optional(),
  reason: z.string().optional(),
  carrierName: z.string().optional(),
  vehicleNo: z.string().optional(),
  estimatedArrival: z.string().datetime({ offset: true, message: 'Enter a valid arrival date' }).optional(),
  receiverName: z.string().optional(),
};

/** Date, branches and delivery details — one set for the whole bill. */
const editFields = {
  notes: z.string().nullable().optional(),
  reason: z.string().nullable().optional(),
  carrierName: z.string().nullable().optional(),
  vehicleNo: z.string().nullable().optional(),
  receiverName: z.string().nullable().optional(),
  transferDate: z.string().datetime({ offset: true, message: 'Enter a valid transfer date' }).optional(),
  estimatedArrival: z
    .string()
    .datetime({ offset: true, message: 'Enter a valid arrival date' })
    .nullable()
    .optional(),
  fromBranchId: z.string().min(1).optional(),
  toBranchId: z.string().min(1).optional(),
  branchId: z.string().optional(),
};

export const createTransferSchema = z.object({
  body: z.object({ ...newLine, ...createFields }),
});

export const createTransferBillSchema = z.object({
  body: z.object({
    ...createFields,
    lines: z.array(z.object(newLine)).min(1, 'Add at least one product').max(500, 'Too many products in one transfer'),
  }),
});

const billParams = z.object({ billNo: z.string().min(1, 'Transfer number is required') });

export const updateTransferBillSchema = z.object({
  params: billParams,
  body: z.object({
    ...editFields,
    lines: z
      .array(
        z.object({
          id: z.string().min(1),
          quantity: z.number().positive('Quantity must be greater than 0').optional(),
          productId: z.string().min(1).optional(),
        }),
      )
      .optional(),
    addLines: z.array(z.object(newLine)).max(500, 'Too many products in one transfer').optional(),
    removeLineIds: z.array(z.string().min(1)).optional(),
  }),
});

export const updateTransferBillStatusSchema = z.object({
  params: billParams,
  body: z.object({
    status: z.enum(['PENDING', 'DISPATCHED', 'RECEIVED', 'CANCELLED']),
    /** Only these products; all open products when left out. */
    lineIds: z.array(z.string().min(1)).min(1, 'Choose at least one product').optional(),
    branchId: z.string().optional(),
  }),
});

export const updateTransferStatusSchema = z.object({
  params: z.object({
    id: z.string().min(1, 'Transfer ID is required'),
  }),
  body: z.object({
    status: z.enum(['PENDING', 'DISPATCHED', 'RECEIVED', 'CANCELLED']),
    /** Admin header-scope branch — required for Receive when JWT has no branch. */
    branchId: z.string().optional(),
  }),
});

export const updateTransferSchema = z.object({
  params: z.object({
    id: z.string().min(1, 'Transfer ID is required'),
  }),
  body: z.object({
    ...editFields,
    quantity: z.number().positive('Quantity must be greater than 0').optional(),
    productId: z.string().min(1).optional(),
  }),
});

export const listTransfersSchema = z.object({
  query: z.object({
    page: z.string().optional().default('1'),
    limit: z.string().optional().default('20'),
    fromBranchId: z.string().optional(),
    toBranchId: z.string().optional(),
    productId: z.string().optional(),
    status: z.string().optional(),
    branchId: z.string().optional(),
    startDate: z.string().optional(),
    endDate: z.string().optional(),
    search: z.string().optional(),
    incomingOnly: z.string().optional(),
    sortBy: z
      .enum(['date', 'product', 'quantity', 'from', 'to', 'status', 'reference'])
      .optional(),
    sortOrder: z.enum(['asc', 'desc']).optional(),
  }),
});
