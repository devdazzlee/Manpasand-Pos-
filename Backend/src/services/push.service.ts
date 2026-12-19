// eslint-disable-next-line @typescript-eslint/no-var-requires
const webpush = require('web-push') as typeof import('web-push');
import { Role } from '@prisma/client';
import { prisma } from '../prisma/client';

export type PushPayload = {
  title: string;
  body: string;
  url?: string;
  tag?: string;
  type?: 'transfer' | 'stock-in' | 'general';
};

function configureVapid() {
  const publicKey = process.env.VAPID_PUBLIC_KEY?.trim();
  const privateKey = process.env.VAPID_PRIVATE_KEY?.trim();
  const subject = process.env.VAPID_SUBJECT?.trim() || 'mailto:admin@manpasandstore.com';
  if (!publicKey || !privateKey) return false;
  webpush.setVapidDetails(subject, publicKey, privateKey);
  return true;
}

const ADMIN_ROLES: Role[] = ['SUPER_ADMIN', 'ADMIN', 'WAREHOUSE_MANAGER', 'PURCHASE_MANAGER'];

export class PushService {
  getPublicKey() {
    return process.env.VAPID_PUBLIC_KEY?.trim() || null;
  }

  async saveSubscription(
    userId: string,
    sub: { endpoint: string; keys: { p256dh: string; auth: string } },
    userAgent?: string,
  ) {
    if (!sub?.endpoint || !sub.keys?.p256dh || !sub.keys?.auth) {
      throw new Error('Invalid push subscription');
    }
    return prisma.pushSubscription.upsert({
      where: { endpoint: sub.endpoint },
      create: {
        user_id: userId,
        endpoint: sub.endpoint,
        p256dh: sub.keys.p256dh,
        auth: sub.keys.auth,
        user_agent: userAgent?.slice(0, 500),
      },
      update: {
        user_id: userId,
        p256dh: sub.keys.p256dh,
        auth: sub.keys.auth,
        user_agent: userAgent?.slice(0, 500),
      },
    });
  }

  async removeSubscription(userId: string, endpoint: string) {
    await prisma.pushSubscription.deleteMany({
      where: { user_id: userId, endpoint },
    });
  }

  /** Users at listed branches, plus company admins/warehouse. */
  async resolveRecipientUserIds(opts: {
    branchIds?: string[];
    includeAdmins?: boolean;
    excludeUserId?: string;
  }) {
    const or: Array<Record<string, unknown>> = [];
    if (opts.branchIds?.length) {
      or.push({ branch_id: { in: opts.branchIds } });
    }
    if (opts.includeAdmins !== false) {
      or.push({ role: { in: ADMIN_ROLES } });
    }
    if (!or.length) return [] as string[];

    const users = await prisma.user.findMany({
      where: {
        is_active: true,
        OR: or,
        ...(opts.excludeUserId ? { id: { not: opts.excludeUserId } } : {}),
      },
      select: { id: true },
    });
    return users.map((u) => u.id);
  }

  async sendToUserIds(userIds: string[], payload: PushPayload) {
    if (!userIds.length) return { sent: 0, failed: 0 };
    if (!configureVapid()) {
      console.warn('[push] VAPID keys missing — skip send');
      return { sent: 0, failed: 0 };
    }

    const subs = await prisma.pushSubscription.findMany({
      where: { user_id: { in: userIds } },
    });
    if (!subs.length) return { sent: 0, failed: 0 };

    const body = JSON.stringify({
      title: payload.title,
      body: payload.body,
      url: payload.url || '/?tab=transfers',
      tag: payload.tag || payload.type || 'manpasand',
      type: payload.type || 'general',
    });

    let sent = 0;
    let failed = 0;
    const stale: string[] = [];

    await Promise.all(
      subs.map(async (sub) => {
        try {
          await webpush.sendNotification(
            {
              endpoint: sub.endpoint,
              keys: { p256dh: sub.p256dh, auth: sub.auth },
            },
            body,
            { TTL: 60 * 60 * 12 },
          );
          sent += 1;
        } catch (err: any) {
          failed += 1;
          const code = err?.statusCode || err?.status;
          if (code === 404 || code === 410) stale.push(sub.id);
          else console.warn('[push] send failed', code || err?.message);
        }
      }),
    );

    if (stale.length) {
      await prisma.pushSubscription.deleteMany({ where: { id: { in: stale } } });
    }
    return { sent, failed };
  }

  async notifyInventory(opts: {
    branchIds?: string[];
    includeAdmins?: boolean;
    excludeUserId?: string;
    payload: PushPayload;
  }) {
    try {
      const ids = await this.resolveRecipientUserIds({
        branchIds: opts.branchIds,
        includeAdmins: opts.includeAdmins,
        excludeUserId: opts.excludeUserId,
      });
      const result = await this.sendToUserIds(ids, opts.payload);
      if (!result.sent) {
        console.warn('[push] notifyInventory sent 0', {
          recipients: ids.length,
          title: opts.payload.title,
        });
      }
      return result;
    } catch (err) {
      console.warn('[push] notifyInventory failed', (err as Error).message);
      return { sent: 0, failed: 0 };
    }
  }
}

export const pushService = new PushService();
