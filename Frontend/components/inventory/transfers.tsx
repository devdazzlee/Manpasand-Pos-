"use client";

import React, { useState, useEffect, useCallback, useMemo } from "react";
import { getCompanyInventoryOps, getInventoryReadOnly } from "@/lib/role-utils";
import { getSession } from "@/lib/session";
import { useBranchScope } from "@/lib/branch-scope";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import {
  DetailSheet,
  DetailSheetBody,
  DetailSheetFooter,
  DetailSheetHeader,
} from "@/components/ui/detail-sheet";
import {
  Plus,
  Truck,
  Printer,
  ArrowRight,
  CalendarIcon,
  History,
  CheckCircle2,
  Clock,
  Search,
  List,
  LayoutGrid,
  X,
  Eye,
  Loader2,
  Package,
  RefreshCw,
  ArrowRightLeft,
  Inbox,
  Bell,
  Pencil,
  FileText,
  ArrowUpNarrowWide,
  ArrowDownWideNarrow,
  MoreHorizontal,
} from "lucide-react";
import { Card, CardContent } from "@/components/ui/card";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Calendar as CalendarComponent } from "@/components/ui/calendar";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { format } from "date-fns";
import apiClient from "@/lib/apiClient";
import { API_BASE } from "@/config/constants";
import { toast } from "sonner";
import { usePosData } from "@/hooks/use-pos-data";
import { PageLoader } from "@/components/ui/page-loader";
import { InventoryKpiGrid } from "@/components/inventory/stock-ops/inventory-kpi-grid";
import { formatQty } from "@/components/inventory/stock-ops/export-utils";
import { useLogoDataUri } from "@/hooks/use-logo-data-uri";
import { TransferExportDialog } from "@/components/inventory/transfer-export-dialog";
import { useScrollToTopOnPageChange } from "@/hooks/use-scroll-to-top-on-page-change";
import {
  StockProductPicker,
  type StockLineItem,
} from "@/components/inventory/stock-ops/stock-product-picker";
import {
  StockOperationDialog,
  STOCK_DLG,
  StockSelectSkeleton,
} from "@/components/inventory/stock-ops/stock-operation-dialog";
import { cn } from "@/lib/utils";
import {
  OPEN_TRANSFERS_TO_RECEIVE,
  TRANSFERS_FOCUS_TO_RECEIVE,
  consumeTransfersFocus,
  refreshIncomingTransfers,
} from "@/lib/incoming-transfers";

const PAGE_SIZE = 20;

type DatePreset =
  | "all"
  | "today"
  | "yesterday"
  | "7d"
  | "week"
  | "month"
  | "last_month"
  | "year";

type TransferSortBy =
  | "date"
  | "product"
  | "quantity"
  | "from"
  | "to"
  | "status"
  | "reference";

const DATE_PRESETS: { id: DatePreset; label: string }[] = [
  { id: "all", label: "All time" },
  { id: "today", label: "Today" },
  { id: "yesterday", label: "Yesterday" },
  { id: "7d", label: "Last 7 days" },
  { id: "week", label: "This week" },
  { id: "month", label: "This month" },
  { id: "last_month", label: "Last month" },
  { id: "year", label: "This year" },
];

const SORT_OPTIONS: {
  id: TransferSortBy;
  label: string;
  defaultDir: "asc" | "desc";
  dirLabels: { asc: string; desc: string };
}[] = [
  { id: "date", label: "Date", defaultDir: "desc", dirLabels: { asc: "Oldest", desc: "Newest" } },
  { id: "product", label: "Product", defaultDir: "asc", dirLabels: { asc: "A–Z", desc: "Z–A" } },
  { id: "quantity", label: "Quantity", defaultDir: "desc", dirLabels: { asc: "Low→High", desc: "High→Low" } },
  { id: "from", label: "From branch", defaultDir: "asc", dirLabels: { asc: "A–Z", desc: "Z–A" } },
  { id: "to", label: "To branch", defaultDir: "asc", dirLabels: { asc: "A–Z", desc: "Z–A" } },
  { id: "status", label: "Status", defaultDir: "asc", dirLabels: { asc: "A–Z", desc: "Z–A" } },
  { id: "reference", label: "Reference", defaultDir: "desc", dirLabels: { asc: "A–Z", desc: "Z–A" } },
];

function startOfLocalDay(d: Date) {
  const x = new Date(d);
  x.setHours(0, 0, 0, 0);
  return x;
}

function endOfLocalDay(d: Date) {
  const x = new Date(d);
  x.setHours(23, 59, 59, 999);
  return x;
}

/** Calendar day as YYYY-MM-DD — backend parses as Asia/Karachi day bounds. */
function toDateParam(d: Date) {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

function sameDay(a: Date, b: Date) {
  return toDateParam(a) === toDateParam(b);
}

/** [from, to] calendar days; null = no date filter. */
function datePresetRange(preset: DatePreset): [Date, Date] | null {
  const now = new Date();
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const daysAgo = (n: number) =>
    new Date(today.getFullYear(), today.getMonth(), today.getDate() - n);
  switch (preset) {
    case "today":
      return [today, today];
    case "yesterday":
      return [daysAgo(1), daysAgo(1)];
    case "7d":
      return [daysAgo(6), today];
    case "week":
      return [daysAgo((today.getDay() + 6) % 7), today];
    case "month":
      return [new Date(today.getFullYear(), today.getMonth(), 1), today];
    case "last_month":
      return [
        new Date(today.getFullYear(), today.getMonth() - 1, 1),
        new Date(today.getFullYear(), today.getMonth(), 0),
      ];
    case "year":
      return [new Date(today.getFullYear(), 0, 1), today];
    default:
      return null;
  }
}

/**
 * Inclusive local-calendar bounds for the transfers date filter.
 * One side only → that single day (usual POS expectation).
 * Both sides → from start-of-from through end-of-to (swapped if reversed).
 */
function resolveTransferDateBounds(
  from?: Date,
  to?: Date,
): { start?: Date; end?: Date } {
  if (!from && !to) return {};
  if (from && !to) {
    return { start: startOfLocalDay(from), end: endOfLocalDay(from) };
  }
  if (!from && to) {
    return { start: startOfLocalDay(to), end: endOfLocalDay(to) };
  }
  let start = startOfLocalDay(from!);
  let end = endOfLocalDay(to!);
  if (start.getTime() > end.getTime()) {
    start = startOfLocalDay(to!);
    end = endOfLocalDay(from!);
  }
  return { start, end };
}

const TRANSFER_REASONS = [
  "Stock Replenishment",
  "Branch Support",
  "Damage Return",
  "Seasonal Redistribution",
  "Other",
] as const;

const DEFAULT_TRANSFER_FORM = {
  fromBranchId: "",
  toBranchId: "",
  notes: "",
  reason: "Stock Replenishment",
  carrierName: "",
  vehicleNo: "",
  estimatedArrival: "",
};

type TransferStatus = "PENDING" | "DISPATCHED" | "RECEIVED" | "CANCELLED";

interface TransferRow {
  id: string;
  reference_no?: string | null;
  transfer_date: string;
  quantity: string | number;
  status: TransferStatus | string;
  reason?: string | null;
  carrier_name?: string | null;
  vehicle_no?: string | null;
  estimated_arrival?: string | null;
  notes?: string | null;
  from_branch_id?: string | null;
  to_branch_id?: string | null;
  product?: { id: string; name: string; sku?: string | null } | null;
  from_branch?: { id: string; name: string } | null;
  to_branch?: { id: string; name: string } | null;
  user?: { email?: string | null } | null;
}

function transferToBranchId(t: TransferRow) {
  return t.to_branch_id || t.to_branch?.id || "";
}

function transferFromBranchId(t: TransferRow) {
  return t.from_branch_id || t.from_branch?.id || "";
}

function validateTransferLines(lines: StockLineItem[]): string | null {
  if (lines.length === 0) return "Add at least one product";
  for (const line of lines) {
    const q = Number(line.quantity);
    if (!Number.isFinite(q) || q <= 0) {
      return `Quantity must be greater than 0 for ${line.productName}`;
    }
  }
  return null;
}

const STATUS_LABEL: Record<string, string> = {
  PENDING: "Pending",
  DISPATCHED: "In transit",
  RECEIVED: "Received",
  CANCELLED: "Cancelled",
};

function StatusPill({ status }: { status: string }) {
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1.5 whitespace-nowrap rounded-full border px-2 py-0.5 text-[11px] font-semibold",
        statusTone(status),
      )}
    >
      <span className="h-1.5 w-1.5 rounded-full bg-current opacity-70" />
      {STATUS_LABEL[status] || status}
    </span>
  );
}

function statusTone(s: string) {
  switch (s) {
    case "PENDING":
      return "bg-amber-50 text-amber-800 border-amber-200";
    case "DISPATCHED":
      return "bg-sky-50 text-sky-800 border-sky-200";
    case "RECEIVED":
      return "bg-emerald-50 text-emerald-800 border-emerald-200";
    case "CANCELLED":
      return "bg-rose-50 text-rose-800 border-rose-200";
    default:
      return "bg-gray-50 text-gray-700 border-gray-200";
  }
}

