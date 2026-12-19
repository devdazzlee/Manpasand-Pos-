/**
 * Live count of DISPATCHED transfers headed to the active branch.
 * One poll shared by the sidebar badge and runtime toasts.
 */

import apiClient from "@/lib/apiClient";
import { API_BASE } from "@/config/constants";
import { getActiveBranchScope } from "@/lib/branch-scope";
import { getSession } from "@/lib/session";
import { getCompanyInventoryOps } from "@/lib/role-utils";

export const OPEN_TRANSFERS_TO_RECEIVE = "manpasand:open-transfers-to-receive";
export const TRANSFERS_FOCUS_KEY = "transfersFocus";
export const TRANSFERS_FOCUS_TO_RECEIVE = "to-receive";

type Listener = () => void;
const listeners = new Set<Listener>();

let incomingCount = 0;
let previousCount = -1; // -1 = not primed yet (don't toast on first fetch)
let pollTimer: ReturnType<typeof setInterval> | null = null;
let inFlight = false;
let started = false;

function emit() {
  for (const l of listeners) l();
}

export function getIncomingTransferCount() {
  return incomingCount;
}

export function subscribeIncomingTransfers(listener: Listener) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** Resolve the branch that should see "to receive" alerts. */
export function resolveIncomingBranchId(): string {
  const session = getSession();
  return session.branchId || getActiveBranchScope() || "";
}

export function requestOpenTransfersToReceive() {
  try {
    sessionStorage.setItem(TRANSFERS_FOCUS_KEY, TRANSFERS_FOCUS_TO_RECEIVE);
  } catch {
    // ignore
  }
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent(OPEN_TRANSFERS_TO_RECEIVE));
  }
}

export function consumeTransfersFocus(): string | null {
  try {
    const v = sessionStorage.getItem(TRANSFERS_FOCUS_KEY);
    if (v) sessionStorage.removeItem(TRANSFERS_FOCUS_KEY);
    return v;
  } catch {
    return null;
  }
}

type OnIncrease = (next: number, delta: number) => void;
let onIncrease: OnIncrease | null = null;

export function setIncomingTransferIncreaseHandler(handler: OnIncrease | null) {
  onIncrease = handler;
}

export async function refreshIncomingTransfers(opts?: { silent?: boolean }) {
  if (inFlight) return incomingCount;
  const branchId = resolveIncomingBranchId();
  const companyOps = getCompanyInventoryOps();
  // Branch tills need a branch. Admin / warehouse on All branches still get company-wide counts.
  if (!branchId && !companyOps) {
    if (incomingCount !== 0) {
      incomingCount = 0;
      previousCount = 0;
      emit();
    } else if (previousCount < 0) {
      previousCount = 0;
    }
    return 0;
  }

  inFlight = true;
  try {
    const res = await apiClient.get(`${API_BASE}/transfers/bills`, {
      params: { page: 1, limit: 1, branchId: branchId || "" },
    });
    const next = Number(res.data?.meta?.incomingToReceive ?? 0);
    const primed = previousCount >= 0;
    const grew = primed && next > previousCount;
    const delta = primed ? next - previousCount : 0;
    previousCount = next;
    if (incomingCount !== next) {
      incomingCount = next;
      emit();
    }
    if (grew && !opts?.silent && onIncrease) {
      onIncrease(next, delta);
    }
    return next;
  } catch {
    return incomingCount;
  } finally {
    inFlight = false;
  }
}

function onVisibility() {
  if (typeof document !== "undefined" && document.visibilityState === "visible") {
    void refreshIncomingTransfers();
  }
}

export function startIncomingTransferPoll(intervalMs = 25000) {
  if (typeof window === "undefined" || started) return;
  started = true;
  void refreshIncomingTransfers({ silent: true });
  pollTimer = setInterval(() => {
    void refreshIncomingTransfers();
  }, intervalMs);
  window.addEventListener("focus", onVisibility);
  document.addEventListener("visibilitychange", onVisibility);
}

export function stopIncomingTransferPoll() {
  started = false;
  if (pollTimer) {
    clearInterval(pollTimer);
    pollTimer = null;
  }
  if (typeof window !== "undefined") {
    window.removeEventListener("focus", onVisibility);
    document.removeEventListener("visibilitychange", onVisibility);
  }
  previousCount = -1;
  incomingCount = 0;
  emit();
}
