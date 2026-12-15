"use client";

import { useEffect, useMemo, useState } from "react";
import {
  format,
  startOfMonth,
  endOfMonth,
  startOfWeek,
  subDays,
  subMonths,
} from "date-fns";
import * as XLSX from "xlsx";
import { toast } from "sonner";
import {
  CalendarIcon,
  FileSpreadsheet,
  FileText,
  Loader2,
} from "lucide-react";
import apiClient from "@/lib/apiClient";
import { API_BASE } from "@/config/constants";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Calendar as CalendarComponent } from "@/components/ui/calendar";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { SearchableSelect } from "@/components/ui/searchable-select";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  downloadBrandedPdf,
  formatQty,
} from "@/components/inventory/stock-ops/export-utils";

type Period =
  | "today"
  | "yesterday"
  | "week"
  | "month"
  | "last_month"
  | "day"
  | "range"
  | "all";

type StatusFilter = "all" | "PENDING" | "DISPATCHED" | "RECEIVED" | "CANCELLED";

const PERIODS: { id: Period; label: string }[] = [
  { id: "today", label: "Today" },
  { id: "yesterday", label: "Yesterday" },
  { id: "week", label: "This week" },
  { id: "month", label: "This month" },
  { id: "last_month", label: "Last month" },
  { id: "day", label: "Specific date" },
  { id: "range", label: "Date range" },
  { id: "all", label: "All time" },
];

const STATUS_OPTIONS: { id: StatusFilter; label: string }[] = [
  { id: "all", label: "All statuses" },
  { id: "DISPATCHED", label: "In transit" },
  { id: "RECEIVED", label: "Received" },
  { id: "PENDING", label: "Pending" },
  { id: "CANCELLED", label: "Cancelled" },
];

type TransferExportRow = {
  id: string;
  /** Same on every product of one transfer. */
  bill_no: string;
  transfer_date: string;
  quantity: string | number;
  status: string;
  reason?: string | null;
  carrier_name?: string | null;
  vehicle_no?: string | null;
  notes?: string | null;
  product?: { name?: string; sku?: string } | null;
  from_branch?: { name?: string } | null;
  to_branch?: { name?: string } | null;
};

function startOfDay(d: Date) {
  const x = new Date(d);
  x.setHours(0, 0, 0, 0);
  return x;
}

function endOfDay(d: Date) {
  const x = new Date(d);
  x.setHours(23, 59, 59, 999);
  return x;
}

function toDateParam(d: Date) {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

function dayKey(iso: string) {
  return format(new Date(iso), "yyyy-MM-dd");
}

function resolvePeriod(
  period: Period,
  day?: Date,
  from?: Date,
  to?: Date,
): { start?: Date; end?: Date; label: string } {
  const now = new Date();
  switch (period) {
    case "today":
      return { start: startOfDay(now), end: endOfDay(now), label: format(now, "EEEE, dd MMM yyyy") };
    case "yesterday": {
      const y = subDays(now, 1);
      return { start: startOfDay(y), end: endOfDay(y), label: format(y, "EEEE, dd MMM yyyy") };
    }
    case "week": {
      const s = startOfWeek(now, { weekStartsOn: 1 });
      return {
        start: startOfDay(s),
        end: endOfDay(now),
        label: `${format(s, "dd MMM")} – ${format(now, "dd MMM yyyy")}`,
      };
    }
    case "month":
      return { start: startOfMonth(now), end: endOfDay(now), label: format(now, "MMMM yyyy") };
    case "last_month": {
      const m = subMonths(now, 1);
      return { start: startOfMonth(m), end: endOfMonth(m), label: format(m, "MMMM yyyy") };
    }
    case "day":
      return day
        ? { start: startOfDay(day), end: endOfDay(day), label: format(day, "EEEE, dd MMM yyyy") }
        : { label: "Pick a date" };
    case "range":
      if (!from && !to) return { label: "Pick dates" };
      return {
        start: from ? startOfDay(from) : undefined,
        end: to ? endOfDay(to) : undefined,
        label: `${from ? format(from, "dd MMM yyyy") : "Start"} – ${to ? format(to, "dd MMM yyyy") : "Today"}`,
      };
    default:
      return { label: "All time" };
  }
}

function initialPeriod(
  start?: Date,
  end?: Date,
): { period: Period; day?: Date; from?: Date; to?: Date } {
  if (!start && !end) return { period: "month" };
  if (start && end && dayKey(start.toISOString()) === dayKey(end.toISOString())) {
    return { period: "day", day: start };
  }
  return { period: "range", from: start, to: end };
}

function DateButton({
  value,
  onChange,
  placeholder,
}: {
  value?: Date;
  onChange: (d?: Date) => void;
  placeholder: string;
}) {
  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button variant="outline" className="h-10 w-full justify-start bg-white text-left text-sm font-normal">
          <CalendarIcon className="mr-2 h-4 w-4 text-slate-500" />
          {value ? format(value, "dd MMM yyyy") : <span className="text-slate-400">{placeholder}</span>}
        </Button>
      </PopoverTrigger>
      <PopoverContent className="w-auto p-0" align="start">
        <CalendarComponent mode="single" selected={value} onSelect={onChange} initialFocus />
      </PopoverContent>
    </Popover>
  );
}

