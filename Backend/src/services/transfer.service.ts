import { Prisma, TransferStatus } from '@prisma/client';
import { prisma } from '../prisma/client';
import { AppError } from '../utils/apiError';
import { addDecimal, asNumber } from '../utils/helpers';

/**
 * A transfer is a bill: every product sent together is one `Transfer` row
 * (line), and the rows share `bill_no`. Date, branches and delivery details
 * belong to the bill and are kept the same on all of its lines; product,
 * quantity and status belong to each line.
 */

const BILL_LINE_INCLUDE = {
  product: { select: { id: true, name: true, sku: true, unit: { select: { name: true } } } },
  from_branch: { select: { id: true, name: true } },
  to_branch: { select: { id: true, name: true } },
  user: { select: { email: true } },
} satisfies Prisma.TransferInclude;
type BillLine = Prisma.TransferGetPayload<{ include: typeof BILL_LINE_INCLUDE }>;

const BILL_LINE_ORDER: Prisma.TransferOrderByWithRelationInput[] = [{ line_no: 'asc' }, { created_at: 'asc' }];

type Actor = { actorBranchId?: string; isAdmin?: boolean };

export interface TransferDetails {
  notes?: string | null;
  reason?: string | null;
  carrierName?: string | null;
  vehicleNo?: string | null;
  receiverName?: string | null;
  transferDate?: Date;
  estimatedArrival?: Date | null;
}

export interface TransferBillEdit extends TransferDetails {
  fromBranchId?: string;
  toBranchId?: string;
  lines?: { id: string; quantity?: number; productId?: string }[];
  addLines?: { productId: string; quantity: number }[];
  removeLineIds?: string[];
}

interface TransferListParams {
  page?: number;
  limit?: number;
  fromBranchId?: string;
  toBranchId?: string;
  productId?: string;
  status?: string;
  startDate?: Date;
  endDate?: Date;
  branchId?: string;
  search?: string;
  /** List only what is waiting at branchId; chip counts ignore this overlay. */
  incomingOnly?: boolean;
  sortBy?: string;
  sortOrder?: 'asc' | 'desc';
}

/** A big bill is several statements per product. */
const BILL_TX = { maxWait: 10_000, timeout: 60_000 };

const ALLOWED_STATUS: Record<TransferStatus, TransferStatus[]> = {
  PENDING: ['DISPATCHED', 'RECEIVED', 'CANCELLED'],
  DISPATCHED: ['RECEIVED', 'CANCELLED'],
  RECEIVED: [],
  CANCELLED: [],
};

const isOpen = (line: { status: TransferStatus }) => line.status === 'PENDING' || line.status === 'DISPATCHED';

function generateTransferRef(): string {
  return `TRF-${Date.now()}-${Math.random().toString(36).slice(2, 8).toUpperCase()}`;
}

/** Status of a whole bill. PARTIAL = some products received, others still on the way. */
function billStatus(has: (status: TransferStatus) => boolean): TransferStatus | 'PARTIAL' {
  const onTheWay = has('PENDING') || has('DISPATCHED');
  if (has('RECEIVED')) return onTheWay ? 'PARTIAL' : 'RECEIVED';
  if (has('DISPATCHED')) return 'DISPATCHED';
  return has('PENDING') ? 'PENDING' : 'CANCELLED';
}

function detailColumns(d: TransferDetails) {
  return {
    notes: d.notes,
    reason: d.reason,
    carrier_name: d.carrierName,
    vehicle_no: d.vehicleNo,
    receiver_name: d.receiverName,
    transfer_date: d.transferDate,
    estimated_arrival: d.estimatedArrival,
  };
}

/** Stock leaves on save, so the date cannot be ahead of now (some slack for fast device clocks). */
function assertDateNotAhead(date?: Date) {
  if (date && date.getTime() > Date.now() + 5 * 60 * 1000) {
    throw new AppError(400, 'Transfer date cannot be in the future');
  }
}

function assertQuantities(items: { quantity?: number }[]) {
  if (items.some((i) => i.quantity !== undefined && !(Number(i.quantity) > 0))) {
    throw new AppError(400, 'Quantity must be greater than 0');
  }
}