export function Transfers() {
  // Branch accounts: inventory is mostly view-only, but destination can Receive
  // and sender can Cancel their own transfers (server-enforced).
  const readOnly = getInventoryReadOnly();
  const companyOps = getCompanyInventoryOps();
  const logoDataUri = useLogoDataUri();
  const session = getSession();
  const { branchId: scopeBranchId } = useBranchScope();
  const myBranchId = session.branchId || scopeBranchId || "";
  const {
    products,
    branches,
    categories,
    productsLoading,
    branchesLoading,
    fetchProducts,
    fetchBranches,
  } = usePosData();

  const [transfers, setTransfers] = useState<TransferRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [page, setPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);
  const [total, setTotal] = useState(0);
  useScrollToTopOnPageChange(page);

  const [searchQuery, setSearchQuery] = useState("");
  const [debouncedSearch, setDebouncedSearch] = useState("");
  const [pageSize, setPageSize] = useState(PAGE_SIZE);
  const [statusMeta, setStatusMeta] = useState({
    counts: { PENDING: 0, DISPATCHED: 0, RECEIVED: 0, CANCELLED: 0 } as Record<string, number>,
    all: 0,
    unitsInTransit: 0,
    incomingToReceive: 0,
  });
  const [cancelTarget, setCancelTarget] = useState<TransferRow | null>(null);
  /** Sender cancel vs destination "Not received" — same CANCELLED status, different copy. */
  const [cancelMode, setCancelMode] = useState<"cancel" | "reject">("cancel");
  const [editTarget, setEditTarget] = useState<TransferRow | null>(null);
  const [editQty, setEditQty] = useState("");
  const [editNotes, setEditNotes] = useState("");
  const [editSaving, setEditSaving] = useState(false);
  useEffect(() => {
    const t = setTimeout(() => {
      setDebouncedSearch(searchQuery.trim());
      setPage(1);
    }, 300);
    return () => clearTimeout(t);
  }, [searchQuery]);
  const [filterFrom, setFilterFrom] = useState("all");
  const [filterTo, setFilterTo] = useState("all");
  const [filterStatus, setFilterStatus] = useState("all");
  /** Dedicated mode — does not mutate From/To dropdowns (keeps chip counts stable). */
  const [toReceiveMode, setToReceiveMode] = useState(false);
  const [filterStart, setFilterStart] = useState<Date | undefined>();
  const [filterEnd, setFilterEnd] = useState<Date | undefined>();
  const [sortBy, setSortBy] = useState<TransferSortBy>("date");
  const [sortDir, setSortDir] = useState<"asc" | "desc">("desc");
  const [viewMode, setViewMode] = useState<"table" | "grid">("table");
  const [exportOpen, setExportOpen] = useState(false);

  const [submitting, setSubmitting] = useState(false);
  const [statusBusyId, setStatusBusyId] = useState<string | null>(null);
  const [dialogOpen, setDialogOpen] = useState(false);
  const [transferLines, setTransferLines] = useState<StockLineItem[]>([]);
  const [formErrors, setFormErrors] = useState<Record<string, string>>({});
  const [stocks, setStocks] = useState<Record<string, number>>({});
  const [showMoreDetails, setShowMoreDetails] = useState(false);
  const [form, setForm] = useState(DEFAULT_TRANSFER_FORM);

  const [detailOpen, setDetailOpen] = useState(false);
  const [detailRow, setDetailRow] = useState<TransferRow | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);

  const buildTransferListParams = useCallback(
    (pg: number, limit: number) => {
      const params: Record<string, string | number | boolean> = {
        page: pg,
        limit,
      };
      if (debouncedSearch) params.search = debouncedSearch;
      if (filterFrom !== "all") params.fromBranchId = filterFrom;
      const { start, end } = resolveTransferDateBounds(filterStart, filterEnd);
      // YYYY-MM-DD avoids browser TZ shifting the calendar day over ISO midnight.
      if (start) params.startDate = toDateParam(start);
      if (end) params.endDate = toDateParam(end);
      params.sortBy = sortBy;
      params.sortOrder = sortDir;
      if (toReceiveMode && myBranchId) {
        // List only: destination + in transit. Chip counts stay on base filters.
        params.incomingOnly = "1";
        params.branchId = myBranchId;
      } else {
        if (filterTo !== "all") params.toBranchId = filterTo;
        if (filterStatus !== "all") params.status = filterStatus;
        if (companyOps) {
          // Header branch scope must not fight From/To filters.
          // Empty branchId opts out of apiClient auto-injection.
          if (filterFrom === "all" && filterTo === "all" && scopeBranchId) {
            params.branchId = scopeBranchId;
          } else {
            params.branchId = "";
          }
        } else if (myBranchId) {
          params.branchId = myBranchId;
        }
      }
      return params;
    },
    [
      debouncedSearch,
      filterFrom,
      filterTo,
      filterStatus,
      filterStart,
      filterEnd,
      sortBy,
      sortDir,
      toReceiveMode,
      myBranchId,
      companyOps,
      scopeBranchId,
    ],
  );

  const fetchTransfers = useCallback(
    async (pg = page) => {
      setLoading(true);
      try {
        const params = buildTransferListParams(pg, pageSize);
        const res = await apiClient.get(`${API_BASE}/transfers`, { params });
        setTransfers(res.data?.data || []);
        setTotal(res.data?.meta?.total ?? res.data?.data?.length ?? 0);
        setTotalPages(res.data?.meta?.totalPages ?? 1);
        const meta = res.data?.meta || {};
        setStatusMeta({
          counts: { PENDING: 0, DISPATCHED: 0, RECEIVED: 0, CANCELLED: 0, ...(meta.statusCounts || {}) },
          all: Number(meta.allCount ?? meta.total ?? 0),
          unitsInTransit: Number(meta.unitsInTransit ?? 0),
          incomingToReceive: Number(meta.incomingToReceive ?? 0),
        });
      } catch (e: any) {
        toast.error(e?.response?.data?.message || "Failed to load transfers");
      } finally {
        setLoading(false);
      }
    },
    [page, pageSize, buildTransferListParams],
  );

  const fetchStockLevels = useCallback(async () => {
    try {
      const res = await apiClient.get(`${API_BASE}/stock`, {
        params: { limit: 5000 },
      });
      const map: Record<string, number> = {};
      (res.data?.data || []).forEach((s: any) => {
        const pid = s.product_id || s.product?.id;
        const bid = s.branch_id || s.branch?.id;
        if (pid && bid) map[`${pid}-${bid}`] = Number(s.current_quantity || 0);
      });
      setStocks(map);
    } catch {
      /* ignore */
    }
  }, []);

  useEffect(() => {
    fetchProducts();
    fetchBranches();
    fetchStockLevels();
  }, [fetchProducts, fetchBranches, fetchStockLevels]);

  useEffect(() => {
    fetchTransfers();
  }, [fetchTransfers]);

  const getStockQty = useCallback(
    (productId: string) => {
      if (!form.fromBranchId) return null;
      return stocks[`${productId}-${form.fromBranchId}`] ?? 0;
    },
    [form.fromBranchId, stocks],
  );

  const resetTransferForm = useCallback(() => {
    setForm(DEFAULT_TRANSFER_FORM);
    setTransferLines([]);
    setFormErrors({});
    setShowMoreDetails(false);
  }, []);

  // Search, status and the rest are applied by the server.
  const filteredRows = transfers;

  const stats = useMemo(
    () => ({
      total,
      pending: statusMeta.counts.PENDING || 0,
      dispatched: statusMeta.counts.DISPATCHED || 0,
      received: statusMeta.counts.RECEIVED || 0,
      cancelled: statusMeta.counts.CANCELLED || 0,
    }),
    [statusMeta, total],
  );

  const activeFilterCount =
    (searchQuery.trim() ? 1 : 0) +
    (filterFrom !== "all" ? 1 : 0) +
    (filterTo !== "all" && !toReceiveMode ? 1 : 0) +
    (filterStatus !== "all" && !toReceiveMode ? 1 : 0) +
    (toReceiveMode ? 1 : 0) +
    (filterStart || filterEnd ? 1 : 0) +
    (sortBy !== "date" || sortDir !== "desc" ? 1 : 0);

  const hasActiveFilters =
    searchQuery.trim() !== "" ||
    filterFrom !== "all" ||
    (filterTo !== "all" && !toReceiveMode) ||
    (filterStatus !== "all" && !toReceiveMode) ||
    toReceiveMode ||
    !!filterStart ||
    !!filterEnd ||
    sortBy !== "date" ||
    sortDir !== "desc";

  const clearFilters = () => {
    setSearchQuery("");
    setFilterFrom("all");
    setFilterTo("all");
    setFilterStatus("all");
    setToReceiveMode(false);
    setFilterStart(undefined);
    setFilterEnd(undefined);
    setSortBy("date");
    setSortDir("desc");
    setPage(1);
  };

  const applyDatePreset = (preset: DatePreset) => {
    const range = datePresetRange(preset);
    if (!range) {
      setFilterStart(undefined);
      setFilterEnd(undefined);
    } else {
      setFilterStart(startOfLocalDay(range[0]));
      setFilterEnd(endOfLocalDay(range[1]));
    }
    setPage(1);
  };

  const activeDatePreset: DatePreset | null = (() => {
    if (!filterStart && !filterEnd) return "all";
    if (!filterStart || !filterEnd) return null;
    for (const p of DATE_PRESETS) {
      if (p.id === "all") continue;
      const r = datePresetRange(p.id);
      if (r && sameDay(r[0], filterStart) && sameDay(r[1], filterEnd)) return p.id;
    }
    return null;
  })();

  const detailsReady = Boolean(
    form.fromBranchId &&
      form.toBranchId &&
      form.fromBranchId !== form.toBranchId,
  );

  const handleSubmit = async () => {
    const errors: Record<string, string> = {};
    if (!form.fromBranchId) errors.fromBranchId = "Source branch is required";
    if (!form.toBranchId) errors.toBranchId = "Destination branch is required";
    if (
      form.fromBranchId &&
      form.toBranchId &&
      form.fromBranchId === form.toBranchId
    ) {
      errors.toBranchId = "Source and destination must be different";
    }

    const lineErr = validateTransferLines(transferLines);
    if (lineErr) errors.lines = lineErr;

    // Source may go negative — warehouse/branch can still transfer when
    // on-hand is 0 or less than the qty being moved.

    if (Object.keys(errors).length > 0) {
      setFormErrors(errors);
      return;
    }
    setFormErrors({});

    setSubmitting(true);
    let ok = 0;
    let fail = 0;
    let lastError: string | null = null;

    try {
      for (const line of transferLines) {
        try {
          await apiClient.post(`${API_BASE}/transfers`, {
            productId: line.productId,
            fromBranchId: form.fromBranchId,
            toBranchId: form.toBranchId,
            quantity: Number(line.quantity),
            notes: form.notes || undefined,
            reason: form.reason || undefined,
            carrierName: form.carrierName || undefined,
            vehicleNo: form.vehicleNo || undefined,
            estimatedArrival: form.estimatedArrival || undefined,
          });
          ok++;
        } catch (e: any) {
          fail++;
          lastError = e?.response?.data?.message || "Failed to create transfer";
        }
      }

      if (ok > 0) {
        toast.success(`Created ${ok} transfer${ok === 1 ? "" : "s"}`);
        setDialogOpen(false);
        resetTransferForm();
        setPage(1);
        fetchTransfers(1);
        fetchStockLevels();
      }
      if (fail > 0) {
        toast.error(
          lastError || `Failed to create ${fail} transfer${fail === 1 ? "" : "s"}`,
        );
      }
    } finally {
      setSubmitting(false);
    }
  };

  // Receive / Not received — destination, or admin / warehouse (any branch).
  const canReceiveTransfer = (t: TransferRow) => {
    if (t.status !== "DISPATCHED" && t.status !== "PENDING") return false;
    if (companyOps && !readOnly) return true;
    return Boolean(myBranchId && transferToBranchId(t) === myBranchId);
  };

  const canRejectTransfer = (t: TransferRow) => canReceiveTransfer(t);

  // Cancel at source; company-wide ops may cancel any in-transit transfer.
  const canCancelTransfer = (t: TransferRow) => {
    if (t.status !== "PENDING" && t.status !== "DISPATCHED") return false;
    if (companyOps && !readOnly) return true;
    if (myBranchId) return transferFromBranchId(t) === myBranchId;
    return !readOnly;
  };

  const canDispatchTransfer = (t: TransferRow) => {
    if (t.status !== "PENDING") return false;
    if (companyOps && !readOnly) return true;
    if (myBranchId) return transferFromBranchId(t) === myBranchId;
    return !readOnly;
  };

  // Edit qty while in transit — sender, destination, or admin / warehouse.
  const canEditTransfer = (t: TransferRow) => {
    if (t.status !== "PENDING" && t.status !== "DISPATCHED") return false;
    if (companyOps && !readOnly) return true;
    if (myBranchId) {
      return (
        transferFromBranchId(t) === myBranchId ||
        transferToBranchId(t) === myBranchId
      );
    }
    return !readOnly;
  };

  const openEditTransfer = (t: TransferRow) => {
    setEditTarget(t);
    setEditQty(String(Number(t.quantity) || ""));
    setEditNotes(t.notes || "");
  };

  const showIncomingToReceive = useCallback(() => {
    if (!myBranchId) {
      toast.message("Select a branch first", {
        description: "Switch to the destination branch to see stock waiting to receive.",
      });
      return;
    }
    setToReceiveMode(true);
    setFilterStatus("all");
    setPage(1);
  }, [myBranchId]);

  useEffect(() => {
    const applyFocus = () => {
      if (consumeTransfersFocus() === TRANSFERS_FOCUS_TO_RECEIVE) {
        showIncomingToReceive();
      }
    };
    applyFocus();
    window.addEventListener(OPEN_TRANSFERS_TO_RECEIVE, applyFocus);
    return () => window.removeEventListener(OPEN_TRANSFERS_TO_RECEIVE, applyFocus);
  }, [showIncomingToReceive]);

  const saveEditTransfer = async () => {
    if (!editTarget || !canEditTransfer(editTarget)) return;
    const qty = Number(editQty);
    if (!Number.isFinite(qty) || qty <= 0) {
      toast.error("Enter a quantity greater than 0");
      return;
    }
    setEditSaving(true);
    try {
      const res = await apiClient.patch(`${API_BASE}/transfers/${editTarget.id}`, {
        quantity: qty,
        notes: editNotes.trim() || null,
        ...(myBranchId ? { branchId: myBranchId } : {}),
      });
      toast.success("Transfer updated — quantity corrected");
      setEditTarget(null);
      fetchTransfers();
      fetchStockLevels();
      void refreshIncomingTransfers({ silent: true });
      const updated = res.data?.data;
      if (detailRow?.id === editTarget.id) {
        setDetailRow(updated || { ...detailRow, quantity: qty, notes: editNotes.trim() || null });
      }
    } catch (e: any) {
      toast.error(e?.response?.data?.message || "Failed to update transfer");
    } finally {
      setEditSaving(false);
    }
  };

  const updateStatus = async (id: string, status: string) => {
    const row = transfers.find((t) => t.id === id) || detailRow;
    if (status === "RECEIVED") {
      if (!row || !canReceiveTransfer(row)) return;
    } else if (status === "CANCELLED") {
      // Sender cancel or destination / admin "Not received"
      if (!row || !(canCancelTransfer(row) || canRejectTransfer(row))) return;
    } else if (readOnly) {
      return;
    }
    setStatusBusyId(id);
    try {
      await apiClient.patch(`${API_BASE}/transfers/${id}/status`, {
        status,
        ...(myBranchId ? { branchId: myBranchId } : {}),
      });
      void refreshIncomingTransfers({ silent: true });
      toast.success(
        status === "RECEIVED"
          ? "Received — stock added to the destination branch"
          : status === "CANCELLED"
            ? cancelMode === "reject"
              ? "Marked not received — stock returned to the source branch"
              : "Cancelled — stock returned to the source branch"
            : `Marked as ${(STATUS_LABEL[status] || status).toLowerCase()}`,
      );
      fetchTransfers();
      fetchStockLevels();
      if (detailRow?.id === id) {
        setDetailRow((prev) => (prev ? { ...prev, status } : prev));
      }
    } catch (e: any) {
      toast.error(e?.response?.data?.message || "Failed to update status");
    } finally {
      setStatusBusyId(null);
    }
  };

  const openDetail = async (row: TransferRow) => {
    setDetailOpen(true);
    setDetailRow(row);
    setDetailLoading(true);
    try {
      const res = await apiClient.get(`${API_BASE}/transfers/${row.id}`);
      if (res.data?.data) setDetailRow(res.data.data);
    } catch {
      /* keep list row */
    } finally {
      setDetailLoading(false);
    }
  };

  const printSlip = (t: TransferRow) => {
    const w = window.open("", "_blank");
    if (!w) return;
    w.document.write(`
      <html><head><title>Transfer ${t.reference_no || t.id}</title></head>
      <body style="font-family: system-ui,sans-serif; padding: 32px; color: #111;">
        <h1 style="margin:0 0 4px;font-size:20px;">MANPASAND — Transfer slip</h1>
        <p style="margin:0 0 24px;color:#666;font-size:13px;">${t.reference_no || t.id}</p>
        <div style="display:grid;grid-template-columns:1fr 1fr;gap:16px;font-size:13px;margin-bottom:24px;">
          <div>
            <p><strong>From:</strong> ${t.from_branch?.name || "—"}</p>
            <p><strong>To:</strong> ${t.to_branch?.name || "—"}</p>
            <p><strong>Date:</strong> ${new Date(t.transfer_date).toLocaleString()}</p>
          </div>
          <div>
            <p><strong>Status:</strong> ${t.status}</p>
            <p><strong>Reason:</strong> ${t.reason || "—"}</p>
            <p><strong>Carrier:</strong> ${t.carrier_name || "—"} · ${t.vehicle_no || "—"}</p>
          </div>
        </div>
        <table style="width:100%;border-collapse:collapse;font-size:13px;">
          <thead>
            <tr style="background:#f8fafc;text-align:left;">
              <th style="padding:10px;border-bottom:1px solid #e2e8f0;">Product</th>
              <th style="padding:10px;border-bottom:1px solid #e2e8f0;">SKU</th>
              <th style="padding:10px;border-bottom:1px solid #e2e8f0;text-align:right;">Qty</th>
            </tr>
          </thead>
          <tbody>
            <tr>
              <td style="padding:10px;border-bottom:1px solid #f1f5f9;">${t.product?.name || "—"}</td>
              <td style="padding:10px;border-bottom:1px solid #f1f5f9;font-family:monospace;">${t.product?.sku || "—"}</td>
              <td style="padding:10px;border-bottom:1px solid #f1f5f9;text-align:right;font-weight:600;">${t.quantity}</td>
            </tr>
          </tbody>
        </table>
        ${t.notes ? `<p style="margin-top:20px;font-size:13px;"><strong>Notes:</strong> ${t.notes}</p>` : ""}
        <div style="margin-top:48px;display:grid;grid-template-columns:1fr 1fr;gap:40px;text-align:center;font-size:11px;color:#64748b;">
          <div style="border-top:1px solid #cbd5e1;padding-top:8px;">Dispatch signature</div>
          <div style="border-top:1px solid #cbd5e1;padding-top:8px;">Receive signature</div>
        </div>
      </body></html>
    `);
    w.document.close();
    w.print();
  };

  const arrivalDate = form.estimatedArrival
    ? new Date(form.estimatedArrival)
    : undefined;

  const statusActions = (t: TransferRow, layout: "table" | "card" | "detail" = "table") => {
    const busy = statusBusyId === t.id;
    const showDispatch = canDispatchTransfer(t);
    const showReceive = canReceiveTransfer(t);
    const showReject = canRejectTransfer(t);
    const showCancel = canCancelTransfer(t);
    const showEdit = canEditTransfer(t);
    const hasMore = showReject || showCancel || showEdit;
    const isCard = layout === "card";
    const isDetail = layout === "detail";

    const iconBtn =
      "h-8 w-8 shrink-0 rounded-lg border border-slate-200 bg-white text-slate-600 shadow-sm hover:bg-slate-50 hover:text-slate-900";

    return (
      <div
        className={cn(
          "flex items-center gap-2",
          isCard ? "w-full justify-between" : "justify-end",
          isDetail && "flex-wrap",
        )}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="inline-flex items-center gap-1">
          <Button
            size="sm"
            variant="outline"
            className={iconBtn}
            title="View details"
            onClick={() => openDetail(t)}
          >
            <Eye className="h-3.5 w-3.5" />
          </Button>
          <Button
            size="sm"
            variant="outline"
            className={iconBtn}
            title="Print slip"
            onClick={() => printSlip(t)}
          >
            <Printer className="h-3.5 w-3.5" />
          </Button>
          {hasMore ? (
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button
                  size="sm"
                  variant="outline"
                  className={iconBtn}
                  title="More actions"
                  disabled={busy}
                >
                  <MoreHorizontal className="h-3.5 w-3.5" />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-48">
                {showEdit ? (
                  <DropdownMenuItem
                    onClick={() => openEditTransfer(t)}
                    className="gap-2"
                  >
                    <Pencil className="h-3.5 w-3.5 text-amber-600" />
                    Edit quantity
                  </DropdownMenuItem>
                ) : null}
                {showEdit && (showReject || showCancel) ? <DropdownMenuSeparator /> : null}
                {showReject ? (
                  <DropdownMenuItem
                    onClick={() => {
                      setCancelMode("reject");
                      setCancelTarget(t);
                    }}
                    className="gap-2 text-rose-700 focus:text-rose-800"
                  >
                    <X className="h-3.5 w-3.5" />
                    Not received
                  </DropdownMenuItem>
                ) : null}
                {showCancel ? (
                  <DropdownMenuItem
                    onClick={() => {
                      setCancelMode("cancel");
                      setCancelTarget(t);
                    }}
                    className="gap-2 text-rose-700 focus:text-rose-800"
                  >
                    <X className="h-3.5 w-3.5" />
                    Cancel transfer
                  </DropdownMenuItem>
                ) : null}
              </DropdownMenuContent>
            </DropdownMenu>
          ) : null}
        </div>

        {showDispatch || showReceive ? (
          <div className={cn("flex items-center gap-1.5", isCard && "ml-auto")}>
            {showDispatch ? (
              <Button
                size="sm"
                className="h-8 shrink-0 bg-sky-600 px-3 text-xs font-semibold text-white shadow-sm hover:bg-sky-700"
                disabled={busy}
                onClick={() => updateStatus(t.id, "DISPATCHED")}
              >
                {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : (
                  <>
                    <Truck className="mr-1.5 h-3.5 w-3.5" />
                    Dispatch
                  </>
                )}
              </Button>
            ) : null}
            {showReceive ? (
              <Button
                size="sm"
                className="h-8 shrink-0 bg-emerald-600 px-3 text-xs font-semibold text-white shadow-sm hover:bg-emerald-700"
                disabled={busy}
                onClick={() => updateStatus(t.id, "RECEIVED")}
              >
                {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : (
                  <>
                    <CheckCircle2 className="mr-1.5 h-3.5 w-3.5" />
                    Receive
                  </>
                )}
              </Button>
            ) : null}
          </div>
        ) : null}
      </div>
    );
  };

  if (loading && transfers.length === 0 && branches.length === 0) {
    return <PageLoader message="Loading transfers..." />;
  }

  return (
    <div className="mx-auto w-full min-w-0 max-w-[1600px] space-y-5 p-4 text-black md:p-6 lg:p-8">
      {/* Header */}
      <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
        <div className="flex min-w-0 flex-1 items-center gap-3.5">
          <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-blue-600 text-white shadow-sm">
            <Truck className="h-5 w-5" />
          </div>
          <div className="min-w-0">
            <h1 className="truncate text-xl font-semibold tracking-tight text-slate-900 md:text-2xl">Transfers</h1>
            <p className="truncate text-sm text-slate-500">
              New transfers go out immediately · destination taps Receive to add stock
            </p>
          </div>
        </div>
        <div className="flex shrink-0 flex-wrap items-center gap-2">
          <Button
            variant="outline"
            size="icon"
            className="h-9 w-9 bg-white shadow-sm"
            onClick={() => {
              fetchTransfers();
              fetchStockLevels();
            }}
            disabled={loading}
            title="Refresh"
          >
            <RefreshCw className={cn("h-4 w-4", loading && "animate-spin")} />
          </Button>
          <Button
            variant="outline"
            className="h-9 bg-white shadow-sm"
            onClick={() => setExportOpen(true)}
          >
            <FileText className="mr-2 h-4 w-4 text-slate-600" />
            Export PDF / Excel
          </Button>
          <TransferExportDialog
            open={exportOpen}
            onOpenChange={setExportOpen}
            branches={branches}
            initial={{
              fromBranchId: filterFrom,
              toBranchId: filterTo,
              status: toReceiveMode ? "DISPATCHED" : filterStatus,
              start: filterStart,
              end: filterEnd,
              search: debouncedSearch,
            }}
            logoDataUri={logoDataUri}
          />
          {!readOnly && (
            <Button
              className="h-9 bg-blue-600 text-white shadow-sm hover:bg-blue-700"
              onClick={() => setDialogOpen(true)}
            >
              <Plus className="mr-2 h-4 w-4" />
              New transfer
            </Button>
          )}
        </div>
      </div>

      {/* New transfer modal */}
      <StockOperationDialog
        open={dialogOpen}
        onOpenChange={(open) => {
          setDialogOpen(open);
          if (!open) resetTransferForm();
        }}
        title="New transfer"
        description="Move products from one branch to another in a single bill."
        icon={<ArrowRightLeft className="h-5 w-5" />}
        iconTone="bg-blue-600 text-white"
        onSubmit={handleSubmit}
        submitting={submitting}
        submitDisabled={!detailsReady || transferLines.length === 0}
        submitLabel={
          transferLines.length > 0
            ? `Create ${transferLines.length} transfer${transferLines.length === 1 ? "" : "s"}`
            : "Create transfer"
        }
        footerHint={
          !detailsReady
            ? "Select from & to branches first"
            : transferLines.length > 0
              ? `${transferLines.length} product${transferLines.length === 1 ? "" : "s"} selected`
              : "Add products from the catalog"
        }
      >
        <div className="space-y-4">
          {/* Route: From → To */}
          <div className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm">
            <div className="grid grid-cols-1 items-end gap-3 p-4 md:grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)]">
              {(
                [
                  {
                    key: "fromBranchId" as const,
                    label: "From",
                    placeholder: "Choose source branch",
                    other: form.toBranchId,
                    tone: "bg-slate-100 text-slate-600",
                  },
                  null,
                  {
                    key: "toBranchId" as const,
                    label: "To",
                    placeholder: "Choose destination branch",
                    other: form.fromBranchId,
                    tone: "bg-blue-100 text-blue-600",
                  },
                ] as const
              ).map((side, i) => {
                if (!side) {
                  return (
                    <div key="swap" className="flex justify-center md:pb-1">
                      <Button
                        type="button"
                        variant="outline"
                        size="icon"
                        className="h-9 w-9 rounded-full border-blue-200 bg-blue-50 text-blue-600 hover:bg-blue-100"
                        title="Swap branches"
                        disabled={!form.fromBranchId && !form.toBranchId}
                        onClick={() => {
                          const from = form.toBranchId;
                          const to = form.fromBranchId;
                          setForm((f) => ({ ...f, fromBranchId: from, toBranchId: to }));
                          setFormErrors({});
                          setTransferLines((prev) =>
                            prev.map((l) => ({ ...l, currentQty: from ? stocks[`${l.productId}-${from}`] ?? 0 : null })),
                          );
                        }}
                      >
                        <ArrowRightLeft className="h-4 w-4" />
                      </Button>
                    </div>
                  );
                }
                const value = form[side.key];
                const unitsAt = (branchId: string) =>
                  Object.entries(stocks).reduce(
                    (sum, [k, q]) => (k.endsWith(`-${branchId}`) && q > 0 ? sum + 1 : sum),
                    0,
                  );
                return (
                  <div key={side.key} className="min-w-0 space-y-1.5">
                    <Label className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-slate-500">
                      <span className={cn("flex h-5 w-5 items-center justify-center rounded", side.tone)}>
                        {i === 0 ? <ArrowRight className="h-3 w-3 -rotate-45" /> : <ArrowRight className="h-3 w-3 rotate-45" />}
                      </span>
                      {side.label} <span className="text-red-500">*</span>
                    </Label>
                    {branchesLoading ? (
                      <StockSelectSkeleton label="Loading branches" />
                    ) : (
                      <Select
                        value={value}
                        onValueChange={(v) => {
                          setForm((f) => ({ ...f, [side.key]: v }));
                          setFormErrors((e) => ({ ...e, [side.key]: "" }));
                          if (side.key === "fromBranchId") {
                            setTransferLines((prev) =>
                              prev.map((l) => ({ ...l, currentQty: stocks[`${l.productId}-${v}`] ?? 0 })),
                            );
                          }
                        }}
                      >
                        <SelectTrigger
                          className={cn(
                            "h-11 text-sm font-medium",
                            formErrors[side.key] ? "border-red-400" : "border-slate-200",
                            value && side.key === "toBranchId" && "border-blue-300 bg-blue-50/40",
                          )}
                        >
                          <SelectValue placeholder={side.placeholder} />
                        </SelectTrigger>
                        <SelectContent>
                          {branches.map((b) => (
                            <SelectItem key={b.id} value={b.id} disabled={b.id === side.other}>
                              <span className="flex w-full items-center justify-between gap-3">
                                <span>{b.name}</span>
                                <span className="text-[11px] tabular-nums text-slate-400">
                                  {unitsAt(b.id)} in stock
                                </span>
                              </span>
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    )}
                    {formErrors[side.key] ? <p className="text-xs text-red-500">{formErrors[side.key]}</p> : null}
                  </div>
                );
              })}
            </div>
            <div className="flex items-start gap-2 border-t border-blue-100 bg-blue-50/60 px-4 py-2 text-xs text-blue-900">
              <Truck className="mt-0.5 h-3.5 w-3.5 shrink-0 text-blue-600" />
              <span>
                Stock leaves <strong>{branches.find((b) => b.id === form.fromBranchId)?.name || "the source"}</strong> when you
                create the transfer and is added to{" "}
                <strong>{branches.find((b) => b.id === form.toBranchId)?.name || "the destination"}</strong> when it&apos;s marked{" "}
                <strong>Received</strong>.
              </span>
            </div>
          </div>

          {/* Details: one row */}
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
            <div className="space-y-1.5">
              <Label className="text-xs font-semibold text-slate-600">Reason</Label>
              <Select value={form.reason} onValueChange={(v) => setForm((f) => ({ ...f, reason: v }))}>
                <SelectTrigger className="h-10 bg-white text-sm">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {TRANSFER_REASONS.map((r) => (
                    <SelectItem key={r} value={r}>
                      {r}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1.5">
              <Label className="text-xs font-semibold text-slate-600">Estimated arrival</Label>
              <Popover>
                <PopoverTrigger asChild>
                  <Button variant="outline" className="h-10 w-full justify-start bg-white text-left text-sm font-normal">
                    <CalendarIcon className="mr-2 h-4 w-4 text-slate-500" />
                    {arrivalDate ? format(arrivalDate, "dd MMM yyyy") : <span className="text-slate-400">Optional</span>}
                  </Button>
                </PopoverTrigger>
                <PopoverContent className="w-auto p-0" align="start">
                  <CalendarComponent
                    mode="single"
                    selected={arrivalDate}
                    onSelect={(d) => setForm((f) => ({ ...f, estimatedArrival: d ? d.toISOString() : "" }))}
                    initialFocus
                  />
                </PopoverContent>
              </Popover>
            </div>
            <div className="space-y-1.5">
              <Label className="text-xs font-semibold text-slate-600">Carrier</Label>
              <Input
                placeholder="Courier / driver (optional)"
                value={form.carrierName}
                onChange={(e) => setForm((f) => ({ ...f, carrierName: e.target.value }))}
                className="h-10 bg-white text-sm"
              />
            </div>
            <div className="space-y-1.5">
              <Label className="text-xs font-semibold text-slate-600">Vehicle</Label>
              <Input
                placeholder="Plate number (optional)"
                value={form.vehicleNo}
                onChange={(e) => setForm((f) => ({ ...f, vehicleNo: e.target.value }))}
                className="h-10 bg-white text-sm"
              />
            </div>
          </div>

          <button
            type="button"
            onClick={() => setShowMoreDetails((v) => !v)}
            className="inline-flex items-center gap-1 text-xs font-medium text-slate-500 hover:text-slate-800"
          >
            <Plus className={cn("h-3.5 w-3.5 transition-transform", showMoreDetails && "rotate-45")} />
            {showMoreDetails ? "Hide notes" : form.notes ? "Edit notes" : "Add notes"}
          </button>
          {showMoreDetails ? (
            <Textarea
              placeholder="Optional remarks for the receiving branch…"
              value={form.notes}
              onChange={(e) => setForm((f) => ({ ...f, notes: e.target.value }))}
              className="min-h-[64px] resize-none bg-white text-sm"
            />
          ) : null}

          <StockProductPicker
            layout="split"
            products={(products || []).map((p: any) => ({
              id: p.id,
              name: p.name,
              sku: p.sku ?? null,
              barcode: p.barcode ?? p.code ?? null,
              category_id: p.categoryId ?? null,
              categoryId: p.categoryId ?? null,
              price: Number(p.price) || null,
              cost: Number(p.purchase_rate) || null,
            }))}
            categories={categories}
            loading={productsLoading}
            lines={transferLines}
            onLinesChange={(next) => {
              setTransferLines(
                next.map((l) => ({
                  ...l,
                  currentQty: getStockQty(l.productId),
                })),
              );
              setFormErrors((e) => ({ ...e, lines: "" }));
            }}
            quantityLabel="Qty to transfer"
            previewMode="remove"
            showCurrentQty
            getCurrentQty={getStockQty}
            disabled={!form.fromBranchId}
            disabledHint="Choose the branch you're sending from to see its stock"
            error={formErrors.lines}
          />
        </div>
      </StockOperationDialog>

      {/* Summary cards (status cards filter the list) */}
      <div className="grid grid-cols-2 gap-3 md:gap-4 xl:grid-cols-4">
        {[
          {
            key: "DISPATCHED",
            label: "In transit",
            value: stats.dispatched,
            hint: `${formatQty(statusMeta.unitsInTransit)} units on the way`,
            icon: Truck,
            tone: "bg-sky-50 text-sky-600",
            accent: "bg-sky-500",
          },
          {
            key: "PENDING",
            label: "Pending",
            value: stats.pending,
            hint: "Older drafts (legacy)",
            icon: Clock,
            tone: "bg-amber-50 text-amber-600",
            accent: "bg-amber-500",
          },
          {
            key: "RECEIVED",
            label: "Received",
            value: stats.received,
            hint: "Stock added at destination",
            icon: CheckCircle2,
            tone: "bg-emerald-50 text-emerald-600",
            accent: "bg-emerald-500",
          },
          {
            key: "all",
            label: "All transfers",
            value: statusMeta.all,
            hint: stats.cancelled ? `${stats.cancelled} cancelled` : "Matching your filters",
            icon: History,
            tone: "bg-slate-100 text-slate-600",
            accent: "bg-slate-400",
          },
        ].map((card) => {
          const Icon = card.icon;
          const selected = !toReceiveMode && filterStatus === card.key;
          return (
            <button
              key={card.key}
              type="button"
              onClick={() => {
                setToReceiveMode(false);
                setFilterStatus(selected && card.key !== "all" ? "all" : card.key);
                setPage(1);
              }}
              className={cn(
                "relative min-w-0 overflow-hidden rounded-xl border bg-white p-4 text-left shadow-sm transition-all hover:-translate-y-0.5 hover:shadow-md sm:p-5",
                selected ? "border-blue-400 ring-2 ring-blue-500/30" : "border-slate-200",
              )}
            >
              <span className={cn("absolute inset-x-0 top-0 h-1", card.accent)} aria-hidden />
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <p className="truncate text-xs font-medium uppercase tracking-wider text-slate-500">{card.label}</p>
                  {loading && transfers.length === 0 ? (
                    <div className="mt-2 h-7 w-14 animate-pulse rounded bg-slate-100" />
                  ) : (
                    <p className="mt-2 text-2xl font-semibold tracking-tight tabular-nums text-slate-900">{card.value.toLocaleString()}</p>
                  )}
                  <p className="mt-1 truncate text-xs text-slate-500">{selected && card.key !== "all" ? "Filtering · click to clear" : card.hint}</p>
                </div>
                <div className={cn("hidden h-10 w-10 shrink-0 items-center justify-center rounded-lg sm:flex", card.tone)}>
                  <Icon className="h-5 w-5" />
                </div>
              </div>
            </button>
          );
        })}
      </div>

      {statusMeta.incomingToReceive > 0 ? (
        <button
          type="button"
          onClick={showIncomingToReceive}
          className="group relative flex w-full overflow-hidden rounded-2xl border border-emerald-200/80 bg-gradient-to-r from-emerald-50 via-teal-50 to-sky-50 px-4 py-4 text-left shadow-sm transition hover:border-emerald-300 hover:shadow-md"
        >
          <span
            className="pointer-events-none absolute -right-6 -top-6 h-24 w-24 rounded-full bg-emerald-400/20 blur-2xl transition group-hover:bg-emerald-400/30"
            aria-hidden
          />
          <span className="relative mt-0.5 flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-emerald-600 text-white shadow-md shadow-emerald-600/30">
            <Bell className="h-5 w-5" />
            <span className="absolute -right-1 -top-1 flex h-5 min-w-5 items-center justify-center rounded-full bg-amber-400 px-1 text-[10px] font-bold text-emerald-950 tabular-nums ring-2 ring-white">
              {statusMeta.incomingToReceive > 99 ? "99+" : statusMeta.incomingToReceive}
            </span>
          </span>
          <div className="relative min-w-0 flex-1 px-3">
            <p className="text-sm font-semibold tracking-tight text-emerald-950">
              Incoming stock ready to receive
            </p>
            <p className="mt-1 text-xs leading-relaxed text-emerald-900/75">
              {statusMeta.incomingToReceive} transfer
              {statusMeta.incomingToReceive === 1 ? "" : "s"} arrived for this branch. Tap{" "}
              <span className="font-semibold text-emerald-800">Receive</span> on each row to add
              units to inventory.
            </p>
          </div>
          <span className="relative inline-flex shrink-0 items-center gap-1.5 self-center rounded-full bg-emerald-600 px-3.5 py-2 text-xs font-semibold text-white shadow-sm transition group-hover:bg-emerald-700">
            <Inbox className="h-3.5 w-3.5" />
            View list
            <ArrowRight className="h-3.5 w-3.5 opacity-80" />
          </span>
        </button>
      ) : null}

      {/* Filters */}
      <div className="overflow-hidden rounded-xl border border-indigo-100 bg-white shadow-sm">
        <div className="flex flex-wrap items-center gap-3 px-4 py-3 sm:px-5">
          <div className="flex min-w-0 items-center gap-3">
            <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-indigo-100 text-indigo-600">
              <Search className="h-4 w-4" />
            </span>
            <div className="min-w-0">
              <p className="flex items-center gap-2 text-sm font-semibold text-slate-900">
                Filters
                {activeFilterCount > 0 ? (
                  <span className="rounded-full bg-indigo-600 px-2 py-0.5 text-[11px] font-semibold text-white">{activeFilterCount} active</span>
                ) : null}
              </p>
              <p className="truncate text-xs text-slate-500">
                {total.toLocaleString()} transfer{total === 1 ? "" : "s"} match
              </p>
            </div>
          </div>
          {loading && transfers.length > 0 ? (
            <span className="inline-flex items-center gap-1.5 rounded-full bg-indigo-100 px-2.5 py-1 text-xs font-medium text-indigo-700">
              <Loader2 className="h-3 w-3 animate-spin" />
              Updating…
            </span>
          ) : null}
          {hasActiveFilters ? (
            <Button
              variant="outline"
              size="sm"
              className="ml-auto h-8 border-rose-200 bg-rose-50 text-rose-700 shadow-sm hover:border-rose-300 hover:bg-rose-100 hover:text-rose-800"
              onClick={clearFilters}
            >
              <X className="mr-1 h-3.5 w-3.5" />
              Clear filters
            </Button>
          ) : null}
        </div>
        <div className="space-y-4 border-t border-indigo-100 bg-gradient-to-b from-indigo-50/80 to-indigo-50/30 px-4 py-4 sm:px-5">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="mr-1 text-xs font-semibold text-indigo-900/80">Status</span>
            {[
              { value: "all", label: "All", count: statusMeta.all },
              { value: "DISPATCHED", label: "In transit", count: stats.dispatched },
              {
                value: "TO_RECEIVE",
                label: "To receive",
                count: statusMeta.incomingToReceive,
              },
              { value: "RECEIVED", label: "Received", count: stats.received },
              ...(stats.pending > 0
                ? [{ value: "PENDING", label: "Pending", count: stats.pending }]
                : []),
              { value: "CANCELLED", label: "Cancelled", count: stats.cancelled },
            ].map((chip) => {
              const active =
                chip.value === "TO_RECEIVE"
                  ? toReceiveMode
                  : !toReceiveMode && filterStatus === chip.value;
              const isToReceive = chip.value === "TO_RECEIVE";
              return (
                <button
                  key={chip.value}
                  type="button"
                  onClick={() => {
                    if (chip.value === "TO_RECEIVE") {
                      showIncomingToReceive();
                      return;
                    }
                    setToReceiveMode(false);
                    setFilterStatus(chip.value);
                    setPage(1);
                  }}
                  className={cn(
                    "inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-medium transition-colors",
                    active
                      ? isToReceive
                        ? "border-emerald-600 bg-emerald-600 text-white shadow-sm"
                        : "border-indigo-600 bg-indigo-600 text-white shadow-sm"
                      : isToReceive && chip.count > 0
                        ? "border-emerald-300 bg-emerald-50 text-emerald-800 hover:border-emerald-400 hover:bg-emerald-100"
                        : "border-indigo-200 bg-white text-slate-600 hover:border-indigo-300 hover:text-indigo-700",
                  )}
                >
                  {isToReceive && chip.count > 0 ? <Bell className="h-3 w-3" /> : null}
                  {chip.label}
                  <span
                    className={cn(
                      "rounded-full px-1.5 text-[10px] tabular-nums",
                      active
                        ? "bg-white/20 text-white"
                        : isToReceive && chip.count > 0
                          ? "bg-emerald-600 text-white"
                          : "bg-slate-100 text-slate-500",
                    )}
                  >
                    {chip.count}
                  </span>
                </button>
              );
            })}
          </div>

          <div className="flex flex-wrap items-center gap-2 border-t border-dashed border-indigo-200 pt-4">
            <span className="mr-1 text-xs font-semibold text-indigo-900/80">Period</span>
            {DATE_PRESETS.map((p) => (
              <button
                key={p.id}
                type="button"
                onClick={() => applyDatePreset(p.id)}
                className={cn(
                  "rounded-full border px-3 py-1.5 text-xs font-medium transition-colors",
                  activeDatePreset === p.id
                    ? "border-indigo-600 bg-indigo-600 text-white shadow-sm"
                    : "border-indigo-200 bg-white text-slate-600 hover:border-indigo-300 hover:text-indigo-700",
                )}
              >
                {p.label}
              </button>
            ))}
            <Popover>
              <PopoverTrigger asChild>
                <button
                  type="button"
                  className={cn(
                    "inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs font-medium transition-colors",
                    activeDatePreset === null
                      ? "border-indigo-600 bg-indigo-600 text-white shadow-sm"
                      : "border-indigo-200 bg-white text-slate-600 hover:border-indigo-300 hover:text-indigo-700",
                  )}
                >
                  <CalendarIcon className="h-3 w-3" />
                  {activeDatePreset === null && (filterStart || filterEnd)
                    ? `${filterStart ? format(filterStart, "dd MMM yy") : "…"} – ${filterEnd ? format(filterEnd, "dd MMM yy") : "…"}`
                    : "Custom"}
                </button>
              </PopoverTrigger>
              <PopoverContent className="w-auto p-0" align="start">
                <CalendarComponent
                  mode="range"
                  numberOfMonths={2}
                  defaultMonth={filterStart}
                  selected={{ from: filterStart, to: filterEnd }}
                  onSelect={(r) => {
                    setFilterStart(r?.from);
                    setFilterEnd(r?.to ?? r?.from);
                    setPage(1);
                  }}
                />
              </PopoverContent>
            </Popover>
          </div>

          <div className="grid grid-cols-1 gap-x-3 gap-y-4 border-t border-dashed border-indigo-200 pt-4 md:grid-cols-2 xl:grid-cols-3">
            <div className="space-y-1.5 md:col-span-2 xl:col-span-1">
              <Label className="text-xs font-semibold text-indigo-900/80">Search</Label>
              <div className="relative">
                <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                <Input
                  placeholder="Product, ref, branch, carrier…"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  className="h-10 border-indigo-200/80 bg-white pl-9 text-sm shadow-sm"
                />
              </div>
            </div>
            <div className="space-y-1.5">
              <Label className="text-xs font-semibold text-indigo-900/80">From</Label>
              <Select
                value={filterFrom}
                onValueChange={(v) => {
                  setToReceiveMode(false);
                  setFilterFrom(v);
                  setPage(1);
                }}
              >
                <SelectTrigger className="h-10 border-indigo-200/80 bg-white text-sm shadow-sm">
                  <SelectValue placeholder="Any source" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">Any source</SelectItem>
                  {branches.map((b) => (
                    <SelectItem key={b.id} value={b.id}>
                      {b.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1.5">
              <Label className="text-xs font-semibold text-indigo-900/80">To</Label>
              <Select
                value={filterTo}
                onValueChange={(v) => {
                  setToReceiveMode(false);
                  setFilterTo(v);
                  setPage(1);
                }}
              >
                <SelectTrigger className="h-10 border-indigo-200/80 bg-white text-sm shadow-sm">
                  <SelectValue placeholder="Any destination" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">Any destination</SelectItem>
                  {branches.map((b) => (
                    <SelectItem key={b.id} value={b.id}>
                      {b.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </div>
        </div>
      </div>

      <Card className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 px-5 py-4">
          <div className="flex min-w-0 items-center gap-3">
            <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-slate-100 text-slate-600">
              <ArrowRightLeft className="h-4 w-4" />
            </span>
            <div className="min-w-0">
              <h2 className="text-base font-semibold tracking-tight text-slate-900">Transfer history</h2>
              <p className="truncate text-xs text-slate-500">
                Created transfers leave immediately · Receive adds stock at destination
              </p>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <div className="inline-flex items-center rounded-lg border border-slate-200 bg-white shadow-sm">
              <Select
                value={sortBy}
                onValueChange={(v) => {
                  const next = v as TransferSortBy;
                  setSortBy(next);
                  setSortDir(SORT_OPTIONS.find((o) => o.id === next)?.defaultDir ?? "desc");
                  setPage(1);
                }}
              >
                <SelectTrigger className="h-9 w-[150px] border-0 text-xs text-black shadow-none focus:ring-0">
                  <span className="mr-1 text-slate-400">Sort:</span>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {SORT_OPTIONS.map((o) => (
                    <SelectItem key={o.id} value={o.id} className="text-sm">
                      {o.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <button
                type="button"
                title="Switch ascending / descending"
                onClick={() => {
                  setSortDir((d) => (d === "asc" ? "desc" : "asc"));
                  setPage(1);
                }}
                className="inline-flex h-9 items-center gap-1.5 border-l border-slate-200 px-2.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
              >
                {sortDir === "asc" ? (
                  <ArrowUpNarrowWide className="h-3.5 w-3.5" />
                ) : (
                  <ArrowDownWideNarrow className="h-3.5 w-3.5" />
                )}
                {SORT_OPTIONS.find((o) => o.id === sortBy)?.dirLabels[sortDir]}
              </button>
            </div>
            <div className="inline-flex rounded-lg border border-slate-200 bg-white p-0.5 shadow-sm">
              {(
                [
                  { id: "table", label: "Table", icon: List },
                  { id: "grid", label: "Grid", icon: LayoutGrid },
                ] as const
              ).map((opt) => {
                const Icon = opt.icon;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => setViewMode(opt.id)}
                    className={cn(
                      "inline-flex h-8 items-center gap-1.5 rounded-md px-2.5 text-xs font-medium transition-colors",
                      viewMode === opt.id ? "bg-slate-900 text-white" : "text-slate-600 hover:bg-slate-50",
                    )}
                  >
                    <Icon className="h-3.5 w-3.5" />
                    {opt.label}
                  </button>
                );
              })}
            </div>
          </div>
        </div>
        <CardContent className="p-0 relative">
          {loading && transfers.length === 0 ? (
            <div className="flex flex-col items-center justify-center py-16 px-6">
              <Loader2 className="h-8 w-8 animate-spin text-gray-400" />
              <p className="text-sm text-gray-500 mt-3">Loading transfers...</p>
            </div>
          ) : filteredRows.length === 0 ? (
            <div className="flex flex-col items-center justify-center py-16 px-6 text-center">
              <Package className="h-8 w-8 text-gray-300 mb-3" />
              <p className="text-sm font-medium text-gray-900">No transfers found</p>
              <p className="text-xs text-gray-500 mt-1">
                {hasActiveFilters
                  ? "Try clearing filters or adjusting your search."
                  : "Create a transfer to move stock between branches."}
              </p>
              {hasActiveFilters ? (
                <Button
                  variant="outline"
                  size="sm"
                  className="mt-4 h-8 border-rose-200 bg-rose-50 text-rose-700 hover:bg-rose-100 hover:text-rose-800"
                  onClick={clearFilters}
                >
                  <X className="mr-1 h-3.5 w-3.5" /> Clear filters
                </Button>
              ) : (
                (!readOnly ? <Button size="sm" className="mt-4 h-8 bg-blue-600 text-white hover:bg-blue-700" onClick={() => setDialogOpen(true)}>
                  <Plus className="mr-1 h-3.5 w-3.5" /> New transfer
                </Button> : null)
              )}
            </div>
          ) : (
            <>
              {loading ? (
                <div className="absolute inset-0 z-50 flex items-center justify-center bg-white/70">
                  <Loader2 className="h-6 w-6 animate-spin text-gray-500" />
                </div>
              ) : null}

              {viewMode === "table" ? (
                <div className="overflow-x-auto">
                  <Table>
                    <TableHeader>
                      <TableRow className="bg-slate-50/90 hover:bg-slate-50/90 [&>th]:h-11 [&>th]:text-[11px] [&>th]:font-semibold [&>th]:uppercase [&>th]:tracking-wider [&>th]:text-slate-500">
                        <TableHead className="pl-5 pr-3">Date</TableHead>
                        <TableHead className="px-3">Product</TableHead>
                        <TableHead className="px-3">Route</TableHead>
                        <TableHead className="px-3 text-right">Qty</TableHead>
                        <TableHead className="px-3">Status</TableHead>
                        <TableHead className="min-w-[200px] pl-3 pr-5 text-right">Actions</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {filteredRows.map((t) => {
                        const ts = new Date(t.transfer_date);
                        return (
                          <TableRow
                            key={t.id}
                            className="cursor-pointer border-slate-100 hover:bg-slate-50/80"
                            onClick={() => openDetail(t)}
                          >
                            <TableCell className="whitespace-nowrap py-3.5 pl-5 pr-3 text-sm text-slate-700">
                              <div className="font-medium text-slate-900">
                                {format(ts, "dd MMM yyyy")}
                              </div>
                              <div className="mt-0.5 text-[11px] tabular-nums text-slate-400">
                                {format(ts, "hh:mm a")}
                              </div>
                            </TableCell>
                            <TableCell className="max-w-[240px] px-3 py-3.5">
                              <p className="text-sm font-semibold leading-snug text-slate-900 line-clamp-2">
                                {t.product?.name || "—"}
                              </p>
                              <p className="mt-1 truncate font-mono text-[11px] text-slate-400" title={t.reference_no || t.product?.sku || undefined}>
                                {t.reference_no || t.product?.sku || "—"}
                              </p>
                            </TableCell>
                            <TableCell className="min-w-[180px] px-3 py-3.5">
                              <div className="flex flex-col gap-1 text-sm">
                                <span className="truncate text-slate-600" title={t.from_branch?.name || undefined}>
                                  <span className="mr-1.5 text-[10px] font-semibold uppercase tracking-wide text-slate-400">From</span>
                                  {t.from_branch?.name || "—"}
                                </span>
                                <span className="truncate font-medium text-slate-900" title={t.to_branch?.name || undefined}>
                                  <span className="mr-1.5 text-[10px] font-semibold uppercase tracking-wide text-blue-500">To</span>
                                  {t.to_branch?.name || "—"}
                                </span>
                              </div>
                            </TableCell>
                            <TableCell className="px-3 py-3.5 text-right text-sm font-semibold tabular-nums text-slate-900">
                              {formatQty(Number(t.quantity) || 0)}
                            </TableCell>
                            <TableCell className="px-3 py-3.5">
                              <StatusPill status={t.status} />
                            </TableCell>
                            <TableCell className="py-3.5 pl-3 pr-5">
                              {statusActions(t, "table")}
                            </TableCell>
                          </TableRow>
                        );
                      })}
                    </TableBody>
                  </Table>
                </div>
              ) : (
                <div className="grid grid-cols-1 gap-4 p-4 sm:grid-cols-2 xl:grid-cols-3">
                  {filteredRows.map((t) => {
                    const ts = new Date(t.transfer_date);
                    const metaBits = [
                      t.reason ? { label: "Reason", value: t.reason } : null,
                      t.carrier_name ? { label: "Carrier", value: t.carrier_name } : null,
                      t.vehicle_no ? { label: "Vehicle", value: t.vehicle_no } : null,
                    ].filter(Boolean) as { label: string; value: string }[];
                    return (
                      <article
                        key={t.id}
                        className="group flex cursor-pointer flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm transition-all hover:border-slate-300 hover:shadow-md"
                        onClick={() => openDetail(t)}
                      >
                        <div className="flex items-start justify-between gap-3 border-b border-slate-100 bg-slate-50/70 px-4 py-3.5">
                          <div className="min-w-0 space-y-2">
                            <StatusPill status={t.status} />
                            <p className="text-[11px] tabular-nums text-slate-500">
                              {format(ts, "dd MMM yyyy · hh:mm a")}
                            </p>
                          </div>
                          <div className="shrink-0 text-right">
                            <p className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">Qty</p>
                            <p className="mt-0.5 text-xl font-bold tabular-nums text-slate-900">
                              {formatQty(Number(t.quantity) || 0)}
                            </p>
                          </div>
                        </div>

                        <div className="flex flex-1 flex-col gap-3.5 px-4 py-4">
                          <div className="min-w-0">
                            <h3 className="text-[15px] font-semibold leading-snug text-slate-900 line-clamp-2">
                              {t.product?.name || "Transfer"}
                            </h3>
                            {(t.reference_no || t.product?.sku) ? (
                              <p className="mt-1 break-all font-mono text-[11px] leading-relaxed text-slate-400">
                                {t.reference_no ? `Ref ${t.reference_no}` : `SKU ${t.product?.sku}`}
                              </p>
                            ) : null}
                          </div>

                          <div className="grid grid-cols-[1fr_auto_1fr] items-center gap-2 rounded-xl border border-slate-100 bg-slate-50/80 px-3 py-2.5">
                            <div className="min-w-0">
                              <p className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">From</p>
                              <p className="mt-0.5 truncate text-xs font-medium text-slate-700" title={t.from_branch?.name || undefined}>
                                {t.from_branch?.name || "—"}
                              </p>
                            </div>
                            <ArrowRight className="h-3.5 w-3.5 shrink-0 text-slate-300" />
                            <div className="min-w-0 text-right">
                              <p className="text-[10px] font-semibold uppercase tracking-wide text-blue-500">To</p>
                              <p className="mt-0.5 truncate text-xs font-semibold text-slate-900" title={t.to_branch?.name || undefined}>
                                {t.to_branch?.name || "—"}
                              </p>
                            </div>
                          </div>

                          {metaBits.length > 0 ? (
                            <div
                              className={cn(
                                "grid gap-3 rounded-xl border border-slate-100 bg-white px-3 py-2.5",
                                metaBits.length === 1 && "grid-cols-1",
                                metaBits.length === 2 && "grid-cols-2",
                                metaBits.length >= 3 && "grid-cols-3",
                              )}
                            >
                              {metaBits.map((m) => (
                                <div key={m.label} className="min-w-0">
                                  <p className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">{m.label}</p>
                                  <p className="mt-1 text-xs font-medium leading-snug text-slate-700 line-clamp-2" title={m.value}>
                                    {m.value}
                                  </p>
                                </div>
                              ))}
                            </div>
                          ) : null}

                          <div className="mt-auto border-t border-slate-100 pt-3">
                            {statusActions(t, "card")}
                          </div>
                        </div>
                      </article>
                    );
                  })}
                </div>
              )}
            </>
          )}
        </CardContent>

        {total > 0 ? (
          <div className="flex flex-col gap-3 border-t border-slate-100 bg-slate-50/50 px-5 py-3 text-sm text-slate-600 lg:flex-row lg:items-center lg:justify-between">
            <div className="flex flex-wrap items-center gap-3">
              <p className="tabular-nums">
                Showing{" "}
                <span className="font-medium text-slate-900">
                  {((page - 1) * pageSize + 1).toLocaleString()}–{Math.min(page * pageSize, total).toLocaleString()}
                </span>{" "}
                of <span className="font-medium text-slate-900">{total.toLocaleString()}</span>
              </p>
              <div className="flex items-center gap-1.5">
                <span className="text-xs text-slate-500">Rows</span>
                <Select
                  value={String(pageSize)}
                  onValueChange={(v) => {
                    setPageSize(Number(v));
                    setPage(1);
                  }}
                >
                  <SelectTrigger className="h-8 w-[72px] bg-white text-sm">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {[20, 50, 100].map((n) => (
                      <SelectItem key={n} value={String(n)}>
                        {n}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            </div>
            <div className="flex items-center gap-1">
              <Button variant="outline" size="sm" className="h-8 bg-white px-2.5" onClick={() => setPage(1)} disabled={page === 1 || loading}>
                First
              </Button>
              <Button variant="outline" size="sm" className="h-8 bg-white px-2.5" onClick={() => setPage(Math.max(1, page - 1))} disabled={page === 1 || loading}>
                Prev
              </Button>
              <span className="px-2 text-xs tabular-nums">
                Page {page} of {Math.max(1, totalPages)}
              </span>
              <Button variant="outline" size="sm" className="h-8 bg-white px-2.5" onClick={() => setPage(Math.min(totalPages, page + 1))} disabled={page >= totalPages || loading}>
                Next
              </Button>
              <Button variant="outline" size="sm" className="h-8 bg-white px-2.5" onClick={() => setPage(totalPages)} disabled={page >= totalPages || loading}>
                Last
              </Button>
            </div>
          </div>
        ) : null}
      </Card>

      {/* Detail dialog */}
      <DetailSheet open={detailOpen} onOpenChange={setDetailOpen} size="md">
        <DetailSheetHeader
          title="Transfer detail"
          subtitle={detailRow?.reference_no || "Movement record"}
        />
        <DetailSheetBody>
          {detailLoading && !detailRow ? (
            <div className="flex justify-center py-10">
              <Loader2 className="h-6 w-6 animate-spin text-gray-400" />
            </div>
          ) : detailRow ? (
            <div className="space-y-4 text-sm">
              <div className="flex flex-wrap items-center gap-2">
                <StatusPill status={detailRow.status} />
                <span className="text-xs text-gray-500">
                  {new Date(detailRow.transfer_date).toLocaleString()}
                </span>
              </div>

              <div className="rounded-lg border border-gray-100 bg-gray-50/80 p-3 space-y-2">
                <p className="font-semibold text-gray-900">
                  {detailRow.product?.name || "—"}
                </p>
                {detailRow.product?.sku ? (
                  <p className="text-xs font-mono text-gray-500">
                    {detailRow.product.sku}
                  </p>
                ) : null}
                <div className="flex items-center gap-2 text-sm text-gray-700 pt-1">
                  <span>{detailRow.from_branch?.name || "—"}</span>
                  <ArrowRight className="h-3.5 w-3.5 text-gray-400" />
                  <span>{detailRow.to_branch?.name || "—"}</span>
                </div>
              </div>

              <div className="grid grid-cols-3 gap-2 text-center">
                <div className="rounded-lg border border-gray-100 p-2.5">
                  <p className="text-[10px] uppercase text-gray-400">Qty</p>
                  <p className="text-base font-bold tabular-nums mt-0.5">
                    {formatQty(Number(detailRow.quantity) || 0)}
                  </p>
                </div>
                <div className="rounded-lg border border-gray-100 p-2.5">
                  <p className="text-[10px] uppercase text-gray-400">Reason</p>
                  <p className="text-xs font-medium mt-1 line-clamp-2">
                    {detailRow.reason || "—"}
                  </p>
                </div>
                <div className="rounded-lg border border-gray-100 p-2.5">
                  <p className="text-[10px] uppercase text-gray-400">Carrier</p>
                  <p className="text-xs font-medium mt-1 line-clamp-2">
                    {detailRow.carrier_name || "—"}
                  </p>
                </div>
              </div>

              {detailRow.notes ? (
                <p className="text-xs text-gray-600 leading-relaxed">
                  {detailRow.notes}
                </p>
              ) : null}

              <div className="flex flex-wrap gap-2 pt-1">
                {statusActions(detailRow, "detail")}
              </div>
            </div>
          ) : null}
        </DetailSheetBody>
        <DetailSheetFooter>
          <Button variant="outline" onClick={() => setDetailOpen(false)}>
            Close
          </Button>
        </DetailSheetFooter>
      </DetailSheet>

      {/* Edit quantity (in-transit only) */}
      {editTarget ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4" role="dialog" aria-modal="true">
          <div className="w-full max-w-md rounded-xl border border-slate-200 bg-white p-5 shadow-xl">
            <div className="flex items-start gap-3">
              <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-amber-50 text-amber-700">
                <Pencil className="h-5 w-5" />
              </span>
              <div className="min-w-0 flex-1">
                <h3 className="text-base font-semibold text-slate-900">Edit transfer quantity</h3>
                <p className="mt-1 text-sm text-slate-600">
                  Correct the qty if it was entered wrong. Source stock updates by the difference (works on sender or receiver before Receive).
                </p>
                <p className="mt-2 truncate text-sm font-medium text-slate-900">
                  {editTarget.product?.name || "Product"}
                </p>
                <p className="text-xs text-slate-500">
                  {editTarget.from_branch?.name || "—"} → {editTarget.to_branch?.name || "—"}
                  {editTarget.reference_no ? ` · ${editTarget.reference_no}` : ""}
                </p>
                <div className="mt-4 space-y-3">
                  <div className="space-y-1.5">
                    <Label htmlFor="edit-transfer-qty">Quantity</Label>
                    <Input
                      id="edit-transfer-qty"
                      type="number"
                      min="0.001"
                      step="any"
                      inputMode="decimal"
                      value={editQty}
                      onChange={(e) => setEditQty(e.target.value)}
                      className="h-10 tabular-nums"
                      autoFocus
                    />
                    <p className="text-[11px] text-slate-500">
                      Current: {formatQty(Number(editTarget.quantity) || 0)}
                    </p>
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="edit-transfer-notes">Notes (optional)</Label>
                    <Textarea
                      id="edit-transfer-notes"
                      value={editNotes}
                      onChange={(e) => setEditNotes(e.target.value)}
                      rows={2}
                      placeholder="Why was qty corrected?"
                      className="resize-none text-sm"
                    />
                  </div>
                </div>
              </div>
            </div>
            <div className="mt-5 flex justify-end gap-2">
              <Button
                type="button"
                variant="outline"
                disabled={editSaving}
                onClick={() => setEditTarget(null)}
              >
                Cancel
              </Button>
              <Button
                type="button"
                className="bg-amber-600 text-white hover:bg-amber-700"
                disabled={editSaving}
                onClick={() => void saveEditTransfer()}
              >
                {editSaving ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : null}
                Save quantity
              </Button>
            </div>
          </div>
        </div>
      ) : null}

      {/* Cancel / Not received confirmation */}
      {cancelTarget ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4" role="dialog" aria-modal="true">
          <div className="w-full max-w-md rounded-xl border border-slate-200 bg-white p-5 shadow-xl">
            <div className="flex items-start gap-3">
              <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-rose-50 text-rose-600">
                <X className="h-5 w-5" />
              </span>
              <div className="min-w-0">
                <h3 className="text-base font-semibold text-slate-900">
                  {cancelMode === "reject" ? "Mark as not received?" : "Cancel this transfer?"}
                </h3>
                <p className="mt-1 text-sm text-slate-600">
                  {cancelMode === "reject" ? (
                    <>
                      You did not get this stock.{" "}
                      <span className="font-medium text-slate-900">{formatQty(Number(cancelTarget.quantity) || 0)}</span> ×{" "}
                      {cancelTarget.product?.name || "product"} will go back to{" "}
                      <span className="font-medium text-slate-900">{cancelTarget.from_branch?.name || "the source branch"}</span>.
                    </>
                  ) : (
                    <>
                      <span className="font-medium text-slate-900">{formatQty(Number(cancelTarget.quantity) || 0)}</span> ×{" "}
                      {cancelTarget.product?.name || "product"} will be returned to{" "}
                      <span className="font-medium text-slate-900">{cancelTarget.from_branch?.name || "the source branch"}</span>. This can&apos;t be undone.
                    </>
                  )}
                </p>
              </div>
            </div>
            <div className="mt-5 flex justify-end gap-2">
              <Button
                variant="outline"
                onClick={() => {
                  setCancelTarget(null);
                  setCancelMode("cancel");
                }}
                disabled={statusBusyId === cancelTarget.id}
              >
                Keep transfer
              </Button>
              <Button
                className="bg-rose-600 text-white hover:bg-rose-700"
                disabled={statusBusyId === cancelTarget.id}
                onClick={async () => {
                  const target = cancelTarget;
                  await updateStatus(target.id, "CANCELLED");
                  setCancelTarget(null);
                  setCancelMode("cancel");
                }}
              >
                {statusBusyId === cancelTarget.id ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : null}
                {cancelMode === "reject" ? "Not received" : "Cancel transfer"}
              </Button>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}