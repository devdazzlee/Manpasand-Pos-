import { Order, PaymentMethod, Prisma } from '@prisma/client';
import { prisma } from '../prisma/client';
import { AppError } from '../utils/apiError';

class OrderService {
  /** Website (guest) orders deplete warehouse stock at create; retail branch_id is who accepted the order. */
  private async resolveStockBranchId(
    tx: Prisma.TransactionClient,
    order: { branch_id: string | null; customer_name: string | null },
  ): Promise<string | null> {
    if (order.customer_name) {
      const warehouse = await tx.branch.findFirst({
        where: { branch_type: 'WAREHOUSE', is_active: true },
        orderBy: { created_at: 'asc' },
        select: { id: true },
      });
      return warehouse?.id ?? order.branch_id;
    }
    return order.branch_id;
  }

  private orderInclude = {
    items: { include: { product: true } },
    branch: { select: { id: true, name: true, code: true, address: true } },
  } as const;

  private async resolveCancellerLabel(meta?: {
    userId?: string;
    role?: string;
    branchId?: string;
    asCustomer?: boolean;
  }): Promise<{ cancelled_by: string; cancelled_by_role: string | null }> {
    if (meta?.asCustomer) {
      return { cancelled_by: 'Customer', cancelled_by_role: 'CUSTOMER' };
    }

    if (meta?.userId) {
      const user = await prisma.user.findUnique({
        where: { id: meta.userId },
        select: {
          name: true,
          email: true,
          role: true,
          branch: { select: { name: true } },
        },
      });
      if (user) {
        const who = (user.name || user.email || 'Staff').trim();
        const role = user.role;
        const isAdmin = role === 'ADMIN' || role === 'SUPER_ADMIN';
        if (isAdmin) {
          return { cancelled_by: `Admin · ${who}`, cancelled_by_role: role };
        }
        const branchName = user.branch?.name;
        return {
          cancelled_by: branchName ? `${branchName} · ${who}` : `${role} · ${who}`,
          cancelled_by_role: role,
        };
      }
    }

    if (meta?.branchId) {
      const branch = await prisma.branch.findUnique({
        where: { id: meta.branchId },
        select: { name: true },
      });
      if (branch?.name) {
        return {
          cancelled_by: branch.name,
          cancelled_by_role: meta.role || null,
        };
      }
    }

    if (meta?.role === 'ADMIN' || meta?.role === 'SUPER_ADMIN') {
      return { cancelled_by: 'Admin', cancelled_by_role: meta.role };
    }

    return {
      cancelled_by: meta?.role || 'Staff',
      cancelled_by_role: meta?.role || null,
    };
  }

  private async cancelOrderTransactional(
    orderId: Order['id'],
    canceller?: {
      userId?: string;
      role?: string;
      branchId?: string;
      asCustomer?: boolean;
    },
  ) {
    const label = await this.resolveCancellerLabel(canceller);

    return prisma.$transaction(async (tx) => {
      const order = await tx.order.findUnique({
        where: { id: orderId },
        include: {
          items: true,
        },
      });

      if (!order) throw new AppError(404, 'Order not found');
      if (order.status === 'CANCELLED') throw new AppError(400, 'Already cancelled');
      if (order.status === 'COMPLETED') throw new AppError(400, 'Cannot cancel completed');

      const stockBranchId = await this.resolveStockBranchId(tx, order);

      for (const item of order.items) {
        if (stockBranchId) {
          await tx.stock.update({
            where: {
              product_id_branch_id: {
                product_id: item.product_id,
                branch_id: stockBranchId,
              },
            },
            data: {
              current_quantity: {
                increment: item.quantity,
              },
            },
          });
        }
      }

      return tx.order.update({
        where: { id: orderId },
        data: {
          status: 'CANCELLED',
          cancelled_by: label.cancelled_by,
          cancelled_by_role: label.cancelled_by_role,
          cancelled_at: new Date(),
        },
        include: this.orderInclude,
      });
    });
  }