/** A bill as the screens show it. `lines` must be all lines of the bill, in order. */
function toBill(lines: BillLine[]) {
  const first = lines[0];
  // Products taken off the bill don't count — unless the whole bill was cancelled.
  const kept = lines.filter((l) => l.status !== 'CANCELLED');
  const counted = kept.length ? kept : lines;
  return {
    id: first.bill_no,
    bill_no: first.bill_no,
    reference_no: first.reference_no || first.bill_no,
    status: billStatus((s) => lines.some((l) => l.status === s)),
    transfer_date: first.transfer_date,
    estimated_arrival: first.estimated_arrival,
    reason: first.reason,
    carrier_name: first.carrier_name,
    vehicle_no: first.vehicle_no,
    receiver_name: first.receiver_name,
    notes: first.notes,
    from_branch_id: first.from_branch_id,
    from_branch: first.from_branch,
    to_branch_id: first.to_branch_id,
    to_branch: first.to_branch,
    user: first.user,
    created_at: first.created_at,
    product_count: counted.length,
    received_count: lines.filter((l) => l.status === 'RECEIVED').length,
    quantity: asNumber(counted.reduce((sum, l) => addDecimal(sum, l.quantity), new Prisma.Decimal(0))),
    lines: lines.map((l) => ({
      id: l.id,
      line_no: l.line_no,
      product_id: l.product_id,
      product: l.product,
      quantity: asNumber(l.quantity),
      status: l.status,
      received_at: l.received_at,
    })),
  };
}

export class TransferService {
  /** Create one bill with all its products. Everything is saved, or nothing. */
  async createBill(
    data: TransferDetails & {
      fromBranchId: string;
      toBranchId: string;
      createdBy: string;
      lines: { productId: string; quantity: number }[];
    },
  ) {
    if (data.fromBranchId === data.toBranchId) {
      throw new AppError(400, 'Cannot transfer to the same location');
    }
    if (!data.lines.length) throw new AppError(400, 'Add at least one product');
    assertQuantities(data.lines);
    assertDateNotAhead(data.transferDate);

    const billNo = generateTransferRef();
    await prisma.$transaction(async (tx) => {
      const route = await this.loadRoute(tx, data.fromBranchId, data.toBranchId);
      await this.loadProductNames(tx, data.lines.map((l) => l.productId));
      await this.insertLines(
        tx,
        {
          ...detailColumns(data),
          reason: data.reason || 'Stock Replenishment',
          bill_no: billNo,
          from_branch_id: data.fromBranchId,
          to_branch_id: data.toBranchId,
          created_by: data.createdBy,
        },
        data.lines,
        { firstLineNo: 1, toName: route.to, userId: data.createdBy },
      );
    }, BILL_TX);
    return this.getBill(billNo);
  }

  /** One product as its own bill. */
  async createTransfer({
    productId,
    quantity,
    ...data
  }: TransferDetails & {
    productId: string;
    quantity: number;
    fromBranchId: string;
    toBranchId: string;
    createdBy: string;
  }) {
    const bill = await this.createBill({ ...data, lines: [{ productId, quantity }] });
    return this.getTransferById(bill.lines[0].id);
  }

  /**
   * Write product lines and take their stock from the source. The stock is then
   * in transit until the destination receives it. On-hand may go negative, so a
   * warehouse can move stock before counts catch up.
   */
  private async insertLines(
    tx: Prisma.TransactionClient,
    bill: Omit<Prisma.TransferUncheckedCreateInput, 'product_id' | 'quantity'> & { bill_no: string },
    items: { productId: string; quantity: number }[],
    meta: { firstLineNo: number; toName: string; userId?: string },
  ) {
    for (const [i, item] of items.entries()) {
      const lineNo = meta.firstLineNo + i;
      const line = await tx.transfer.create({
        data: {
          ...bill,
          product_id: item.productId,
          quantity: item.quantity,
          line_no: lineNo,
          reference_no: lineNo === 1 ? bill.bill_no : `${bill.bill_no}-${lineNo}`,
          status: 'DISPATCHED',
        },
      });
      await this.changeStock(tx, {
        productId: item.productId,
        branchId: bill.from_branch_id,
        delta: -item.quantity,
        movementType: 'TRANSFER_OUT',
        referenceId: line.id,
        referenceType: 'transfer',
        notes: `Transfer to ${meta.toName} - ${bill.bill_no}`,
        userId: meta.userId,
      });
    }
  }

