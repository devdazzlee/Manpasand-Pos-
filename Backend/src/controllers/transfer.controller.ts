import { Request, Response } from 'express';
import asyncHandler from '../middleware/asyncHandler';
import { ApiResponse } from '../utils/apiResponse';
import { TransferService } from '../services/transfer.service';
import { pushService } from '../services/push.service';

const transferService = new TransferService();

export const createTransfer = asyncHandler(async (req: Request, res: Response) => {
  const transfer = await transferService.createTransfer({
    ...req.body,
    createdBy: req.user!.id,
  });
  const qty = Number(transfer.quantity) || 0;
  const productName = transfer.product?.name || 'Product';
  const fromName = transfer.from_branch?.name || 'Source';
  const toName = transfer.to_branch?.name || 'Destination';
  void pushService.notifyInventory({
    branchIds: [transfer.to_branch_id],
    includeAdmins: true,
    excludeUserId: req.user?.id,
    payload: {
      title: 'Stock transfer incoming',
      body: `${qty} × ${productName} · ${fromName} → ${toName}`,
      url: '/?tab=transfers',
      tag: `transfer-${transfer.id}`,
      type: 'transfer',
    },
  });
  new ApiResponse(transfer, 'Transfer created successfully', 201).send(res);
});

function actorContext(req: Request) {
  const role = req.user?.role;
  const isAdmin = role === 'ADMIN' || role === 'SUPER_ADMIN';
  const companyWide =
    Boolean(isAdmin) || role === 'WAREHOUSE_MANAGER' || role === 'PURCHASE_MANAGER';
  const actorBranchId =
    req.user?.branch_id ||
    (typeof req.body?.branchId === 'string' ? req.body.branchId : undefined) ||
    (typeof req.query?.branchId === 'string' ? (req.query.branchId as string) : undefined);
  return { actorBranchId, isAdmin: companyWide };
}

export const updateTransfer = asyncHandler(async (req: Request, res: Response) => {
  const ctx = actorContext(req);
  const transfer = await transferService.updateTransfer(
    req.params.id,
    {
      quantity: req.body.quantity,
      notes: req.body.notes,
      reason: req.body.reason,
      carrierName: req.body.carrierName,
      vehicleNo: req.body.vehicleNo,
      receiverName: req.body.receiverName,
      transferDate: req.body.transferDate ? new Date(req.body.transferDate) : undefined,
      estimatedArrival:
        req.body.estimatedArrival === undefined
          ? undefined
          : req.body.estimatedArrival
            ? new Date(req.body.estimatedArrival)
            : null,
      productId: req.body.productId,
      fromBranchId: req.body.fromBranchId,
      toBranchId: req.body.toBranchId,
    },
    req.user?.id,
    ctx,
  );
  new ApiResponse(transfer, 'Transfer updated').send(res);
});

export const updateTransferStatus = asyncHandler(async (req: Request, res: Response) => {
  const ctx = actorContext(req);
  const transfer = await transferService.updateTransferStatus(
    req.params.id,
    req.body.status,
    req.user?.id,
    ctx,
  );
  new ApiResponse(transfer, 'Transfer status updated').send(res);
});

/** Parse list date filters — ISO timestamps or YYYY-MM-DD (calendar day). */
function parseTransferListDate(raw: unknown, endOfDay: boolean): Date | undefined {
  if (raw == null || raw === '') return undefined;
  const s = String(raw).trim();
  if (!s) return undefined;
  // YYYY-MM-DD → inclusive local calendar day in Asia/Karachi (store TZ).
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) {
    return new Date(`${s}T${endOfDay ? '23:59:59.999' : '00:00:00.000'}+05:00`);
  }
  const d = new Date(s);
  return Number.isNaN(d.getTime()) ? undefined : d;
}

export const listTransfers = asyncHandler(async (req: Request, res: Response) => {
  const query = req.query as any;
  const startDate = parseTransferListDate(query.startDate, false);
  const endDate = parseTransferListDate(query.endDate, true);
  const incomingRaw = query.incomingOnly;
  const incomingOnly =
    incomingRaw === true ||
    incomingRaw === 1 ||
    incomingRaw === '1' ||
    incomingRaw === 'true';
  const result = await transferService.listTransfers({
    page: Number(query.page) || 1,
    limit: Number(query.limit) || 20,
    fromBranchId: query.fromBranchId,
    toBranchId: query.toBranchId,
    productId: query.productId,
    status: query.status,
    branchId: query.branchId,
    startDate,
    endDate,
    search: query.search ? String(query.search) : undefined,
    incomingOnly,
    sortBy: query.sortBy ? String(query.sortBy) : undefined,
    sortOrder: query.sortOrder === 'asc' || query.sortOrder === 'desc' ? query.sortOrder : undefined,
  });
  new ApiResponse(result.data, 'Transfers retrieved', 200, true, result.meta).send(res);
});

export const getTransferById = asyncHandler(async (req: Request, res: Response) => {
  const transfer = await transferService.getTransferById(req.params.id);
  new ApiResponse(transfer, 'Transfer retrieved').send(res);
});

export const getPendingTransfers = asyncHandler(async (req: Request, res: Response) => {
  const transfers = await transferService.getPendingTransfers(req.query.branchId as string);
  new ApiResponse(transfers, 'Pending transfers retrieved').send(res);
});
