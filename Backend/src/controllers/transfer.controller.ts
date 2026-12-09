import { Request, Response } from 'express';
import asyncHandler from '../middleware/asyncHandler';
import { ApiResponse } from '../utils/apiResponse';
import { TransferService } from '../services/transfer.service';

const transferService = new TransferService();

export const createTransfer = asyncHandler(async (req: Request, res: Response) => {
  const transfer = await transferService.createTransfer({
    ...req.body,
    createdBy: req.user!.id,
  });
  new ApiResponse(transfer, 'Transfer created successfully', 201).send(res);
});

export const updateTransferStatus = asyncHandler(async (req: Request, res: Response) => {
  const role = req.user?.role;
  const isAdmin = role === 'ADMIN' || role === 'SUPER_ADMIN';
  const companyWide =
    Boolean(isAdmin) || role === 'WAREHOUSE_MANAGER' || role === 'PURCHASE_MANAGER';
  // Prefer JWT branch; admins acting via header/scope may pass branchId in the body.
  const actorBranchId =
    req.user?.branch_id ||
    (typeof req.body?.branchId === 'string' ? req.body.branchId : undefined) ||
    (typeof req.query?.branchId === 'string' ? (req.query.branchId as string) : undefined);
  const transfer = await transferService.updateTransferStatus(
    req.params.id,
    req.body.status,
    req.user?.id,
    {
      actorBranchId,
      isAdmin: companyWide,
    },
  );
  new ApiResponse(transfer, 'Transfer status updated').send(res);
});

export const listTransfers = asyncHandler(async (req: Request, res: Response) => {
  const query = req.query as any;
  const startDate = query.startDate ? new Date(query.startDate) : undefined;
  const endDate = query.endDate ? new Date(query.endDate) : undefined;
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
