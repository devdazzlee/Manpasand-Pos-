import { Prisma } from '@prisma/client';
import { prisma } from '../prisma/client';
import { AppError } from '../utils/apiError';
import { EmailService } from '../utils/email.service';
import { alfalahService } from './alfalah.service';

interface GuestOrderData {
  items: Array<{
    id?: string;
    productId?: string;
    name: string;
    price: number;
    quantity: number;
    gramsPerUnit?: number;
    unitName?: string;
    image?: string;
  }>;
  customer: {
    firstName: string;
    lastName: string;
    email: string;
    phone: string;
  };
  shipping: {
    address: string;
    city: string;
    postalCode?: string;
  };
  paymentMethod: 'cash' | 'card' | 'bank_transfer';
  subtotal: number;
  shippingCost: number;
  total: number;
  orderNotes?: string;
}

class GuestOrderService {
  private formatGuestOrder(order: any) {
    const fullName = order.customer_name || '';
    const [firstName, ...lastNameParts] = fullName.trim().split(' ').filter(Boolean);

    return {
      ...order,
      customer: {
        firstName: firstName || '',
        lastName: lastNameParts.join(' ') || '',
        email: order.customer_email || '',
        phone: order.customer_phone || '',
      },
      shipping: {
        address: order.delivery_address || '',
        city: order.delivery_city || '',
        postalCode: order.delivery_postal_code || '',
      },
      orderNotes: order.order_notes || '',
    };
  }

  private resolveItemProductId(item: GuestOrderData['items'][number]): string | undefined {
    const raw = (item.productId || item.id)?.trim();
    if (!raw) return undefined;
    const uuidMatch = raw.match(
      /^([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})/i,
    );
    return uuidMatch ? uuidMatch[1] : raw;
  }

  private async applyStockUpdatesBestEffort(
    items: GuestOrderData['items'],
    products: Array<{ id: string; name: string }>,
  ): Promise<void> {
    const productIds = items
      .map((item) => this.resolveItemProductId(item))
      .filter((id): id is string => Boolean(id));

    // Website fulfillment is warehouse-only — do not decrement retail branches.
    const warehouse = await prisma.branch.findFirst({
      where: { branch_type: 'WAREHOUSE', is_active: true },
      orderBy: { created_at: 'asc' },
      select: { id: true },
    });
    if (!warehouse) {
      console.warn('No warehouse branch — website order stock updates skipped.');
      return;
    }
    const fulfillBranchId = warehouse.id;

    const stockRecords = await prisma.stock.findMany({
      where: { product_id: { in: productIds }, branch_id: fulfillBranchId },
    });

    for (const item of items) {
      const productId = this.resolveItemProductId(item);
      if (!productId) continue;

      const product = products.find((p) => p.id === productId);
      if (!product) continue;

      const stock = stockRecords.find((s) => s.product_id === productId);
      const qty = new Prisma.Decimal(item.quantity);
      const previous = stock?.current_quantity ?? new Prisma.Decimal(0);
      const next = previous.minus(qty);
      try {
        await prisma.$transaction([
          prisma.stock.upsert({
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
            update: { current_quantity: { decrement: qty } },
          }),
          prisma.stockMovement.create({
            data: {
              product: { connect: { id: product.id } },
              branch: { connect: { id: fulfillBranchId } },
              movement_type: 'SALE',
              quantity_change: qty.negated(),
              previous_qty: previous,
              new_qty: next,
            },
          }),
        ]);
      } catch (err) {
        console.warn(
          `Stock update skipped for ${product.name} (${product.id}):`,
          err instanceof Error ? err.message : err,
        );
      }
    }
  }