  private async loadRoute(tx: Prisma.TransactionClient, fromBranchId: string, toBranchId: string) {
    const branches = await tx.branch.findMany({
      where: { id: { in: [fromBranchId, toBranchId] } },
      select: { id: true, name: true },
    });
    const from = branches.find((b) => b.id === fromBranchId);
    const to = branches.find((b) => b.id === toBranchId);
    if (!from || !to) throw new AppError(404, 'Branch not found');
    return { from: from.name, to: to.name };
  }

  private async loadProductNames(tx: Prisma.TransactionClient, ids: string[]) {
    if (!ids.length) return new Map<string, string>();
    const products = await tx.product.findMany({ where: { id: { in: ids } }, select: { id: true, name: true } });
    const names = new Map(products.map((p) => [p.id, p.name]));
    if (ids.some((id) => !names.has(id))) throw new AppError(404, 'Product not found');
    return names;
  }

  /** Lines of a bill, locked so two people can't receive or edit it at the same moment. */
  private async lockBill(tx: Prisma.TransactionClient, billNo: string) {
    await tx.$queryRaw`SELECT id FROM "Transfer" WHERE bill_no = ${billNo} FOR UPDATE`;
    const lines = await tx.transfer.findMany({
      where: { bill_no: billNo },
      orderBy: BILL_LINE_ORDER,
      include: BILL_LINE_INCLUDE,
    });
    if (!lines.length) throw new AppError(404, 'Transfer not found');
    return lines;
  }

  private assertOnRoute(bill: BillLine, actor: Actor | undefined, action: string) {
    if (actor?.isAdmin) return;
    const branch = actor?.actorBranchId;
    if (!branch || (bill.from_branch_id !== branch && bill.to_branch_id !== branch)) {
      throw new AppError(403, `Only the sending or receiving branch (or admin) can ${action}`);
    }
  }

  /** Has the destination already been credited for this line? (older
   *  transfers credited it at creation time). */
  private async destinationCredited(tx: Prisma.TransactionClient, transferId: string, toBranchId: string) {
    const movement = await tx.stockMovement.findFirst({
      where: {
        reference_id: transferId,
        reference_type: 'transfer',
        movement_type: 'TRANSFER_IN',
        branch_id: toBranchId,
      },
      select: { id: true },
    });
    return Boolean(movement);
  }

  private async changeStock(
    tx: Prisma.TransactionClient,
    params: {
      productId: string;
      branchId: string;
      delta: number;
      movementType: 'TRANSFER_IN' | 'TRANSFER_OUT';
      referenceId: string;
      referenceType: string;
      notes: string;
      userId?: string;
    },
  ) {
    // Increment in the database, so a sale at the same moment isn't overwritten.
    const { current_quantity: next } = await tx.stock.upsert({
      where: { product_id_branch_id: { product_id: params.productId, branch_id: params.branchId } },
      update: { current_quantity: { increment: params.delta } },
      create: { product_id: params.productId, branch_id: params.branchId, current_quantity: params.delta },
    });
    await tx.stockMovement.create({
      data: {
        product_id: params.productId,
        branch_id: params.branchId,
        movement_type: params.movementType,
        reference_id: params.referenceId,
        reference_type: params.referenceType,
        quantity_change: params.delta,
        previous_qty: addDecimal(next, -params.delta),
        new_qty: next,
        notes: params.notes,
        created_by: params.userId,
      },
    });
  }

  /**
   * Swap one stock effect of a line for another (quantities are signed:
   * negative = left the branch). Same product and branch → one net movement.
   */
  private async replaceStockEffect(
    tx: Prisma.TransactionClient,
    before: { productId: string; branchId: string; qty: number },
    after: { productId: string; branchId: string; qty: number },
    meta: { referenceId: string; notes: string; userId?: string; movedReferenceType?: string },
  ) {
    const sameShelf = before.productId === after.productId && before.branchId === after.branchId;
    const moves = sameShelf
      ? [{ ...after, delta: asNumber(addDecimal(after.qty, -before.qty)), referenceType: 'transfer_edit' }]
      : [
          { ...before, delta: -before.qty, referenceType: 'transfer_edit' },
          { ...after, delta: after.qty, referenceType: meta.movedReferenceType || 'transfer_edit' },
        ];
    for (const move of moves) {
      if (move.delta === 0) continue;
      await this.changeStock(tx, {
        productId: move.productId,
        branchId: move.branchId,
        delta: move.delta,
        movementType: move.delta < 0 ? 'TRANSFER_OUT' : 'TRANSFER_IN',
        referenceId: meta.referenceId,
        referenceType: move.referenceType,
        notes: meta.notes,
        userId: meta.userId,
      });
    }
  }