  async createOrder(data: {
    items: Array<{ productId: string; quantity: number }>;
    paymentMethod?: PaymentMethod;
    customerId: string;
  }) {
    return prisma.$transaction(async (tx) => {
      const productIds = data.items.map(item => item.productId);

      const products = await tx.product.findMany({
        where: {
          id: { in: productIds },
          is_active: true,
        },
      });

      if (products.length !== data.items.length) {
        throw new AppError(400, 'One or more products not found or inactive');
      }

      // Website orders fulfill from the warehouse only — never raid whichever
      // retail branch happens to have the highest qty.
      const warehouse = await tx.branch.findFirst({
        where: { branch_type: 'WAREHOUSE', is_active: true },
        orderBy: { created_at: 'asc' },
        select: { id: true },
      });
      const fulfillBranchId = warehouse?.id ?? null;

      const stockRecords = fulfillBranchId
        ? await tx.stock.findMany({
            where: { product_id: { in: productIds }, branch_id: fulfillBranchId },
          })
        : [];

      let totalAmount = new Prisma.Decimal(0);
      const orderItems: Prisma.OrderItemCreateWithoutOrderInput[] = [];
      const stockUpdates: Promise<any>[] = [];
      const stockMovements: Promise<any>[] = [];

      for (const item of data.items) {
        const product = products.find(p => p.id === item.productId);
        if (!product) {
          throw new AppError(400, `Product not found: ${item.productId}`);
        }

        const stock = stockRecords.find((s) => s.product_id === item.productId);

        const itemTotal = new Prisma.Decimal(product.sales_rate_inc_dis_and_tax).times(item.quantity);
        totalAmount = totalAmount.plus(itemTotal);

        orderItems.push({
          product: { connect: { id: product.id } },
          quantity: item.quantity,
          price: product.sales_rate_inc_dis_and_tax,
          total_price: itemTotal,
        });

        if (fulfillBranchId) {
          const previous = stock?.current_quantity ?? new Prisma.Decimal(0);
          const next = previous.minus(item.quantity);
          stockUpdates.push(
            tx.stock.upsert({
              where: {
                product_id_branch_id: {
                  product_id: product.id,
                  branch_id: fulfillBranchId,
                },
              },
              create: {
                product_id: product.id,
                branch_id: fulfillBranchId,
                current_quantity: next,
              },
              update: {
                current_quantity: { decrement: item.quantity },
              },
            }),
          );

          stockMovements.push(tx.stockMovement.create({
            data: {
              product: { connect: { id: product.id } },
              branch: { connect: { id: fulfillBranchId } },
              movement_type: 'SALE',
              quantity_change: -item.quantity,
              previous_qty: previous,
              new_qty: next,
            },
          }));
        }
      }

      await Promise.all([...stockUpdates, ...stockMovements]);

      const order = await tx.order.create({
        data: {
          order_number: `ORD-${Date.now()}`,
          customer: { connect: { id: data.customerId } },
          total_amount: totalAmount,
          status: 'PENDING',
          payment_method: data.paymentMethod || 'CASH',
          ...(fulfillBranchId ? { branch: { connect: { id: fulfillBranchId } } } : {}),
          items: { create: orderItems },
        },
        include: {
          items: { include: { product: true } },
        },
      });

      const sale = await tx.sale.create({
        data: {
          sale_number: `SALE-${Date.now()}`,
          customer: { connect: { id: data.customerId } },
          subtotal: totalAmount,
          total_amount: totalAmount,
          payment_method: data.paymentMethod || 'CASH',
          payment_status: 'PAID',
          status: 'COMPLETED',
          sale_items: {
            create: orderItems.map(item => ({
              product: item.product,
              quantity: item.quantity,
              unit_price: item.price,
              line_total: item.total_price,
            })),
          },
        },
      });

      return { order, sale };
    }, {
      maxWait: 10000,
      timeout: 15000,
    });
  }

