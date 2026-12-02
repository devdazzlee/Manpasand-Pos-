import { Request, Router } from "express";
import { requirePermission } from "../middleware/permission.middleware";
import { authenticate, authorize } from "../middleware/auth.middleware";
import { validate } from "../middleware/validation.middleware";
import { branchOwnershipParam } from '../middleware/branch-ownership.middleware';
import { prisma } from '../prisma/client';
import {
    getSalesController,
    getSalesForReturnsController,
    getReturnTransactionsController,
    getSaleByIdController,
    createSaleController,
    refundSaleController,
    productReturnController,
    getTodaySalesController,
    getRecentSaleItemProductNameAndPrice,
    getHoldSalesController,
    createHoldSaleController,
    retrieveHoldSaleController,
    deleteHoldSaleController,
    cancelSaleController,
    updateSaleController,
    deleteSaleController,
} from "../controllers/sale.controller";
import { createSaleSchema, refundSaleSchema, productReturnSchema } from "../validations/sale.validation";
import { PromotionService } from "../services/promotion.service";
import { loyaltySettings } from "../services/loyalty.service";
import { resolveBranchId } from "../utils/resolveBranchId";

const router = Router();
const holdSaleRoles = [
    "SUPER_ADMIN",
    "ADMIN",
    "BRANCH_MANAGER",
    "CASHIER",
    "WAREHOUSE_MANAGER",
    "PURCHASE_MANAGER",
];
const saleManagementRoles = ["SUPER_ADMIN", "ADMIN", "BRANCH_MANAGER", "CASHIER"];
const metadataRoles = ["SUPER_ADMIN", "ADMIN", "BRANCH_MANAGER", "WAREHOUSE_MANAGER", "PURCHASE_MANAGER"];
const adminRoles = ["SUPER_ADMIN", "ADMIN"];

/** Credit (pay-later) at checkout needs permission or a manager's approval. Bill discounts do not. */
const promotionService = new PromotionService();
const saleCheckoutPermissions = async (req: Request) => {
    const body = req.body || {};
    const keys: string[] = [];
    const items: { productId: string; price: number; quantity: number }[] = Array.isArray(body.items) ? body.items : [];
    const subtotal = items.reduce((s, it) => s + Number(it.price) * Number(it.quantity), 0);
    const clientDiscount = Math.max(0, Number(body.discountAmount) || 0);
    const branchId = resolveBranchId(req) || (req.user?.branch_id as string | undefined);
    let total = subtotal - clientDiscount;
    if (body.applyPromotions !== false && items.length) {
        const promo = await promotionService
            .evaluate({ lines: items.map((i) => ({ productId: i.productId, price: Number(i.price), quantity: Number(i.quantity) })), branchId, code: body.promotionCode })
            .catch(() => ({ discount: 0 }));
        total -= promo.discount;
    }
    if (Number(body.loyaltyPoints) > 0) total -= Number(body.loyaltyPoints) * (await loyaltySettings()).pointValue;
    if (Array.isArray(body.giftCards)) total -= body.giftCards.reduce((s: number, g: { amount: number }) => s + Number(g.amount || 0), 0);
    const paid = Array.isArray(body.payments) && body.payments.length ? body.payments.reduce((s: number, p: { amount: number }) => s + Number(p.amount || 0), 0) : null;
    if (body.paymentMethod === "CREDIT" || (paid !== null && paid < total - 0.005)) keys.push("sales.credit");
    return keys;
};

// A branch user may only open / refund / void / edit sales of their own branch.
router.param(
  "saleId",
  branchOwnershipParam((id) =>
    prisma.sale.findUnique({ where: { id }, select: { branch_id: true } }).then((s) => s && [s.branch_id]),
  ),
);
router.use(authenticate);
router.use("/hold", authorize(holdSaleRoles));

// Hold-sale operations should be available to any authenticated staff role.
router.get("/hold", getHoldSalesController);
router.post("/hold", createHoldSaleController);
router.post("/hold/:holdSaleId/retrieve", retrieveHoldSaleController);
router.delete("/hold/:holdSaleId", deleteHoldSaleController);

router.use(authorize(saleManagementRoles));

router.get("/recent", authorize(metadataRoles), getRecentSaleItemProductNameAndPrice);
router.get("/today", getTodaySalesController);
router.get("/for-returns", getSalesForReturnsController);
router.get("/return-transactions", getReturnTransactionsController);
router.get("/", getSalesController);
router.get("/:saleId", getSaleByIdController);
router.post("/", validate(createSaleSchema), requirePermission(saleCheckoutPermissions), createSaleController);
router.post("/product-return", validate(productReturnSchema), requirePermission("sales.refund"), productReturnController);
router.patch("/:saleId/refund", validate(refundSaleSchema), requirePermission("sales.refund"), refundSaleController);
router.patch("/:saleId/cancel", requirePermission("sales.void"), cancelSaleController);
router.patch("/:saleId", requirePermission("sales.edit"), updateSaleController);
// Deleting a bill needs "Delete bills" permission, or approval from someone who has it
// (owner / admin login typed into the manager-approval popup). Logged in the audit trail.
router.delete("/:saleId", requirePermission("sales.delete"), deleteSaleController);

export default router;
