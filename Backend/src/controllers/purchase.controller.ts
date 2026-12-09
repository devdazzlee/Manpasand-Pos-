import { Request, Response } from 'express';
import { resolveBranchId } from '../utils/resolveBranchId';
import asyncHandler from '../middleware/asyncHandler';
import { ApiResponse } from '../utils/apiResponse';
import { PurchaseService } from '../services/purchase.service';
import { pushService } from '../services/push.service';

const purchaseService = new PurchaseService();

export const createPurchase = asyncHandler(async (req: Request, res: Response) => {
  const body = req.body;
  const purchaseDate = body.purchaseDate
    ? new Date(body.purchaseDate)
    : undefined;
  const purchase = await purchaseService.createPurchase({
    ...body,
    purchaseDate,
    createdBy: req.user!.id,
  });
  const branchId = purchase.warehouse_branch_id || body.warehouseBranchId;
  const qty = Number(purchase.quantity) || 0;
  const name = purchase.product?.name || 'Product';
  void pushService.notifyInventory({
    branchIds: branchId ? [branchId] : undefined,
    includeAdmins: true,
    excludeUserId: req.user?.id,
    payload: {
      title: 'Stock in recorded',
      body: `${qty} × ${name} added to inventory`,
      url: '/?tab=purchases',
      tag: `stock-in-${purchase.id}`,
      type: 'stock-in',
    },
  });
  new ApiResponse(purchase, 'Purchase logged successfully', 201).send(res);
});

export const createBulkPurchase = asyncHandler(async (req: Request, res: Response) => {
  const body = req.body;
  const purchaseDate = body.purchaseDate ? new Date(body.purchaseDate) : undefined;
  const expiryDate = body.expiryDate ? new Date(body.expiryDate) : undefined;
  const result = await purchaseService.createBulkPurchase({
    ...body,
    purchaseDate,
    expiryDate,
    createdBy: req.user!.id,
  });
  const branchId = body.warehouseBranchId as string | undefined;
  const lines = Number(result?.count) || (Array.isArray(body.items) ? body.items.length : 0);
  void pushService.notifyInventory({
    branchIds: branchId ? [branchId] : undefined,
    includeAdmins: true,
    excludeUserId: req.user?.id,
    payload: {
      title: 'Stock in recorded',
      body: lines > 0 ? `Supplier bill with ${lines} line${lines === 1 ? '' : 's'} saved` : 'New stock in saved',
      url: '/?tab=purchases',
      tag: `stock-in-bulk-${Date.now()}`,
      type: 'stock-in',
    },
  });
  new ApiResponse(result, 'Supplier bill saved successfully', 201).send(res);
});

export const listPurchases = asyncHandler(async (req: Request, res: Response) => {
  const query = req.query as any;
  const startDate = query.startDate ? new Date(query.startDate) : undefined;
  const endDate = query.endDate ? new Date(query.endDate) : undefined;
  const result = await purchaseService.listPurchases({
    page: Number(query.page) || 1,
    limit: Number(query.limit) || 20,
    productId: query.productId,
    supplierId: query.supplierId,
    branchId: query.branchId,
    startDate,
    endDate,
    sortBy: query.sortBy || 'date',
    sortOrder: query.sortOrder === 'asc' ? 'asc' : 'desc',
    search: query.search ? String(query.search) : undefined,
    paymentMode: query.paymentMode || undefined,
    deliveryStatus: query.deliveryStatus || undefined,
    groupBy: query.groupBy === 'bill' ? 'bill' : 'line',
  });
  new ApiResponse(result.data, 'Purchases retrieved', 200, true, result.meta).send(res);
});

export const exportPurchases = asyncHandler(async (req: Request, res: Response) => {
  const query = req.query as any;
  const result = await purchaseService.exportPurchases({
    supplierId: query.supplierId,
    branchId: query.branchId,
    startDate: query.startDate ? new Date(query.startDate) : undefined,
    endDate: query.endDate ? new Date(query.endDate) : undefined,
    search: query.search ? String(query.search) : undefined,
    paymentMode: query.paymentMode || undefined,
    deliveryStatus: query.deliveryStatus || undefined,
    sortOrder: query.sortOrder === 'desc' ? 'desc' : 'asc',
  });
  new ApiResponse(result.bills, 'Purchases export', 200, true, result.meta).send(res);
});

