import { TransferStatus } from '@prisma/client';
import { prisma } from '../prisma/client';
import { AppError } from '../utils/apiError';
import { addDecimal, asNumber } from '../utils/helpers';
import { Prisma } from '@prisma/client';

function generateTransferRef(): string {
  return `TRF-${Date.now()}-${Math.random().toString(36).slice(2, 8).toUpperCase()}`;
}

export class TransferService {
  async createTransfer(data: {
    productId: string;
    quantity: number;
    fromBranchId: string;
    toBranchId: string;
    notes?: string;
    createdBy: string;
    reason?: string;
    carrierName?: string;
    vehicleNo?: string;
    estimatedArrival?: string | Date;
    receiverName?: string;
  }) {
    if (data.fromBranchId === data.toBranchId) {
      throw new AppError(400, 'Cannot transfer to the same location');
    }
    if (data.quantity <= 0) {
      throw new AppError(400, 'Quantity must be greater than 0');
    }

    return prisma.$transaction(async (tx) => {
      // Allow transfers even when source has 0 / less than requested — on-hand
      // may go negative so warehouse can move stock before counts catch up.
      let sourceStock = await tx.stock.findUnique({
        where: {
          product_id_branch_id: {
            product_id: data.productId,
            branch_id: data.fromBranchId,
          },
        },
      });

      if (!sourceStock) {
        sourceStock = await tx.stock.create({
          data: {
            product_id: data.productId,
            branch_id: data.fromBranchId,
            current_quantity: 0,
          },
        });
      }

      const referenceNo = generateTransferRef();
      const transfer = await tx.transfer.create({
        data: {
          product_id: data.productId,
          quantity: data.quantity,
          from_branch_id: data.fromBranchId,
          to_branch_id: data.toBranchId,
          // Stock already leaves the source on create — start as in-transit so
          // the destination only needs to Receive (no separate Dispatch step).
          status: 'DISPATCHED',
          reference_no: referenceNo,
          reason: data.reason || 'Stock Replenishment',
          carrier_name: data.carrierName,
          vehicle_no: data.vehicleNo,
          estimated_arrival: data.estimatedArrival,
          receiver_name: data.receiverName,
          notes: data.notes,
          created_by: data.createdBy,
        },
        include: {
          product: true,
          from_branch: true,
          to_branch: true,
          user: { select: { email: true } },
        },
      });

      const previousQty = sourceStock.current_quantity;
      const newSourceQty = addDecimal(previousQty, -data.quantity);
      await tx.stock.update({
        where: {
          product_id_branch_id: {
            product_id: data.productId,
            branch_id: data.fromBranchId,
          },
        },
        data: { current_quantity: newSourceQty },
      });

      // Stock leaves the source now and is "in transit" until the destination
      // receives it (see updateTransferStatus). It used to be credited to the
      // destination immediately, so Dispatch/Receive were labels only.
      await tx.stockMovement.create({
        data: {
          product_id: data.productId,
          branch_id: data.fromBranchId,
          movement_type: 'TRANSFER_OUT',
          reference_id: transfer.id,
          reference_type: 'transfer',
          quantity_change: -data.quantity,
          previous_qty: previousQty,
          new_qty: newSourceQty,
          notes: `Transfer to ${transfer.to_branch?.name || data.toBranchId} - ${referenceNo}`,
          created_by: data.createdBy,
        },
      });

      return transfer;
    });
  }

