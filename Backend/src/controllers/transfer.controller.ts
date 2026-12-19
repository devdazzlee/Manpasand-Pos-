import { Request, Response } from 'express';
import asyncHandler from '../middleware/asyncHandler';
import { ApiResponse } from '../utils/apiResponse';
import { TransferDetails, TransferService } from '../services/transfer.service';
import { pushService } from '../services/push.service';

const transferService = new TransferService();

function notifyIncoming(
  req: Request,
  transfer: { bill_no: string; to_branch_id: string; from_branch: { name: string }; to_branch: { name: string } },
  what: string,
) {
  void pushService.notifyInventory({
    branchIds: [transfer.to_branch_id],
    includeAdmins: true,
    excludeUserId: req.user?.id,
    payload: {
      title: 'Stock transfer incoming',
      body: `${what} · ${transfer.from_branch.name} → ${transfer.to_branch.name}`,
      url: '/?tab=transfers',
      tag: `transfer-${transfer.bill_no}`,
      type: 'transfer',
    },
  });
}

/** Bill fields shared by create and edit; dates arrive as ISO strings. */
function detailsFromBody(body: any): TransferDetails {
  return {
    notes: body.notes,
    reason: body.reason,
    carrierName: body.carrierName,
    vehicleNo: body.vehicleNo,
    receiverName: body.receiverName,
    transferDate: body.transferDate ? new Date(body.transferDate) : undefined,
    estimatedArrival: body.estimatedArrival ? new Date(body.estimatedArrival) : body.estimatedArrival,
  };
}

export const createTransfer = asyncHandler(async (req: Request, res: Response) => {
  const transfer = await transferService.createTransfer({
    ...detailsFromBody(req.body),
    productId: req.body.productId,
    quantity: req.body.quantity,
    fromBranchId: req.body.fromBranchId,
    toBranchId: req.body.toBranchId,
    createdBy: req.user!.id,
  });
  notifyIncoming(req, transfer, `${Number(transfer.quantity)} × ${transfer.product.name}`);
  new ApiResponse(transfer, 'Transfer created successfully', 201).send(res);
});

export const createTransferBill = asyncHandler(async (req: Request, res: Response) => {
  const bill = await transferService.createBill({
    ...detailsFromBody(req.body),
    fromBranchId: req.body.fromBranchId,
    toBranchId: req.body.toBranchId,
    lines: req.body.lines,
    createdBy: req.user!.id,
  });
  const [first] = bill.lines;
  notifyIncoming(
    req,
    bill,
    bill.product_count === 1 ? `${first.quantity} × ${first.product.name}` : `${bill.product_count} products`,
  );
  new ApiResponse(bill, 'Transfer created successfully', 201).send(res);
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
      ...detailsFromBody(req.body),
      quantity: req.body.quantity,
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

export const updateTransferBill = asyncHandler(async (req: Request, res: Response) => {
  const bill = await transferService.updateBill(
    req.params.billNo,
    {
      ...detailsFromBody(req.body),
      fromBranchId: req.body.fromBranchId,
      toBranchId: req.body.toBranchId,
      lines: req.body.lines,
      addLines: req.body.addLines,
      removeLineIds: req.body.removeLineIds,
    },
    req.user?.id,
    actorContext(req),
  );
  new ApiResponse(bill, 'Transfer updated').send(res);
});

export const updateTransferBillStatus = asyncHandler(async (req: Request, res: Response) => {
  const bill = await transferService.updateBillStatus(req.params.billNo, req.body.status, req.user?.id, {
    ...actorContext(req),
    lineIds: req.body.lineIds,
  });
  new ApiResponse(bill, 'Transfer status updated').send(res);
});

export const getTransferBill = asyncHandler(async (req: Request, res: Response) => {
  const bill = await transferService.getBill(req.params.billNo);
  new ApiResponse(bill, 'Transfer retrieved').send(res);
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

function listParams(req: Request) {
  const query = req.query as any;
  const startDate = parseTransferListDate(query.startDate, false);
  const endDate = parseTransferListDate(query.endDate, true);
  const incomingRaw = query.incomingOnly;
  const incomingOnly =
    incomingRaw === true ||
    incomingRaw === 1 ||
    incomingRaw === '1' ||
    incomingRaw === 'true';
  return {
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
  };
}

/** One row per bill — the Transfers screen. */
function incomingMetaForActor(req: Request, meta: { incomingToReceive?: number; [k: string]: unknown }, branchId?: string) {
  const ctx = actorContext(req);
  // Branch tills only see their own incoming bills. Company ops on All branches see every waiting bill.
  if (!ctx.isAdmin && !branchId && !ctx.actorBranchId) {
    return { ...meta, incomingToReceive: 0 };
  }
  return meta;
}

export const listTransferBills = asyncHandler(async (req: Request, res: Response) => {
  const params = listParams(req);
  const result = await transferService.listBills(params);
  new ApiResponse(result.data, 'Transfers retrieved', 200, true, incomingMetaForActor(req, result.meta, params.branchId)).send(res);
});

/** One row per product line — exports. */
export const listTransfers = asyncHandler(async (req: Request, res: Response) => {
  const params = listParams(req);
  const result = await transferService.listTransfers(params);
  new ApiResponse(result.data, 'Transfers retrieved', 200, true, incomingMetaForActor(req, result.meta, params.branchId)).send(res);
});

export const getTransferById = asyncHandler(async (req: Request, res: Response) => {
  const transfer = await transferService.getTransferById(req.params.id);
  new ApiResponse(transfer, 'Transfer retrieved').send(res);
});

export const getPendingTransfers = asyncHandler(async (req: Request, res: Response) => {
  const transfers = await transferService.getPendingTransfers(req.query.branchId as string);
  new ApiResponse(transfers, 'Pending transfers retrieved').send(res);
});