  /**
   * Edit a bill, also after it is received (only cancelled bills are closed).
   * Date and details apply to every product; lines can be corrected, added or
   * removed. Stock already left the source on create, so quantity / product /
   * branch changes move it there; products already received (or legacy lines
   * credited at creation) are corrected at the destination too. A product
   * added later is in transit until received. Products and branches:
   * company-wide roles only.
   */
  async updateBill(billNo: string, data: TransferBillEdit, userId?: string, opts?: Actor) {
    const { fromBranchId, toBranchId, lines: lineEdits = [], addLines = [], removeLineIds = [], ...details } = data;
    const columns = detailColumns(details);
    const changesDetails = Object.values(columns).some((v) => v !== undefined);
    if (
      !changesDetails &&
      !fromBranchId &&
      !toBranchId &&
      !lineEdits.length &&
      !addLines.length &&
      !removeLineIds.length
    ) {
      throw new AppError(400, 'Nothing to update');
    }
    assertQuantities([...lineEdits, ...addLines]);
    assertDateNotAhead(details.transferDate);

    await prisma.$transaction(async (tx) => {
      const lines = await this.lockBill(tx, billNo);
      const bill = lines[0];
      if (lines.every((l) => l.status === 'CANCELLED')) {
        throw new AppError(400, 'A cancelled transfer cannot be edited');
      }
      this.assertOnRoute(bill, opts, 'edit this transfer');

      const activeLine = (id: string) => {
        const line = lines.find((l) => l.id === id);
        if (!line) throw new AppError(404, 'Product line not found on this transfer');
        if (line.status === 'CANCELLED') {
          throw new AppError(400, `${line.product.name} was taken off this transfer and can't be changed`);
        }
        return line;
      };
      const removed = new Set(removeLineIds.map((id) => activeLine(id).id));
      const edits = lineEdits.filter((e) => !removed.has(e.id)).map((e) => ({ ...e, line: activeLine(e.id) }));
      const productEdits = edits.filter((e) => e.productId && e.productId !== e.line.product_id);

      const route = {
        fromBranchId: fromBranchId ?? bill.from_branch_id,
        toBranchId: toBranchId ?? bill.to_branch_id,
      };
      const routeChanged =
        route.fromBranchId !== bill.from_branch_id || route.toBranchId !== bill.to_branch_id;

      if ((routeChanged || productEdits.length || addLines.length) && !opts?.isAdmin) {
        throw new AppError(403, 'Only admin or warehouse can change the product or branches of a transfer');
      }
      if (route.fromBranchId === route.toBranchId) {
        throw new AppError(400, 'Cannot transfer to the same location');
      }
      if (!addLines.length && !lines.some((l) => l.status !== 'CANCELLED' && !removed.has(l.id))) {
        throw new AppError(400, 'Keep at least one product, or cancel the transfer instead');
      }
      const branchNames = await this.loadRoute(tx, route.fromBranchId, route.toBranchId);
      const productNames = await this.loadProductNames(tx, [
        ...productEdits.map((e) => e.productId!),
        ...addLines.map((l) => l.productId),
      ]);

      // A received product taken off goes back to the source and out of the destination.
      for (const id of removed) {
        await this.setLineStatus(tx, activeLine(id), 'CANCELLED', userId, 'Removed from transfer');
      }

      for (const line of lines.filter((l) => l.status !== 'CANCELLED' && !removed.has(l.id))) {
        const edit = edits.find((e) => e.id === line.id);
        const before = asNumber(line.quantity);
        const after = { productId: edit?.productId ?? line.product_id, qty: edit?.quantity ?? before };

        const changes: string[] = [];
        if (after.qty !== before) changes.push(`qty ${before} → ${after.qty}`);
        if (after.productId !== line.product_id) {
          changes.push(`product ${line.product.name} → ${productNames.get(after.productId)}`);
        }
        if (route.fromBranchId !== line.from_branch_id) {
          changes.push(`from ${line.from_branch.name} → ${branchNames.from}`);
        }
        if (route.toBranchId !== line.to_branch_id) {
          changes.push(`to ${line.to_branch.name} → ${branchNames.to}`);
        }
        if (!changes.length) continue;

        const meta = {
          referenceId: line.id,
          notes: `Transfer corrected: ${changes.join(', ')} - ${line.reference_no || line.id}`,
          userId,
        };
        const credited = await this.destinationCredited(tx, line.id, line.to_branch_id);
        await this.replaceStockEffect(
          tx,
          { productId: line.product_id, branchId: line.from_branch_id, qty: -before },
          { productId: after.productId, branchId: route.fromBranchId, qty: -after.qty },
          meta,
        );
        if (credited) {
          await this.replaceStockEffect(
            tx,
            { productId: line.product_id, branchId: line.to_branch_id, qty: before },
            { productId: after.productId, branchId: route.toBranchId, qty: after.qty },
            // 'transfer' marks the new destination as credited, so Receive won't add it twice.
            { ...meta, movedReferenceType: 'transfer' },
          );
        }
        await tx.transfer.update({
          where: { id: line.id },
          data: { product_id: after.productId, quantity: after.qty },
        });
      }

      if (changesDetails || routeChanged) {
        await tx.transfer.updateMany({
          where: { bill_no: billNo },
          data: { ...columns, from_branch_id: route.fromBranchId, to_branch_id: route.toBranchId },
        });
      }

      if (addLines.length) {
        const header = await tx.transfer.findUniqueOrThrow({
          where: { id: bill.id },
          select: {
            bill_no: true,
            from_branch_id: true,
            to_branch_id: true,
            transfer_date: true,
            estimated_arrival: true,
            reason: true,
            carrier_name: true,
            vehicle_no: true,
            receiver_name: true,
            notes: true,
            created_by: true,
          },
        });
        await this.insertLines(tx, header, addLines, {
          firstLineNo: Math.max(...lines.map((l) => l.line_no)) + 1,
          toName: branchNames.to,
          userId,
        });
      }
    }, BILL_TX);
    return this.getBill(billNo);
  }