  /** Has the destination already been credited for this transfer? (older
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
    const existing = await tx.stock.findUnique({
      where: { product_id_branch_id: { product_id: params.productId, branch_id: params.branchId } },
    });
    const previous = existing ? existing.current_quantity : new Prisma.Decimal(0);
    const next = addDecimal(previous, params.delta);
    if (existing) {
      await tx.stock.update({
        where: { product_id_branch_id: { product_id: params.productId, branch_id: params.branchId } },
        data: { current_quantity: next },
      });
    } else {
      await tx.stock.create({
        data: { product_id: params.productId, branch_id: params.branchId, current_quantity: next },
      });
    }
    await tx.stockMovement.create({
      data: {
        product_id: params.productId,
        branch_id: params.branchId,
        movement_type: params.movementType,
        reference_id: params.referenceId,
        reference_type: params.referenceType,
        quantity_change: params.delta,
        previous_qty: previous,
        new_qty: next,
        notes: params.notes,
        created_by: params.userId,
      },
    });
  }

  /**
   * Swap one stock effect of a transfer for another (quantities are signed:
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
   * Edit a transfer while its stock is still in transit: date, details,
   * quantity, product or branches. Stock already left the source on create, so
   * a change to quantity / product / branches moves it accordingly; if the
   * destination was already credited (legacy transfers), that side moves too.
   * Product and branches can only be changed by company-wide roles.
   */
  async updateTransfer(
    id: string,
    data: {
      quantity?: number;
      notes?: string | null;
      reason?: string | null;
      carrierName?: string | null;
      vehicleNo?: string | null;
      receiverName?: string | null;
      transferDate?: Date;
      estimatedArrival?: Date | null;
      productId?: string;
      fromBranchId?: string;
      toBranchId?: string;
    },
    userId?: string,
    opts?: { actorBranchId?: string; isAdmin?: boolean },
  ) {
    if (Object.values(data).every((v) => v === undefined)) {
      throw new AppError(400, 'Nothing to update');
    }
    if (data.quantity != null && !(Number(data.quantity) > 0)) {
      throw new AppError(400, 'Quantity must be greater than 0');
    }
    // The stock has already left, so the date cannot be ahead of now
    // (a few minutes of slack for a device clock that runs fast).
    if (data.transferDate && data.transferDate.getTime() > Date.now() + 5 * 60 * 1000) {
      throw new AppError(400, 'Transfer date cannot be in the future');
    }

    return prisma.$transaction(async (tx) => {
      const transfer = await tx.transfer.findUnique({
        where: { id },
        include: { product: true, from_branch: true, to_branch: true },
      });
      if (!transfer) throw new AppError(404, 'Transfer not found');
      if (transfer.status !== 'PENDING' && transfer.status !== 'DISPATCHED') {
        throw new AppError(
          400,
          'Only in-transit transfers can be edited. Cancel and recreate after receive if needed.',
        );
      }

      // Sender or destination may correct a transfer while in transit.
      // Company-wide roles (admin / warehouse / purchase) may edit any transfer.
      if (!opts?.isAdmin) {
        const onRoute =
          opts?.actorBranchId &&
          (transfer.from_branch_id === opts.actorBranchId ||
            transfer.to_branch_id === opts.actorBranchId);
        if (!onRoute) {
          throw new AppError(
            403,
            'Only the sending or receiving branch (or admin) can edit this transfer',
          );
        }
      }

      const before = {
        productId: transfer.product_id,
        fromBranchId: transfer.from_branch_id,
        toBranchId: transfer.to_branch_id,
        qty: asNumber(transfer.quantity),
      };
      const after = {
        productId: data.productId ?? before.productId,
        fromBranchId: data.fromBranchId ?? before.fromBranchId,
        toBranchId: data.toBranchId ?? before.toBranchId,
        qty: data.quantity != null ? asNumber(data.quantity) : before.qty,
      };
      const productChanged = after.productId !== before.productId;
      const routeChanged =
        after.fromBranchId !== before.fromBranchId || after.toBranchId !== before.toBranchId;

      const updateData: Prisma.TransferUncheckedUpdateInput = {};
      if (data.notes !== undefined) updateData.notes = data.notes;
      if (data.reason !== undefined) updateData.reason = data.reason;
      if (data.carrierName !== undefined) updateData.carrier_name = data.carrierName;
      if (data.vehicleNo !== undefined) updateData.vehicle_no = data.vehicleNo;
      if (data.receiverName !== undefined) updateData.receiver_name = data.receiverName;
      if (data.transferDate !== undefined) updateData.transfer_date = data.transferDate;
      if (data.estimatedArrival !== undefined) updateData.estimated_arrival = data.estimatedArrival;

      const changes: string[] = [];
      if (after.qty !== before.qty) changes.push(`qty ${before.qty} → ${after.qty}`);

      if (productChanged || routeChanged) {
        if (!opts?.isAdmin) {
          throw new AppError(403, 'Only admin or warehouse can change the product or branches of a transfer');
        }
        if (after.fromBranchId === after.toBranchId) {
          throw new AppError(400, 'Cannot transfer to the same location');
        }
        if (productChanged) {
          const product = await tx.product.findUnique({
            where: { id: after.productId },
            select: { name: true },
          });
          if (!product) throw new AppError(404, 'Product not found');
          changes.push(`product ${transfer.product.name} → ${product.name}`);
        }
        if (routeChanged) {
          const names = new Map(
            (
              await tx.branch.findMany({
                where: { id: { in: [after.fromBranchId, after.toBranchId] } },
                select: { id: true, name: true },
              })
            ).map((b) => [b.id, b.name]),
          );
          if (!names.has(after.fromBranchId) || !names.has(after.toBranchId)) {
            throw new AppError(404, 'Branch not found');
          }
          if (after.fromBranchId !== before.fromBranchId) {
            changes.push(`from ${transfer.from_branch.name} → ${names.get(after.fromBranchId)}`);
          }
          if (after.toBranchId !== before.toBranchId) {
            changes.push(`to ${transfer.to_branch.name} → ${names.get(after.toBranchId)}`);
          }
        }
      }

      if (changes.length) {
        updateData.quantity = after.qty;
        updateData.product_id = after.productId;
        updateData.from_branch_id = after.fromBranchId;
        updateData.to_branch_id = after.toBranchId;

        const meta = {
          referenceId: transfer.id,
          notes: `Transfer corrected: ${changes.join(', ')} - ${transfer.reference_no || transfer.id}`,
          userId,
        };
        const credited = await this.destinationCredited(tx, transfer.id, before.toBranchId);
        await this.replaceStockEffect(
          tx,
          { productId: before.productId, branchId: before.fromBranchId, qty: -before.qty },
          { productId: after.productId, branchId: after.fromBranchId, qty: -after.qty },
          meta,
        );
        if (credited) {
          await this.replaceStockEffect(
            tx,
            { productId: before.productId, branchId: before.toBranchId, qty: before.qty },
            { productId: after.productId, branchId: after.toBranchId, qty: after.qty },
            // 'transfer' marks the new destination as credited, so Receive won't add it twice.
            { ...meta, movedReferenceType: 'transfer' },
          );
        }
      }

      return tx.transfer.update({
        where: { id },
        data: updateData,
        include: {
          product: true,
          from_branch: true,
          to_branch: true,
          user: { select: { email: true } },
        },
      });
    });
  }