  async createGuestOrder(data: GuestOrderData) {
    await alfalahService.expireUnpaidCardOrders();
    const productIds = data.items
      .map((item) => this.resolveItemProductId(item))
      .filter((id): id is string => Boolean(id));

    if (productIds.length !== data.items.length) {
      throw new AppError(400, 'Product ID is missing in one or more items');
    }

    const uniqueProductIds = [...new Set(productIds)];

    const products = await prisma.product.findMany({
      where: {
        id: { in: uniqueProductIds },
        is_active: true,
      },
    });

    if (products.length !== uniqueProductIds.length) {
      throw new AppError(400, 'One or more products not found or inactive');
    }

    const orderItems: Prisma.OrderItemCreateWithoutOrderInput[] = [];

    for (const item of data.items) {
      const productId = this.resolveItemProductId(item);
      if (!productId) {
        throw new AppError(400, `Product ID is missing for item: ${item.name}`);
      }
      const product = products.find((p) => p.id === productId);
      if (!product) {
        throw new AppError(400, `Product not found for item: ${item.name}`);
      }

      const qty = new Prisma.Decimal(item.quantity);
      const unitPrice = new Prisma.Decimal(item.price);
      const lineTotal = unitPrice.times(qty);

      orderItems.push({
        product: { connect: { id: product.id } },
        display_name: item.name,
        grams_per_unit:
          item.gramsPerUnit != null && item.gramsPerUnit > 0
            ? new Prisma.Decimal(item.gramsPerUnit)
            : undefined,
        unit_name: item.unitName?.trim() || undefined,
        quantity: qty,
        price: unitPrice,
        total_price: lineTotal,
      });
    }

    if (orderItems.length === 0) {
      throw new AppError(400, 'No valid order items found');
    }

    const orderNumber = `MP${Date.now()}${Math.floor(Math.random() * 900 + 100)}`;
    const totalAmount = new Prisma.Decimal(data.total);
    const customer = await this.findOrCreateWebsiteCustomer(data);

    const order = await prisma.order.create({
      data: {
        order_number: orderNumber,
        customer: { connect: { id: customer.id } },
        customer_name: `${data.customer.firstName} ${data.customer.lastName}`.trim(),
        customer_email: data.customer.email,
        customer_phone: data.customer.phone,
        delivery_address: data.shipping.address,
        delivery_city: data.shipping.city,
        delivery_postal_code: data.shipping.postalCode ?? null,
        order_notes: data.orderNotes,
        total_amount: totalAmount,
        status: 'PENDING',
        payment_method: data.paymentMethod.toUpperCase() as Prisma.OrderCreateInput['payment_method'],
        payment_status: 'PENDING',
        items: { create: orderItems },
      },
      include: {
        items: { include: { product: { include: { unit: true } } } },
      },
    });

    if (!order.items?.length) {
      throw new AppError(500, 'Order created without item details');
    }

    const isCard = data.paymentMethod === 'card';

    // Card orders wait for Bank Alfalah before stock and confirmation email.
    if (!isCard) {
      void this.applyStockUpdatesBestEffort(data.items, products);

      const emailData = {
        orderNumber,
        customerName: `${data.customer.firstName} ${data.customer.lastName}`,
        customerEmail: data.customer.email,
        customerPhone: data.customer.phone,
        shippingAddress: data.shipping,
        items: data.items.map((item) => ({
          name: item.name,
          quantity: item.quantity,
          price: item.price,
          total: item.price * item.quantity,
        })),
        subtotal: data.subtotal,
        shipping: data.shippingCost,
        total: data.total,
        paymentMethod: data.paymentMethod,
        orderNotes: data.orderNotes,
      };

      EmailService.sendOrderConfirmationEmails(emailData).catch((err) => {
        console.error('Failed to send order confirmation emails:', err);
      });
    }

    return this.formatGuestOrder(order);
  }

  private async findOrCreateWebsiteCustomer(data: GuestOrderData) {
    const name = `${data.customer.firstName} ${data.customer.lastName}`.trim() || 'Website customer';
    const phone = data.customer.phone.trim();
    const email = data.customer.email.trim();
    const address = [data.shipping.address, data.shipping.city, data.shipping.postalCode]
      .filter(Boolean)
      .join(', ');
    const digits = phone.replace(/\D/g, '');
    const phoneTail = digits.length >= 10 ? digits.slice(-10) : digits;

    const existing = await prisma.customer.findFirst({
      where: {
        OR: [
          { email },
          { phone_number: phone },
          ...(phoneTail.length >= 7 ? [{ phone_number: { contains: phoneTail } }] : []),
        ],
      },
      orderBy: { created_at: 'desc' },
    });

    if (existing) return existing;

    return prisma.customer.create({
      data: {
        name,
        phone_number: phone,
        email,
        address,
        billing_address: address,
        is_active: true,
      },
    });
  }