  /** Edit through one product line; date, details and branches still apply to its whole bill. */
  async updateTransfer(
    id: string,
    {
      quantity,
      productId,
      ...bill
    }: TransferDetails & { quantity?: number; productId?: string; fromBranchId?: string; toBranchId?: string },
    userId?: string,
    opts?: Actor,
  ) {
    const { bill_no } = await this.getTransferById(id);
    const changesLine = quantity !== undefined || productId !== undefined;
    await this.updateBill(bill_no, { ...bill, lines: changesLine ? [{ id, quantity, productId }] : [] }, userId, opts);
    return this.getTransferById(id);
  }

  /**
   * Receive, cancel or dispatch a bill: all of its open products, or only
   * `lineIds` (e.g. 4 of 5 products arrived — the fifth stays in transit).
   */
  async updateBillStatus(
    billNo: string,
    status: TransferStatus,
    userId?: string,
    opts?: Actor & { lineIds?: string[] },
  ) {
    await prisma.$transaction(async (tx) => {
      const lines = await this.lockBill(tx, billNo);
      const ids = opts?.lineIds && new Set(opts.lineIds);
      const chosen = ids ? lines.filter((l) => ids.has(l.id)) : lines.filter(isOpen);
      if (ids && chosen.length !== ids.size) {
        throw new AppError(404, 'Product line not found on this transfer');
      }

      // Receive: destination branch, or company-wide admin / warehouse acting for them.
      if (status === 'RECEIVED' && !opts?.isAdmin) {
        if (!opts?.actorBranchId || lines[0].to_branch_id !== opts.actorBranchId) {
          throw new AppError(
            403,
            'Only the destination branch (or admin / warehouse) can mark this transfer as received',
          );
        }
      }
      // Cancel / Not received: sender, destination, or company-wide admin.
      if (status === 'CANCELLED') this.assertOnRoute(lines[0], opts, 'cancel / mark not received');
      if (status === 'DISPATCHED' && opts?.actorBranchId && !opts.isAdmin) {
        throw new AppError(403, 'Transfers are dispatched automatically when created');
      }

      // Already there (the button was tapped twice) is fine; any other closed state is not.
      const todo = chosen.filter((l) => l.status !== status);
      const blocked = todo.find((l) => !ALLOWED_STATUS[l.status].includes(status))?.status;
      const closedAs = chosen.length ? undefined : billStatus((s) => lines.some((l) => l.status === s));
      const refused = blocked ?? (closedAs !== status ? closedAs : undefined);
      if (refused) {
        throw new AppError(400, `A ${refused.toLowerCase()} transfer cannot be marked ${status.toLowerCase()}`);
      }
      for (const line of todo) await this.setLineStatus(tx, line, status, userId);
    }, BILL_TX);
    return this.getBill(billNo);
  }

