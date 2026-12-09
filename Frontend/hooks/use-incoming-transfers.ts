"use client";

import { useEffect, useSyncExternalStore } from "react";
import {
  getIncomingTransferCount,
  startIncomingTransferPoll,
  subscribeIncomingTransfers,
  refreshIncomingTransfers,
} from "@/lib/incoming-transfers";
import { useBranchScope } from "@/lib/branch-scope";

function subscribe(cb: () => void) {
  return subscribeIncomingTransfers(cb);
}

function getSnapshot() {
  return getIncomingTransferCount();
}

function getServerSnapshot() {
  return 0;
}

/** Shared incoming-to-receive count + keeps the background poll alive. */
export function useIncomingTransferCount() {
  const { branchId } = useBranchScope();
  const count = useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);

  useEffect(() => {
    startIncomingTransferPoll();
    void refreshIncomingTransfers({ silent: true });
  }, [branchId]);

  return count;
}