  async getGuestOrders(status?: string, page: number = 1, pageSize: number = 10) {
    await alfalahService.expireUnpaidCardOrders();

    const where: any = {
      customer_name: { not: null },
    };

    if (status) {
      where.status = status;
    }

    const [orders, total] = await Promise.all([
      prisma.order.findMany({
        where,
        orderBy: { created_at: 'desc' },
        skip: (page - 1) * pageSize,
        take: pageSize,
        include: {
          branch: { select: { id: true, name: true, code: true, address: true } },
          items: {
            include: {
              product: { include: { unit: true } },
            },
          },
        },
      }),
      prisma.order.count({ where }),
    ]);

    return {
      data: orders.map((order) => this.formatGuestOrder(order)),
      total,
      page,
      pageSize,
      totalPages: Math.ceil(total / pageSize),
    };
  }

  async getGuestOrderById(orderId: string) {
    const order = await prisma.order.findFirst({
      where: {
        id: orderId,
        customer_name: { not: null },
      },
      include: {
        branch: { select: { id: true, name: true, code: true, address: true } },
        items: {
          include: {
            product: { include: { unit: true } },
          },
        },
      },
    });

    if (!order) {
      throw new AppError(404, 'Guest order not found');
    }

    return this.formatGuestOrder(order);
  }

  private normalizePhone(value?: string | null): string {
    return (value || '').replace(/\D/g, '');
  }

  private phonesMatch(stored?: string | null, incomingDigits?: string): boolean {
    if (!incomingDigits || incomingDigits.length < 7) return false;
    const saved = this.normalizePhone(stored);
    if (!saved) return false;
    if (saved === incomingDigits) return true;
    // Compare last 10 digits so +92 / 0 prefixes still match.
    const a = saved.slice(-10);
    const b = incomingDigits.slice(-10);
    return a.length >= 7 && a === b;
  }

  /** Public customer lookup by order number (email/phone optional). */
  async trackGuestOrder(data: {
    orderNumber: string;
    email?: string;
    phone?: string;
  }) {
    const orderNumber = data.orderNumber.trim();
    const email = data.email?.trim().toLowerCase() || '';
    const phoneDigits = this.normalizePhone(data.phone);

    const order = await prisma.order.findFirst({
      where: {
        order_number: { equals: orderNumber, mode: 'insensitive' },
      },
      include: {
        customer: true,
        items: {
          include: {
            product: { include: { unit: true } },
          },
        },
      },
    });

    if (!order) {
      throw new AppError(404, 'No order found with that order number');
    }

    // If the customer also sent email/phone, verify it matches — otherwise
    // order number alone is enough.
    if (email || phoneDigits.length >= 7) {
      const emailMatch =
        Boolean(email) &&
        (order.customer_email?.toLowerCase() === email ||
          order.customer?.email?.toLowerCase() === email);

      const phoneMatch =
        this.phonesMatch(order.customer_phone, phoneDigits) ||
        this.phonesMatch(order.customer?.phone_number, phoneDigits) ||
        this.phonesMatch(order.customer?.mobile_number, phoneDigits);

      if (!emailMatch && !phoneMatch) {
        throw new AppError(404, 'No order found with that order number');
      }
    }

    const formatted = this.formatGuestOrder(order);
    const items = (order.items || []).map((item) => ({
      id: item.id,
      name: item.display_name || item.product?.name || 'Item',
      quantity: Number(item.quantity),
      price: Number(item.price),
      total_price: Number(item.total_price),
      unit_name: item.unit_name || item.product?.unit?.name || null,
      grams_per_unit: item.grams_per_unit != null ? Number(item.grams_per_unit) : null,
    }));

    return {
      id: order.id,
      order_number: order.order_number,
      status: order.status,
      payment_method: order.payment_method,
      // Completed orders are paid (COD collected on delivery, etc.)
      payment_status:
        order.status === 'COMPLETED' && order.payment_status === 'PENDING'
          ? 'PAID'
          : order.payment_status,
      total_amount: Number(order.total_amount),
      created_at: order.created_at,
      updated_at: order.updated_at,
      customer: formatted.customer,
      shipping: formatted.shipping,
      items,
    };
  }
}

export { GuestOrderService };