  /** Same, for a single product line by its id. */
  async updateTransferStatus(id: string, status: TransferStatus, userId?: string, opts?: Actor) {
    const { bill_no } = await this.getTransferById(id);
    await this.updateBillStatus(bill_no, status, userId, { ...opts, lineIds: [id] });
    return this.getTransferById(id);
  }

  /** Move one line to a new status, with its stock. */
  private async setLineStatus(
    tx: Prisma.TransactionClient,
    line: BillLine,
    status: TransferStatus,
    userId?: string,
    cancelNote = 'Transfer cancelled',
  ) {
    const qty = asNumber(line.quantity);
    const ref = line.reference_no || line.id;
    const move = { productId: line.product_id, referenceId: line.id, userId };
    const credited = await this.destinationCredited(tx, line.id, line.to_branch_id);

    if (status === 'RECEIVED' && !credited) {
      await this.changeStock(tx, {
        ...move,
        branchId: line.to_branch_id,
        delta: qty,
        movementType: 'TRANSFER_IN',
        referenceType: 'transfer',
        notes: `Received from ${line.from_branch.name} - ${ref}`,
      });
    }

    if (status === 'CANCELLED') {
      // Return the goods to the source branch...
      await this.changeStock(tx, {
        ...move,
        branchId: line.from_branch_id,
        delta: qty,
        movementType: 'TRANSFER_IN',
        referenceType: 'transfer_cancel',
        notes: `${cancelNote} - returned to source - ${ref}`,
      });
      // ...and undo the destination credit on older transfers.
      if (credited) {
        await this.changeStock(tx, {
          ...move,
          branchId: line.to_branch_id,
          delta: -qty,
          movementType: 'TRANSFER_OUT',
          referenceType: 'transfer_cancel',
          notes: `${cancelNote} - reversed at destination - ${ref}`,
        });
      }
    }

    await tx.transfer.update({
      where: { id: line.id },
      data: { status, ...(status === 'RECEIVED' ? { received_at: new Date(), received_by: userId } : {}) },
    });
  }

  /** Filters shared by the bill list and the line list (each applies status itself). */
  private listWhere(params: TransferListParams) {
    const where: Prisma.TransferWhereInput = {};
    if (params.fromBranchId) where.from_branch_id = params.fromBranchId;
    // incomingOnly overlays destination on the list only — keep chip counts on branch scope.
    if (!(params.incomingOnly && params.branchId) && params.toBranchId) where.to_branch_id = params.toBranchId;
    if (params.productId) where.product_id = params.productId;
    const and: Prisma.TransferWhereInput[] = [];
    if (params.branchId) {
      and.push({ OR: [{ from_branch_id: params.branchId }, { to_branch_id: params.branchId }] });
    }
    const search = params.search?.trim();
    if (search) {
      const contains = { contains: search, mode: 'insensitive' as const };
      and.push({
        OR: [
          { bill_no: contains },
          { reference_no: contains },
          { carrier_name: contains },
          { vehicle_no: contains },
          { product: { name: contains } },
          { product: { sku: contains } },
          { from_branch: { name: contains } },
          { to_branch: { name: contains } },
        ],
      });
    }
    if (and.length) where.AND = and;
    if (params.startDate || params.endDate) {
      where.transfer_date = {};
      if (params.startDate) where.transfer_date.gte = params.startDate;
      if (params.endDate) where.transfer_date.lte = params.endDate;
    }
    return where;
  }

  /** Bills with stock waiting to be received. No branchId = company-wide (admin / warehouse). */
  private async countBillsToReceive(branchId?: string) {
    const bills = await prisma.transfer.groupBy({
      by: ['bill_no'],
      where: {
        status: 'DISPATCHED',
        ...(branchId ? { to_branch_id: branchId } : {}),
      },
    });
    return bills.length;
  }