export const getPurchaseById = asyncHandler(async (req: Request, res: Response) => {
  const purchase = await purchaseService.getPurchaseById(req.params.id);
  new ApiResponse(purchase, 'Purchase retrieved').send(res);
});

export const updatePurchase = asyncHandler(async (req: Request, res: Response) => {
  const body = req.body;
  const purchaseDate = body.purchaseDate ? new Date(body.purchaseDate) : undefined;
  const purchase = await purchaseService.updatePurchase(req.params.id, {
    quantity: body.quantity,
    costPrice: body.costPrice,
    salePrice: body.salePrice,
    purchaseDate,
    invoiceRef: body.invoiceRef,
    notes: body.notes,
    deliveryStatus: body.deliveryStatus,
    updatedBy: req.user!.id,
  });
  new ApiResponse(purchase, 'Purchase updated successfully').send(res);
});

export const getMonthlyStats = asyncHandler(async (req: Request, res: Response) => {
  // Admin: the branch chosen in the header (or all); branch users: their own.
  const stats = await purchaseService.getMonthlyStats((req.query.warehouseBranchId as string) || resolveBranchId(req));
  new ApiResponse(stats, 'Monthly stats retrieved').send(res);
});

export const deletePurchase = asyncHandler(async (req: Request, res: Response) => {
  const result = await purchaseService.deletePurchaseLine(req.params.id, req.user!.id);
  new ApiResponse(result, 'Purchase line removed').send(res);
});

export const deleteBill = asyncHandler(async (req: Request, res: Response) => {
  const result = await purchaseService.deleteBill(req.params.anchorId, req.user!.id);
  new ApiResponse(result, 'Supplier bill removed').send(res);
});

export const appendBillLine = asyncHandler(async (req: Request, res: Response) => {
  const body = req.body;
  const purchase = await purchaseService.appendBillLine(req.params.anchorId, {
    productId: body.productId,
    quantity: body.quantity,
    costPrice: body.costPrice,
    salePrice: body.salePrice,
    createdBy: req.user!.id,
  });
  new ApiResponse(purchase, 'Product added to bill', 201).send(res);
});

export const updateStockInBill = asyncHandler(async (req: Request, res: Response) => {
  const body = req.body;
  const purchaseDate = body.purchaseDate ? new Date(body.purchaseDate) : undefined;
  const expiryDate =
    body.expiryDate === null
      ? null
      : body.expiryDate
        ? new Date(body.expiryDate)
        : undefined;
  const purchase = await purchaseService.updateStockInBill(req.params.anchorId, {
    ...body,
    purchaseDate,
    expiryDate,
    updatedBy: req.user!.id,
  });
  new ApiResponse(purchase, 'Stock In bill updated · stock, ledger & cash synced').send(res);
});

export const getHoldPurchases = asyncHandler(async (req: Request, res: Response) => {
  const branchId = (req.query.branchId as string) || undefined;
  const holds = await purchaseService.getHoldPurchases({ branchId });
  new ApiResponse(holds, 'Hold purchases retrieved').send(res);
});

export const createHoldPurchase = asyncHandler(async (req: Request, res: Response) => {
  const body = req.body;
  const hold = await purchaseService.createHoldPurchase({
    branchId: body.branchId,
    supplierId: body.supplierId,
    label: body.label,
    payload: body.payload,
    createdBy: req.user!.id,
  });
  new ApiResponse(hold, 'Stock In held', 201).send(res);
});

export const retrieveHoldPurchase = asyncHandler(async (req: Request, res: Response) => {
  const branchId =
    (req.body?.branchId as string) || (req.query.branchId as string) || undefined;
  const hold = await purchaseService.retrieveHoldPurchase({
    holdId: req.params.holdId,
    branchId,
  });
  new ApiResponse(hold, 'Hold purchase retrieved').send(res);
});

export const deleteHoldPurchase = asyncHandler(async (req: Request, res: Response) => {
  const branchId = (req.query.branchId as string) || undefined;
  await purchaseService.deleteHoldPurchase({
    holdId: req.params.holdId,
    branchId,
  });
  new ApiResponse(null, 'Hold purchase deleted').send(res);
});