  async updateTransferStatus(
    id: string,
    status: TransferStatus,
    userId?: string,
    opts?: { actorBranchId?: string; isAdmin?: boolean },
  ) {
    const ALLOWED: Record<string, TransferStatus[]> = {
      PENDING: ['DISPATCHED', 'RECEIVED', 'CANCELLED'],
      DISPATCHED: ['RECEIVED', 'CANCELLED'],
      RECEIVED: [],
      CANCELLED: [],
    };

    return prisma.$transaction(async (tx) => {
      const transfer = await tx.transfer.findUnique({
        where: { id },
        include: { product: true, from_branch: true, to_branch: true },
      });
      if (!transfer) throw new AppError(404, 'Transfer not found');
      if (transfer.status === status) return tx.transfer.findUnique({
        where: { id },
        include: { product: true, from_branch: true, to_branch: true, user: { select: { email: true } } },
      });
      if (!(ALLOWED[transfer.status] || []).includes(status)) {
        throw new AppError(
          400,
          `A ${transfer.status.toLowerCase()} transfer cannot be marked ${status.toLowerCase()}`,
        );
      }

      // Receive: destination branch, or company-wide admin/warehouse acting for them.
      if (status === 'RECEIVED' && !opts?.isAdmin) {
        if (!opts?.actorBranchId || transfer.to_branch_id !== opts.actorBranchId) {
          throw new AppError(
            403,
            'Only the destination branch (or admin / warehouse) can mark this transfer as received',
          );
        }
      }
      // Cancel / Not received: sender, destination, or company-wide admin.
      if (status === 'CANCELLED' && !opts?.isAdmin) {
        const onRoute =
          opts?.actorBranchId &&
          (transfer.from_branch_id === opts.actorBranchId ||
            transfer.to_branch_id === opts.actorBranchId);
        if (!onRoute) {
          throw new AppError(
            403,
            'Only the sending or receiving branch (or admin) can cancel / mark not received',
          );
        }
      }
      if (status === 'DISPATCHED' && opts?.actorBranchId && !opts.isAdmin) {
        throw new AppError(403, 'Transfers are dispatched automatically when created');
      }

      const qty = asNumber(transfer.quantity);
      const ref = transfer.reference_no || transfer.id;
      const credited = await this.destinationCredited(tx, transfer.id, transfer.to_branch_id);

      if (status === 'RECEIVED' && !credited) {
        await this.changeStock(tx, {
          productId: transfer.product_id,
          branchId: transfer.to_branch_id,
          delta: qty,
          movementType: 'TRANSFER_IN',
          referenceId: transfer.id,
          referenceType: 'transfer',
          notes: `Received from ${transfer.from_branch?.name || transfer.from_branch_id} - ${ref}`,
          userId,
        });
      }

      if (status === 'CANCELLED') {
        // Return the goods to the source branch...
        await this.changeStock(tx, {
          productId: transfer.product_id,
          branchId: transfer.from_branch_id,
          delta: qty,
          movementType: 'TRANSFER_IN',
          referenceId: transfer.id,
          referenceType: 'transfer_cancel',
          notes: `Transfer cancelled - returned to source - ${ref}`,
          userId,
        });
        // ...and undo the destination credit on older transfers.
        if (credited) {
          await this.changeStock(tx, {
            productId: transfer.product_id,
            branchId: transfer.to_branch_id,
            delta: -qty,
            movementType: 'TRANSFER_OUT',
            referenceId: transfer.id,
            referenceType: 'transfer_cancel',
            notes: `Transfer cancelled - reversed at destination - ${ref}`,
            userId,
          });
        }
      }

      const updateData: Prisma.TransferUpdateInput = { status };
      if (status === 'RECEIVED') {
        updateData.received_at = new Date();
        if (userId) (updateData as any).received_by = userId;
      }

      return tx.transfer.update({
        where: { id },
        data: updateData,
        include: {
          product: true,
          from_branch: true,
          to_branch: true,
          user: { select: { email: true } },
        },
      });
    });
  }