  /** One row per bill, each with all of its products. */
  async listBills(params: TransferListParams) {
    const page = Math.max(params.page || 1, 1);
    const limit = Math.min(Math.max(params.limit || 20, 1), 100);
    const dir = params.sortOrder === 'asc' ? 1 : -1;

    let where = this.listWhere(params);
    if (params.search?.trim() || params.productId) {
      // Match on any product, then show (and count) the whole bill.
      const hits = await prisma.transfer.findMany({ where, distinct: ['bill_no'], select: { bill_no: true } });
      where = { bill_no: { in: hits.map((h) => h.bill_no) } };
    }

    const groups = await prisma.transfer.groupBy({
      by: ['bill_no', 'status'],
      where,
      _sum: { quantity: true },
      _min: { created_at: true, from_branch_id: true, to_branch_id: true },
      _max: { transfer_date: true },
    });
    const grouped = new Map<string, typeof groups>();
    for (const g of groups) grouped.set(g.bill_no, [...(grouped.get(g.bill_no) ?? []), g]);

    const bills = [...grouped].map(([billNo, rows]) => {
      const qty = (...statuses: TransferStatus[]) =>
        rows.reduce((sum, r) => sum + (statuses.includes(r.status) ? asNumber(r._sum.quantity) : 0), 0);
      const status = billStatus((s) => rows.some((r) => r.status === s));
      return {
        billNo,
        status,
        // A partly received bill still has stock on the way, so it counts as in transit.
        bucket: status === 'PARTIAL' ? TransferStatus.DISPATCHED : status,
        units: status === 'CANCELLED' ? qty('CANCELLED') : qty('PENDING', 'DISPATCHED', 'RECEIVED'),
        unitsInTransit: qty('PENDING', 'DISPATCHED'),
        toReceive: rows.some((r) => r.status === 'DISPATCHED'),
        date: Math.max(...rows.map((r) => r._max.transfer_date!.getTime())),
        createdAt: Math.min(...rows.map((r) => r._min.created_at!.getTime())),
        from: rows[0]._min.from_branch_id!,
        to: rows[0]._min.to_branch_id!,
      };
    });

    const statusCounts: Record<TransferStatus, number> = { PENDING: 0, DISPATCHED: 0, RECEIVED: 0, CANCELLED: 0 };
    for (const b of bills) statusCounts[b.bucket] += 1;

    const matching = bills.filter((b) =>
      params.incomingOnly && params.branchId
        ? b.toReceive && b.to === params.branchId
        : !params.status || b.bucket === params.status,
    );

    const label = await this.billSortLabel(params.sortBy, where);
    const compare = (a: (typeof bills)[number], b: (typeof bills)[number]) => {
      if (label) return label(a).localeCompare(label(b));
      if (params.sortBy === 'quantity') return a.units - b.units;
      if (params.sortBy === 'status') return a.status.localeCompare(b.status);
      if (params.sortBy === 'reference') return a.billNo.localeCompare(b.billNo);
      return a.date - b.date || a.createdAt - b.createdAt;
    };
    matching.sort((a, b) => dir * compare(a, b) || b.date - a.date || b.createdAt - a.createdAt);

    const pageNos = matching.slice((page - 1) * limit, page * limit).map((b) => b.billNo);
    const [lines, incomingToReceive] = await Promise.all([
      prisma.transfer.findMany({
        where: { bill_no: { in: pageNos } },
        orderBy: BILL_LINE_ORDER,
        include: BILL_LINE_INCLUDE,
      }),
      this.countBillsToReceive(params.branchId),
    ]);

    return {
      data: pageNos
        .map((billNo) => lines.filter((l) => l.bill_no === billNo))
        .filter((billLines) => billLines.length)
        .map(toBill),
      meta: {
        total: matching.length,
        page,
        limit,
        totalPages: Math.max(1, Math.ceil(matching.length / limit)),
        statusCounts,
        allCount: bills.length,
        unitsInTransit: bills.reduce((sum, b) => sum + b.unitsInTransit, 0),
        /** Transfers arriving at the scoped branch — waiting to Receive. */
        incomingToReceive,
      },
    };
  }

  /** Text to sort by: first product of the bill, or a branch name. */
  private async billSortLabel(sortBy: string | undefined, where: Prisma.TransferWhereInput) {
    if (sortBy === 'product') {
      const first = await prisma.transfer.findMany({
        where,
        orderBy: { line_no: 'asc' },
        distinct: ['bill_no'],
        select: { bill_no: true, product: { select: { name: true } } },
      });
      const names = new Map(first.map((l) => [l.bill_no, l.product.name]));
      return (b: { billNo: string }) => names.get(b.billNo) ?? '';
    }
    if (sortBy === 'from' || sortBy === 'to') {
      const branches = await prisma.branch.findMany({ select: { id: true, name: true } });
      const names = new Map(branches.map((b) => [b.id, b.name]));
      return (b: { from: string; to: string }) => names.get(b[sortBy]) ?? '';
    }
    return null;
  }

