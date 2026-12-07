import { Request } from 'express';

/**
 * Resolves which branch a request should be scoped to.
 * - SUPER_ADMIN / ADMIN: can pass ?branchId= (or body.branchId) to view a single
 *   branch; omit it to see all branches (returns undefined).
 * - Everyone else: always forced to their own JWT branch_id, regardless of
 *   any branchId they try to pass, so a branch user can never read another
 *   branch's data.
 */
function pickBranchId(...candidates: unknown[]): string | undefined {
  for (const raw of candidates) {
    if (typeof raw !== 'string') continue;
    const value = raw.trim();
    if (value && value !== 'Not Found' && value !== 'all') return value;
  }
  return undefined;
}

export const resolveBranchId = (req: Request): string | undefined => {
  const jwtBranchId = req.user?.branch_id as string | undefined;
  const userRole = req.user?.role;

  if (userRole === 'SUPER_ADMIN' || userRole === 'ADMIN') {
    // Accept both camelCase and snake_case from the POS client / interceptor.
    return pickBranchId(
      req.query.branchId,
      req.query.branch_id,
      req.body?.branchId,
      req.body?.branch_id,
    );
  }

  return pickBranchId(jwtBranchId);
};

export const isAdminRole = (role?: string) => role === 'SUPER_ADMIN' || role === 'ADMIN';
