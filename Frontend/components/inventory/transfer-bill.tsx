import { format } from "date-fns";
import { cn } from "@/lib/utils";
import { formatQty } from "@/components/inventory/stock-ops/export-utils";

export type TransferStatus = "PENDING" | "DISPATCHED" | "RECEIVED" | "CANCELLED";

/** One product on a transfer. */
export interface TransferLine {
  id: string;
  line_no: number;
  product_id: string;
  product: { id: string; name: string; sku?: string | null; unit?: { name: string } | null };
  quantity: number;
  status: TransferStatus;
  received_at?: string | null;
}

/** One transfer = one bill with all the products sent together. */
export interface TransferBill {
  id: string;
  bill_no: string;
  reference_no: string;
  /** PARTIAL = some products received, others still on the way. */
  status: TransferStatus | "PARTIAL";
  transfer_date: string;
  estimated_arrival?: string | null;
  reason?: string | null;
  carrier_name?: string | null;
  vehicle_no?: string | null;
  notes?: string | null;
  from_branch_id: string;
  from_branch: { id: string; name: string };
  to_branch_id: string;
  to_branch: { id: string; name: string };
  user?: { email?: string | null } | null;
  /** Products still on the bill (removed ones not counted). */
  product_count: number;
  received_count: number;
  quantity: number;
  lines: TransferLine[];
}

export const TRANSFER_REASONS = [
  "Stock Replenishment",
  "Branch Support",
  "Damage Return",
  "Seasonal Redistribution",
  "Other",
] as const;

const STATUS: Record<TransferBill["status"], { label: string; tone: string }> = {
  PENDING: { label: "Pending", tone: "bg-amber-50 text-amber-800 border-amber-200" },
  DISPATCHED: { label: "In transit", tone: "bg-sky-50 text-sky-800 border-sky-200" },
  PARTIAL: { label: "Partly received", tone: "bg-violet-50 text-violet-800 border-violet-200" },
  RECEIVED: { label: "Received", tone: "bg-emerald-50 text-emerald-800 border-emerald-200" },
  CANCELLED: { label: "Cancelled", tone: "bg-rose-50 text-rose-800 border-rose-200" },
};

export function StatusPill({ status, label }: { status: TransferBill["status"]; label?: string }) {
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1.5 whitespace-nowrap rounded-full border px-2 py-0.5 text-[11px] font-semibold",
        STATUS[status].tone,
      )}
    >
      <span className="h-1.5 w-1.5 rounded-full bg-current opacity-70" />
      {label ?? STATUS[status].label}
    </span>
  );
}

export const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

/** Still on the way: can be received, corrected or cancelled. */
export const isOpen = (x: { status: string }) =>
  x.status === "PENDING" || x.status === "DISPATCHED" || x.status === "PARTIAL";

export const openLines = (bill: TransferBill) => bill.lines.filter(isOpen);

/** Products that count on the bill; on a cancelled bill, what it would have carried. */
export const billLines = (bill: TransferBill) =>
  bill.status === "CANCELLED" ? bill.lines : bill.lines.filter((l) => l.status !== "CANCELLED");

export const billTitle = (bill: TransferBill) =>
  bill.product_count === 1 ? billLines(bill)[0].product.name : plural(bill.product_count, "product");

/** Product names for the list row; names matching the search come first. */
export function billPreview(bill: TransferBill, search: string) {
  const needle = search.trim().toLowerCase();
  const names = billLines(bill).map((l) => l.product.name);
  if (!needle) return names.join(", ");
  const hit = (n: string) => n.toLowerCase().includes(needle);
  return [...names.filter(hit), ...names.filter((n) => !hit(n))].join(", ");
}

export const lineQty = (line: TransferLine) =>
  [formatQty(line.quantity), line.product.unit?.name].filter(Boolean).join(" ");

/** Value for <input type="datetime-local"> in the device's own time, as the list shows it. */
export const toDateTimeInput = (d: Date) => format(d, "yyyy-MM-dd'T'HH:mm");

const esc = (value: unknown) =>
  String(value ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);

/** Print one slip with every product of the transfer. */
export function printTransferSlip(bill: TransferBill) {
  const w = window.open("", "_blank");
  if (!w) return;
  const th = "padding:8px 10px;border-bottom:1px solid #e2e8f0;";
  const td = "padding:8px 10px;border-bottom:1px solid #f1f5f9;";
  const rows = billLines(bill)
    .map(
      (l, i) => `<tr style="page-break-inside:avoid;">
        <td style="${td}color:#64748b;">${i + 1}</td>
        <td style="${td}">${esc(l.product.name)}</td>
        <td style="${td}font-family:monospace;">${esc(l.product.sku || "—")}</td>
        <td style="${td}text-align:right;font-weight:600;white-space:nowrap;">${esc(lineQty(l))}</td>
      </tr>`,
    )
    .join("");
  w.document.write(`
    <html><head><title>Transfer ${esc(bill.reference_no)}</title></head>
    <body style="font-family: system-ui,sans-serif; padding: 32px; color: #111;">
      <h1 style="margin:0 0 4px;font-size:20px;">MANPASAND — Transfer slip</h1>
      <p style="margin:0 0 24px;color:#666;font-size:13px;">${esc(bill.reference_no)}</p>
      <div style="display:grid;grid-template-columns:1fr 1fr;gap:16px;font-size:13px;margin-bottom:24px;">
        <div>
          <p><strong>From:</strong> ${esc(bill.from_branch.name)}</p>
          <p><strong>To:</strong> ${esc(bill.to_branch.name)}</p>
          <p><strong>Date:</strong> ${new Date(bill.transfer_date).toLocaleString()}</p>
        </div>
        <div>
          <p><strong>Status:</strong> ${STATUS[bill.status].label}</p>
          <p><strong>Reason:</strong> ${esc(bill.reason || "—")}</p>
          <p><strong>Carrier:</strong> ${esc(bill.carrier_name || "—")} · ${esc(bill.vehicle_no || "—")}</p>
        </div>
      </div>
      <table style="width:100%;border-collapse:collapse;font-size:13px;">
        <thead>
          <tr style="background:#f8fafc;text-align:left;">
            <th style="${th}width:32px;">#</th>
            <th style="${th}">Product</th>
            <th style="${th}">SKU</th>
            <th style="${th}text-align:right;">Qty</th>
          </tr>
        </thead>
        <tbody>${rows}</tbody>
        <tfoot>
          <tr style="background:#f8fafc;font-weight:600;">
            <td style="padding:8px 10px;" colspan="3">${plural(bill.product_count, "product")}</td>
            <td style="padding:8px 10px;text-align:right;">${esc(formatQty(bill.quantity))}</td>
          </tr>
        </tfoot>
      </table>
      ${bill.notes ? `<p style="margin-top:20px;font-size:13px;"><strong>Notes:</strong> ${esc(bill.notes)}</p>` : ""}
      <div style="margin-top:48px;display:grid;grid-template-columns:1fr 1fr;gap:40px;text-align:center;font-size:11px;color:#64748b;">
        <div style="border-top:1px solid #cbd5e1;padding-top:8px;">Dispatch signature</div>
        <div style="border-top:1px solid #cbd5e1;padding-top:8px;">Receive signature</div>
      </div>
    </body></html>
  `);
  w.document.close();
  w.print();
}