  async getBill(billNo: string) {
    const lines = await prisma.transfer.findMany({
      where: { bill_no: billNo },
      orderBy: BILL_LINE_ORDER,
      include: BILL_LINE_INCLUDE,
    });
    if (!lines.length) throw new AppError(404, 'Transfer not found');
    return toBill(lines);
  }

  /** One row per product line (exports). */
  async listTransfers(params: TransferListParams) {
    const page = Math.max(params.page || 1, 1);
    // Allow larger pages for filtered exports (cap keeps abuse in check).
    const limit = Math.min(Math.max(params.limit || 20, 1), 5000);
    const skip = (page - 1) * limit;
    const dir = params.sortOrder === 'asc' ? 'asc' : 'desc';
    const orderBy: Prisma.TransferOrderByWithRelationInput[] = (() => {
      switch (params.sortBy) {
        case 'product':
          return [{ product: { name: dir } }, { transfer_date: 'desc' }];
        case 'quantity':
          return [{ quantity: dir }, { transfer_date: 'desc' }];
        case 'from':
          return [{ from_branch: { name: dir } }, { transfer_date: 'desc' }];
        case 'to':
          return [{ to_branch: { name: dir } }, { transfer_date: 'desc' }];
        case 'status':
          return [{ status: dir }, { transfer_date: 'desc' }];
        case 'reference':
          return [{ reference_no: dir }, { transfer_date: 'desc' }];
        case 'date':
        default:
          // Products of one bill stay together, in the order they were entered.
          return [{ transfer_date: dir }, { bill_no: 'asc' }, { line_no: 'asc' }];
      }
    })();

    const where = this.listWhere(params);
    // Status counts ignore status + incomingOnly so chips stay stable while browsing.
    let listWhere: Prisma.TransferWhereInput = params.status
      ? { ...where, status: params.status as TransferStatus }
      : { ...where };
    if (params.incomingOnly && params.branchId) {
      listWhere = { ...where, to_branch_id: params.branchId, status: 'DISPATCHED' };
    }

    const [total, transfers, byStatus, inTransit, incomingToReceive] = await Promise.all([
      prisma.transfer.count({ where: listWhere }),
      prisma.transfer.findMany({
        where: listWhere,
        skip,
        take: limit,
        orderBy,
        include: {
          product: true,
          from_branch: true,
          to_branch: true,
          user: { select: { email: true } },
        },
      }),
      prisma.transfer.groupBy({ by: ['status'], where, _count: { _all: true } }),
      prisma.transfer.aggregate({
        where: { ...where, status: { in: ['PENDING', 'DISPATCHED'] } },
        _sum: { quantity: true },
      }),
      this.countBillsToReceive(params.branchId),
    ]);

    const statusCounts: Record<string, number> = { PENDING: 0, DISPATCHED: 0, RECEIVED: 0, CANCELLED: 0 };
    for (const row of byStatus) statusCounts[row.status] = row._count._all;

    return {
      data: transfers,
      meta: {
        total,
        page,
        limit,
        totalPages: Math.max(1, Math.ceil(total / limit)),
        statusCounts,
        allCount: Object.values(statusCounts).reduce((a, b) => a + b, 0),
        unitsInTransit: asNumber(inTransit._sum.quantity || 0),
        /** Bills (not products) arriving at the scoped branch — waiting to Receive. */
        incomingToReceive,
      },
    };
  }

  async getTransferById(id: string) {
    const transfer = await prisma.transfer.findUnique({
      where: { id },
      include: {
        product: true,
        from_branch: true,
        to_branch: true,
        user: { select: { email: true } },
      },
    });
    if (!transfer) throw new AppError(404, 'Transfer not found');
    return transfer;
  }

  async getPendingTransfers(branchId?: string) {
    const where: Prisma.TransferWhereInput = {
      status: { in: ['PENDING', 'DISPATCHED'] },
    };
    if (branchId) {
      where.OR = [
        { from_branch_id: branchId },
        { to_branch_id: branchId },
      ];
    }
    return prisma.transfer.findMany({
      where,
      orderBy: { transfer_date: 'desc' },
      include: {
        product: true,
        from_branch: true,
        to_branch: true,
      },
    });
  }
}
