export type UserRole =
  | "SUPER_ADMIN"
  | "ADMIN"
  | "BRANCH_MANAGER"
  | "WAREHOUSE_MANAGER"
  | "PURCHASE_MANAGER"
  | "SUPERVISOR"
  | "CASHIER"
  | "INVENTORY_VIEWER";

const KNOWN_ROLES: UserRole[] = [
  "SUPER_ADMIN",
  "ADMIN",
  "BRANCH_MANAGER",
  "WAREHOUSE_MANAGER",
  "PURCHASE_MANAGER",
  "SUPERVISOR",
  "CASHIER",
  "INVENTORY_VIEWER",
];

/** View-only account: products and stock, no changes. */
export const isReadOnlyRole = (role?: string | null) => role === "INVENTORY_VIEWER";

/**
 * Most inventory screens are view-only for: the inventory viewer, and branch
 * accounts (manager / supervisor / cashier), whose stock is changed centrally.
 * Product assembly is not view-only — every role can assemble on that tab.
 */
export const isInventoryReadOnly = (role?: string | null) =>
  role === "INVENTORY_VIEWER" || role === "BRANCH_MANAGER" || role === "SUPERVISOR" || role === "CASHIER";

/**
 * Purchase price / cost / stock value are owner-level figures. Branch accounts
 * never see them (the server strips them from responses too).
 */
export const isCostHidden = (role?: string | null) =>
  role === "BRANCH_MANAGER" || role === "SUPERVISOR" || role === "CASHIER";

/** Branch counter accounts — daily ops only, not monthly finance / P&L. */
export const isBranchFrontRole = (role?: string | null) =>
  role === "BRANCH_MANAGER" || role === "SUPERVISOR" || role === "CASHIER";

/**
 * Company-wide inventory operators — can act on transfers for any branch
 * (receive / edit / cancel) without switching into sender or destination.
 */
export const isCompanyInventoryOpsRole = (role?: string | null) =>
  role === "ADMIN" ||
  role === "SUPER_ADMIN" ||
  role === "WAREHOUSE_MANAGER" ||
  role === "PURCHASE_MANAGER";

export const getCompanyInventoryOps = () =>
  typeof window !== "undefined" && isCompanyInventoryOpsRole(localStorage.getItem("role"));

export const getHideCost = () =>
  typeof window !== "undefined" && isCostHidden(localStorage.getItem("role"));

/** Read the signed-in role's inventory access (safe during SSR). */
export const getInventoryReadOnly = () =>
  typeof window !== "undefined" && isInventoryReadOnly(localStorage.getItem("role"));

export const normalizeUserRole = (role?: string | null): UserRole | null => {
  if (!role) {
    return null;
  }

  return KNOWN_ROLES.includes(role as UserRole) ? (role as UserRole) : null;
};

export const getDefaultDashboardTab = (role?: string | null): string => {
  const normalizedRole = normalizeUserRole(role);

  if (
    normalizedRole === "WAREHOUSE_MANAGER" ||
    normalizedRole === "PURCHASE_MANAGER"
  ) {
    return "inventory-dashboard";
  }

  if (normalizedRole === "INVENTORY_VIEWER") {
    return "inventory";
  }

  if (normalizedRole === "CASHIER") {
    return "new-sale";
  }

  return "dashboard";
};