  async getOrders(status?: Order['status'], page: number = 1, pageSize: number = 10, branchId?: string) {
    const where = {
      status: status ? (status as Order['status']) : undefined,
      ...(branchId ? { branch_id: branchId } : {}),
    };

    const [orders, total] = await Promise.all([
      prisma.order.findMany({
        where,
        orderBy: { created_at: 'desc' },
        skip: (page - 1) * pageSize,
        take: pageSize,
        include: {
          items: {
            include: {
              product: true,
            },
          },
        },
      }),
      prisma.order.count({ where }),
    ]);

    return {
      data: orders,
      total,
      page,
      pageSize,
      totalPages: Math.ceil(total / pageSize),
    };
  }

  async getSpecificOrder(orderId: Order['id']) {
    const order = await prisma.order.findUnique({
      where: { id: orderId },
      include: this.orderInclude,
    });

    if (!order) {
      throw new AppError(404, 'Order not found');
    }

    return order;
  }

  async getCustomerOrders(customerId: Order['customer_id']) {
    const orders = await prisma.order.findMany({
      where: { customer_id: customerId },
    });

    return orders;
  }

  async getCustomerOrderById(customerId: Order['customer_id'], orderId: Order['id']) {
    const order = await prisma.order.findUnique({
      where: { id: orderId },
      include: {
        items: {
          include: {
            product: true,
          },
        },
      },
    });

    if (!order) {
      throw new AppError(404, 'Order not found');
    }

    if (order.customer_id !== customerId) {
      throw new AppError(403, 'Unauthorized to access this order');
    }

    return order;
  }

  /**
   * Update status. When a branch moves a website order into PROCESSING or
   * COMPLETED, that branch is saved as the fulfiller (first claim wins).
   * Admins may assign / reassign fulfillment branch even when status is unchanged.
   */
  async updateOrderStatus(
    orderId: Order['id'],
    status: Order['status'],
    opts?: {
      claimedByBranchId?: string;
      isAdmin?: boolean;
      cancelledByUserId?: string;
      cancelledByRole?: string;
    },
  ) {
    const order = await prisma.order.findUnique({
      where: { id: orderId },
      include: this.orderInclude,
    });

    if (!order) {
      throw new AppError(404, 'Order not found');
    }

    const claimingBranchId = opts?.claimedByBranchId || undefined;
    const statusUnchanged = order.status === status;
    const adminReassign =
      Boolean(opts?.isAdmin) &&
      Boolean(claimingBranchId) &&
      claimingBranchId !== order.branch_id;

    // No-op only when nothing would change (same status and no admin branch change /
    // first-claim assign).
    if (statusUnchanged && !(claimingBranchId && !order.branch_id) && !adminReassign) {
      return order;
    }

    if (order.status === 'CANCELLED' && !adminReassign) {
      throw new AppError(400, 'Cancelled orders are terminal. Use the "Re-open" action to restore this order.');
    }

    if (order.status === 'COMPLETED' && !adminReassign) {
      throw new AppError(400, 'Completed orders are terminal and cannot be modified.');
    }

    // Cancelling via status dropdown must restore warehouse stock + record who cancelled.
    if (status === 'CANCELLED') {
      return this.cancelOrderTransactional(orderId, {
        userId: opts?.cancelledByUserId,
        role: opts?.cancelledByRole,
        branchId: claimingBranchId,
      });
    }

    // Admin-only branch reassignment with status kept the same.
    if (statusUnchanged && adminReassign) {
      if (order.status === 'CANCELLED') {
        throw new AppError(400, 'Cannot assign a branch on a cancelled order. Re-open it first.');
      }
      return prisma.order.update({
        where: { id: orderId },
        data: { branch_id: claimingBranchId },
        include: this.orderInclude,
      });
    }

    const claiming =
      status === 'PROCESSING' || status === 'COMPLETED' ? claimingBranchId : undefined;

    if (
      claiming &&
      order.branch_id &&
      order.branch_id !== claiming &&
      !opts?.isAdmin
    ) {
      const taken = order.branch?.name || 'another branch';
      throw new AppError(409, `This order was already accepted by ${taken}`);
    }

    // Admin accepting company-wide without picking a branch leaves the order
    // unassigned — require an explicit branch so receipt/list stay correct.
    if (
      opts?.isAdmin &&
      (status === 'PROCESSING' || status === 'COMPLETED') &&
      !order.branch_id &&
      !claiming
    ) {
      throw new AppError(
        400,
        'Select a fulfillment branch before accepting this order',
      );
    }

    const assignBranchId =
      claiming && !order.branch_id
        ? claiming
        : opts?.isAdmin && claiming
          ? claiming
          : undefined;

    return prisma.order.update({
      where: { id: orderId },
      data: {
        status,
        ...(assignBranchId ? { branch_id: assignBranchId } : {}),
        // Completed / delivered means payment was collected (COD) or already settled.
        ...(status === 'COMPLETED' && order.payment_status !== 'PAID'
          ? { payment_status: 'PAID' as const }
          : {}),
      },
      include: this.orderInclude,
    });
  }

