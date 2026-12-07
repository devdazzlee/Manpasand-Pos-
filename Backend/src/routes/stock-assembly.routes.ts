import { Router } from 'express';
import { validate } from '../middleware/validation.middleware';
import { authenticate, authorize } from '../middleware/auth.middleware';
import {
  createAssembly,
  listAssemblies,
  getAssembly,
} from '../controllers/stock-assembly.controller';
import {
  createAssemblySchema,
  listAssembliesSchema,
  getAssemblySchema,
} from '../validations/stock-assembly.validation';

const router = Router();

router.use(
  authenticate,
  authorize([
    'SUPER_ADMIN',
    'ADMIN',
    'BRANCH_MANAGER',
    'SUPERVISOR',
    'CASHIER',
    'WAREHOUSE_MANAGER',
    'PURCHASE_MANAGER',
    'INVENTORY_VIEWER',
  ]),
);

// All authenticated roles on this router may assemble — no further permission gate.
router.post('/', validate(createAssemblySchema), createAssembly);
router.get('/', validate(listAssembliesSchema), listAssemblies);
router.get('/:id', validate(getAssemblySchema), getAssembly);

export default router;
