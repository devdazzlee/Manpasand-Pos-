import { Router } from 'express';
import { validate } from '../middleware/validation.middleware';
import { branchOwnershipParam } from '../middleware/branch-ownership.middleware';
import { prisma } from '../prisma/client';
import { authenticate, authorize } from '../middleware/auth.middleware';
import {
  createTransfer,
  updateTransfer,
  updateTransferStatus,
  listTransfers,
  getTransferById,
  getPendingTransfers,
  createTransferBill,
  updateTransferBill,
  updateTransferBillStatus,
  listTransferBills,
  getTransferBill,
} from '../controllers/transfer.controller';
import {
  createTransferSchema,
  updateTransferSchema,
  updateTransferStatusSchema,
  listTransfersSchema,
  createTransferBillSchema,
  updateTransferBillSchema,
  updateTransferBillStatusSchema,
} from '../validations/transfer.validation';

const router = Router();

router.use(
  authenticate,
  authorize(['SUPER_ADMIN', 'ADMIN', 'WAREHOUSE_MANAGER', 'BRANCH_MANAGER'])
);

// A branch user may only see / act on transfers into or out of their branch.
router.param(
  'id',
  branchOwnershipParam((id) =>
    prisma.transfer
      .findUnique({ where: { id }, select: { from_branch_id: true, to_branch_id: true } })
      .then((t) => t && [t.from_branch_id, t.to_branch_id]),
  ),
);
router.param(
  'billNo',
  branchOwnershipParam((billNo) =>
    prisma.transfer
      .findFirst({ where: { bill_no: billNo }, select: { from_branch_id: true, to_branch_id: true } })
      .then((t) => t && [t.from_branch_id, t.to_branch_id]),
  ),
);

// Whole bills: all products sent together. Declared before the '/:id' line routes.
router.get('/bills', validate(listTransfersSchema), listTransferBills);
router.post('/bills', validate(createTransferBillSchema), createTransferBill);
router.get('/bills/:billNo', getTransferBill);
router.patch('/bills/:billNo', validate(updateTransferBillSchema), updateTransferBill);
router.patch('/bills/:billNo/status', validate(updateTransferBillStatusSchema), updateTransferBillStatus);

// Single product lines.
router.post('/', validate(createTransferSchema), createTransfer);
router.patch('/:id/status', validate(updateTransferStatusSchema), updateTransferStatus);
router.patch('/:id', validate(updateTransferSchema), updateTransfer);
router.get('/pending', getPendingTransfers);
router.get('/', validate(listTransfersSchema), listTransfers);
router.get('/:id', getTransferById);

export default router;