export function TransferExportDialog({
  open,
  onOpenChange,
  branches,
  initial,
  logoDataUri,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  branches: { id: string; name: string }[];
  initial: {
    fromBranchId: string;
    toBranchId: string;
    status: string;
    start?: Date;
    end?: Date;
    search: string;
  };
  logoDataUri?: string;
}) {
  const [period, setPeriod] = useState<Period>("month");
  const [day, setDay] = useState<Date | undefined>();
  const [from, setFrom] = useState<Date | undefined>();
  const [to, setTo] = useState<Date | undefined>();
  const [fromBranchId, setFromBranchId] = useState("all");
  const [toBranchId, setToBranchId] = useState("all");
  const [status, setStatus] = useState<StatusFilter>("all");
  const [search, setSearch] = useState("");

  const [rows, setRows] = useState<TransferExportRow[] | null>(null);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState<"pdf" | "excel" | null>(null);

  useEffect(() => {
    if (!open) return;
    const p = initialPeriod(initial.start, initial.end);
    setPeriod(p.period);
    setDay(p.day);
    setFrom(p.from);
    setTo(p.to);
    setFromBranchId(initial.fromBranchId || "all");
    setToBranchId(initial.toBranchId || "all");
    setStatus(
      (["PENDING", "DISPATCHED", "RECEIVED", "CANCELLED"].includes(initial.status)
        ? initial.status
        : "all") as StatusFilter,
    );
    setSearch(initial.search || "");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const range = useMemo(() => resolvePeriod(period, day, from, to), [period, day, from, to]);
  const needsDate = (period === "day" && !day) || (period === "range" && !from && !to);

  useEffect(() => {
    if (!open || needsDate) {
      setRows(null);
      setLoading(false);
      return;
    }
    let cancelled = false;
    setLoading(true);
    const t = setTimeout(async () => {
      try {
        const params: Record<string, string | number> = {
          page: 1,
          limit: 5000,
          // Opt out of header branch auto-scope — dialog has its own From/To.
          branchId: "",
        };
        if (fromBranchId !== "all") params.fromBranchId = fromBranchId;
        if (toBranchId !== "all") params.toBranchId = toBranchId;
        if (status !== "all") params.status = status;
        if (search) params.search = search;
        if (range.start) params.startDate = toDateParam(range.start);
        if (range.end) params.endDate = toDateParam(range.end);
        const res = await apiClient.get(`${API_BASE}/transfers`, { params });
        if (cancelled) return;
        setRows((res.data?.data || []) as TransferExportRow[]);
      } catch (e: any) {
        if (!cancelled) {
          setRows(null);
          toast.error(e?.response?.data?.message || "Failed to load transfers for export");
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    }, 250);
    return () => {
      cancelled = true;
      clearTimeout(t);
    };
  }, [
    open,
    needsDate,
    fromBranchId,
    toBranchId,
    status,
    search,
    range.start?.getTime(),
    range.end?.getTime(),
  ]);

  const totals = useMemo(() => {
    const list = rows ?? [];
    const open = (r: TransferExportRow) => r.status === "DISPATCHED" || r.status === "PENDING";
    const bills = (match: TransferExportRow[]) => new Set(match.map((r) => r.bill_no));
    const inTransit = bills(list.filter(open));
    return {
      transfers: bills(list).size,
      products: list.length,
      qty: list.reduce((s, r) => s + (Number(r.quantity) || 0), 0),
      inTransit: inTransit.size,
      // Partly received transfers are still in transit, as in the list.
      received: [...bills(list.filter((r) => r.status === "RECEIVED"))].filter((b) => !inTransit.has(b)).length,
    };
  }, [rows]);

  const downloadExcel = () => {
    if (!rows?.length) return;
    setBusy("excel");
    try {
      const sheet = rows.map((t) => ({
        Date: t.transfer_date ? new Date(t.transfer_date).toLocaleString() : "",
        Transfer: t.bill_no,
        Product: t.product?.name || "",
        SKU: t.product?.sku || "",
        From: t.from_branch?.name || "",
        To: t.to_branch?.name || "",
        Qty: Number(t.quantity) || 0,
        Status: t.status || "",
        Reason: t.reason || "",
        Carrier: t.carrier_name || "",
        Vehicle: t.vehicle_no || "",
        Notes: t.notes || "",
      }));
      const wb = XLSX.utils.book_new();
      const ws = XLSX.utils.json_to_sheet(sheet);
      XLSX.utils.book_append_sheet(wb, ws, "Transfers");
      XLSX.writeFile(wb, `transfers-${Date.now()}.xlsx`);
      toast.success("Excel downloaded");
    } catch {
      toast.error("Failed to create Excel");
    } finally {
      setBusy(null);
    }
  };

  const downloadPdf = async () => {
    if (!rows?.length) return;
    setBusy("pdf");
    try {
      await downloadBrandedPdf({
        filename: `transfers-${Date.now()}.pdf`,
        title: "Stock Transfers",
        subtitle: range.label || "Filtered transfers",
        logoDataUri,
        summary: [
          { label: "Transfers", value: totals.transfers.toLocaleString() },
          { label: "Product lines", value: totals.products.toLocaleString() },
          { label: "Quantity", value: formatQty(totals.qty) },
          { label: "In transit", value: String(totals.inTransit) },
          { label: "Received", value: String(totals.received) },
        ],
        columns: [
          { header: "Date", width: 1.1 },
          { header: "Product", width: 2 },
          { header: "From", width: 1.3 },
          { header: "To", width: 1.3 },
          { header: "Qty", align: "right", width: 0.7 },
          { header: "Status", width: 1.1 },
        ],
        rows: rows.map((t) => [
          t.transfer_date ? new Date(t.transfer_date).toLocaleDateString() : "",
          t.product?.name || "",
          t.from_branch?.name || "",
          t.to_branch?.name || "",
          formatQty(Number(t.quantity) || 0),
          t.status || "",
        ]),
      });
      toast.success("PDF downloaded");
    } catch {
      toast.error("Failed to create PDF");
    } finally {
      setBusy(null);
    }
  };

  const ready = !!rows && !loading && !needsDate;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[92vh] max-w-2xl overflow-y-auto text-black">
        <DialogHeader>
          <DialogTitle>Export Transfers</DialogTitle>
          <DialogDescription>
            Choose the period and filters. All matching transfers are included, not just the page on screen.
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-5">
          <div className="space-y-2">
            <Label className="text-xs font-semibold uppercase tracking-wide text-slate-500">Period</Label>
            <div className="flex flex-wrap gap-2">
              {PERIODS.map((p) => (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => setPeriod(p.id)}
                  className={cn(
                    "rounded-full border px-3 py-1.5 text-sm transition-colors",
                    period === p.id
                      ? "border-blue-600 bg-blue-600 text-white"
                      : "border-slate-200 bg-white text-slate-700 hover:bg-slate-50",
                  )}
                >
                  {p.label}
                </button>
              ))}
            </div>
            {period === "day" ? (
              <div className="max-w-xs pt-1">
                <DateButton value={day} onChange={setDay} placeholder="Choose date" />
              </div>
            ) : null}
            {period === "range" ? (
              <div className="grid grid-cols-2 gap-3 pt-1">
                <DateButton value={from} onChange={setFrom} placeholder="From" />
                <DateButton value={to} onChange={setTo} placeholder="To" />
              </div>
            ) : null}
            <p className="text-xs text-slate-500">{range.label}</p>
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label className="text-xs font-semibold uppercase tracking-wide text-slate-500">From branch</Label>
              <SearchableSelect
                value={fromBranchId}
                onValueChange={setFromBranchId}
                options={[
                  { value: "all", label: "Any source" },
                  ...branches.map((b) => ({ value: b.id, label: b.name })),
                ]}
                placeholder="Any source"
              />
            </div>
            <div className="space-y-1.5">
              <Label className="text-xs font-semibold uppercase tracking-wide text-slate-500">To branch</Label>
              <SearchableSelect
                value={toBranchId}
                onValueChange={setToBranchId}
                options={[
                  { value: "all", label: "Any destination" },
                  ...branches.map((b) => ({ value: b.id, label: b.name })),
                ]}
                placeholder="Any destination"
              />
            </div>
            <div className="space-y-1.5 sm:col-span-2">
              <Label className="text-xs font-semibold uppercase tracking-wide text-slate-500">Status</Label>
              <Select value={status} onValueChange={(v) => setStatus(v as StatusFilter)}>
                <SelectTrigger className="h-10 bg-white">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {STATUS_OPTIONS.map((s) => (
                    <SelectItem key={s.id} value={s.id}>
                      {s.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </div>

          {search ? (
            <div className="flex items-center justify-between rounded-md bg-slate-50 px-3 py-2 text-xs text-slate-600">
              <span>Only rows matching search &ldquo;{search}&rdquo;</span>
              <button
                type="button"
                className="font-medium text-blue-700 hover:underline"
                onClick={() => setSearch("")}
              >
                Include everything
              </button>
            </div>
          ) : null}

          <div
            aria-busy={loading}
            className="relative grid grid-cols-2 gap-px overflow-hidden rounded-lg border border-slate-200 bg-slate-200 sm:grid-cols-4"
          >
            {[
              ["Transfers", totals.transfers.toLocaleString()],
              ["Quantity", formatQty(totals.qty)],
              ["In transit", totals.inTransit.toLocaleString()],
              ["Received", totals.received.toLocaleString()],
            ].map(([label, value]) => (
              <div key={label} className="min-w-0 bg-white px-3 py-2.5">
                <div className="truncate text-[11px] font-medium uppercase tracking-wide text-slate-500">
                  {label}
                </div>
                <div className="mt-1 flex h-6 items-center truncate text-base font-semibold tabular-nums text-slate-900">
                  {loading ? (
                    <span className="h-4 w-16 animate-pulse rounded bg-slate-200" />
                  ) : needsDate || !rows ? (
                    <span className="text-slate-400">—</span>
                  ) : (
                    value
                  )}
                </div>
              </div>
            ))}
          </div>
          <p className="-mt-3 flex h-4 items-center gap-1.5 text-xs text-slate-500">
            {loading ? (
              <>
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
                Loading transfers for this period…
              </>
            ) : needsDate ? (
              "Pick a date to see the totals."
            ) : rows && rows.length === 0 ? (
              "No transfers found for these options."
            ) : null}
          </p>
        </div>

        <DialogFooter className="gap-2 sm:gap-2">
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            Close
          </Button>
          <Button
            variant="outline"
            disabled={!ready || totals.transfers === 0 || busy !== null}
            onClick={downloadExcel}
          >
            {busy === "excel" ? (
              <Loader2 className="mr-2 h-4 w-4 animate-spin" />
            ) : (
              <FileSpreadsheet className="mr-2 h-4 w-4 text-emerald-600" />
            )}
            Excel
          </Button>
          <Button
            className="bg-blue-600 text-white hover:bg-blue-700"
            disabled={!ready || totals.transfers === 0 || busy !== null}
            onClick={() => void downloadPdf()}
          >
            {busy === "pdf" ? (
              <Loader2 className="mr-2 h-4 w-4 animate-spin" />
            ) : (
              <FileText className="mr-2 h-4 w-4" />
            )}
            Download PDF
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