  async listTransfers(params: {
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
    /** List only rows waiting at branchId; chip counts ignore this overlay. */
    incomingOnly?: boolean;
    sortBy?: string;
    sortOrder?: 'asc' | 'desc';
  }) {
    const page = Math.max(params.page || 1, 1);
    // Allow larger pages for filtered exports (cap keeps abuse in check).
    const limit = Math.min(Math.max(params.limit || 20, 1), 5000);
    const skip = (page - 1) * limit;
    const incomingOnly = Boolean(params.incomingOnly && params.branchId);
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
          return [{ transfer_date: dir }];
      }
    })();

    // Base filters for status chip counts (ignore status + incoming-only overlay).
    const where: Prisma.TransferWhereInput = {};
    if (params.fromBranchId) where.from_branch_id = params.fromBranchId;
    // incomingOnly overlays destination on the list only — keep chip counts on branch scope.
    if (!incomingOnly && params.toBranchId) where.to_branch_id = params.toBranchId;
    if (params.productId) where.product_id = params.productId;
    const and: Prisma.TransferWhereInput[] = [];
    if (params.branchId) {
      and.push({ OR: [{ from_branch_id: params.branchId }, { to_branch_id: params.branchId }] });
    }
    const search = params.search?.trim();
    if (search) {
      and.push({
        OR: [
          { reference_no: { contains: search, mode: 'insensitive' } },
          { carrier_name: { contains: search, mode: 'insensitive' } },
          { vehicle_no: { contains: search, mode: 'insensitive' } },
          { product: { name: { contains: search, mode: 'insensitive' } } },
          { product: { sku: { contains: search, mode: 'insensitive' } } },
          { from_branch: { name: { contains: search, mode: 'insensitive' } } },
          { to_branch: { name: { contains: search, mode: 'insensitive' } } },
        ],
      });
    }
    if (and.length) where.AND = and;
    if (params.startDate || params.endDate) {
      where.transfer_date = {};
      if (params.startDate) where.transfer_date.gte = params.startDate;
      if (params.endDate) where.transfer_date.lte = params.endDate;
    }

    // Status counts ignore status + incomingOnly so chips stay stable while browsing.
    let listWhere: Prisma.TransferWhereInput = params.status
      ? { ...where, status: params.status as any }
      : { ...where };
    if (incomingOnly && params.branchId) {
      listWhere = {
        ...where,
        to_branch_id: params.branchId,
        status: 'DISPATCHED',
      };
    }

    const incomingBranchId = params.branchId || undefined;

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
      incomingBranchId
        ? prisma.transfer.count({
            where: {
              to_branch_id: incomingBranchId,
              status: 'DISPATCHED',
            },
          })
        : Promise.resolve(0),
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
        /** DISPATCHED transfers arriving at the scoped branch — waiting to Receive. */
        incomingToReceive: incomingToReceive || 0,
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