  async cancelOrderByAdmin(
    orderId: Order['id'],
    canceller?: { userId?: string; role?: string; branchId?: string },
  ) {
    return this.cancelOrderTransactional(orderId, canceller);
  }

  async cancelOrderByCustomer(customerId: Order['customer_id'], orderId: Order['id']) {
    const order = await prisma.order.findUnique({
      where: { id: orderId },
      select: { customer_id: true },
    });

    if (!order) throw new AppError(404, 'Order not found');
    if (order.customer_id !== customerId) throw new AppError(403, 'Unauthorized to cancel this order');

    return this.cancelOrderTransactional(orderId, { asCustomer: true });
  }

  async deleteOrder(orderId: string) {
    return prisma.$transaction(async (tx) => {
      const order = await tx.order.findUnique({
        where: { id: orderId }
      });

      if (!order) throw new AppError(404, 'Order not found');

      await tx.orderItem.deleteMany({
        where: { order_id: orderId }
      });

      await tx.stockMovement.deleteMany({
        where: { reference_id: orderId }
      });

      return tx.order.delete({
        where: { id: orderId }
      });
    });
  }

  async reopenOrder(orderId: string) {
    return prisma.$transaction(async (tx) => {
      const order = await tx.order.findUnique({
        where: { id: orderId },
        include: {
          items: { include: { product: true } },
          branch: { select: { id: true, name: true, code: true, address: true } },
        }
      });

      if (!order) throw new AppError(404, "Order not found");
      if (order.status !== "CANCELLED") throw new AppError(400, "Only cancelled orders can be re-opened");

      const stockBranchId = await this.resolveStockBranchId(tx, order);

      for (const item of order.items) {
        if (stockBranchId) {
          const stock = await tx.stock.findUnique({
            where: { product_id_branch_id: { product_id: item.product_id, branch_id: stockBranchId } }
          });
          if (!stock || stock.current_quantity.lt(item.quantity)) {
            throw new AppError(400, `Insufficient stock to re-open: ${item.product.name}`);
          }
        }
      }

      for (const item of order.items) {
        if (stockBranchId) {
          const stock = await tx.stock.findUnique({
            where: { product_id_branch_id: { product_id: item.product_id, branch_id: stockBranchId } }
          });
          await tx.stock.update({
            where: { product_id_branch_id: { product_id: item.product_id, branch_id: stockBranchId } },
            data: { current_quantity: { decrement: item.quantity } }
          });
          await tx.stockMovement.create({
            data: {
              product_id: item.product_id,
              branch_id: stockBranchId,
              movement_type: "SALE",
              reference_id: order.id,
              reference_type: "order_reopen",
              quantity_change: -item.quantity,
              previous_qty: stock!.current_quantity,
              new_qty: stock!.current_quantity.minus(item.quantity),
              notes: `Order ${order.order_number} re-opened`
            }
          });
        }
      }

      return tx.order.update({
        where: { id: orderId },
        // Keep fulfilled_by branch record; only status returns to queue.
        data: {
          status: "PENDING",
          cancelled_by: null,
          cancelled_by_role: null,
          cancelled_at: null,
        },
        include: this.orderInclude,
      });
    });
  }
}

export { OrderService };
