import { Router } from 'express';
import { authenticate } from '../middleware/auth.middleware';
import {
  getVapidPublicKey,
  subscribePush,
  unsubscribePush,
  testPush,
} from '../controllers/push.controller';

const router = Router();

router.get('/vapid-public-key', authenticate, getVapidPublicKey);
router.post('/subscribe', authenticate, subscribePush);
router.delete('/subscribe', authenticate, unsubscribePush);
router.post('/test', authenticate, testPush);

export default router;
