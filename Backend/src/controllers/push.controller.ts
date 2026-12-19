import { Request, Response } from 'express';
import asyncHandler from '../middleware/asyncHandler';
import { ApiResponse } from '../utils/apiResponse';
import { AppError } from '../utils/apiError';
import { pushService } from '../services/push.service';

export const getVapidPublicKey = asyncHandler(async (_req: Request, res: Response) => {
  const key = pushService.getPublicKey();
  if (!key) {
    throw new AppError(503, 'Push notifications are not configured on this server');
  }
  new ApiResponse({ publicKey: key }, 'VAPID public key').send(res);
});

export const subscribePush = asyncHandler(async (req: Request, res: Response) => {
  const userId = req.user!.id;
  const { endpoint, keys } = req.body || {};
  if (!endpoint || !keys?.p256dh || !keys?.auth) {
    throw new AppError(400, 'Invalid push subscription payload');
  }
  const saved = await pushService.saveSubscription(
    userId,
    { endpoint, keys },
    req.get('user-agent') || undefined,
  );
  new ApiResponse({ id: saved.id }, 'Push subscription saved', 201).send(res);
});

export const unsubscribePush = asyncHandler(async (req: Request, res: Response) => {
  const endpoint = String(req.body?.endpoint || '');
  if (!endpoint) throw new AppError(400, 'endpoint is required');
  await pushService.removeSubscription(req.user!.id, endpoint);
  new ApiResponse(null, 'Push subscription removed').send(res);
});

export const testPush = asyncHandler(async (req: Request, res: Response) => {
  const result = await pushService.sendToUserIds([req.user!.id], {
    title: 'MANPASAND POS alerts on',
    body: 'You will get stock transfer notifications on this device.',
    url: '/?tab=transfers',
    tag: 'manpasand-push-test',
    type: 'general',
  });
  if (!result.sent) {
    throw new AppError(400, 'No push subscription saved for this device yet');
  }
  new ApiResponse(result, 'Test notification sent').send(res);
});
