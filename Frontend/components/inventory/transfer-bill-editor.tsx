"use client";

import { useEffect, useMemo, useState } from "react";
import { format } from "date-fns";
import { ArrowRight, Info, Loader2, Pencil, RotateCcw, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import {
  DetailSheet,
  DetailSheetBody,
  DetailSheetFooter,
  DetailSheetHeader,
} from "@/components/ui/detail-sheet";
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
import { ReportItemCombobox, type ReportItemOption } from "@/components/report-item-combobox";
import { formatQty } from "@/components/inventory/stock-ops/export-utils";
import {
  TRANSFER_REASONS,
  isOpen,
  plural,
  toDateTimeInput,
  type TransferBill,
} from "@/components/inventory/transfer-bill";
import { API_BASE } from "@/config/constants";
import apiClient from "@/lib/apiClient";
import { cn } from "@/lib/utils";

/** Fields that belong to the whole transfer. */
interface Details {
  date: string;
  fromBranchId: string;
  toBranchId: string;
  reason: string;
  arrival: string;
  carrier: string;
  vehicle: string;
  notes: string;
}

interface DraftLine {
  productId: string;
  name: string;
  sku?: string | null;
  unit?: string | null;
  quantity: string;
  /** Saved line; missing for a product added in this edit. */
  id?: string;
  savedQuantity?: number;
  received?: boolean;
  removed?: boolean;
}

const toDetails = (b: TransferBill): Details => ({
  date: toDateTimeInput(new Date(b.transfer_date)),
  fromBranchId: b.from_branch_id,
  toBranchId: b.to_branch_id,
  reason: b.reason || "",
  arrival: b.estimated_arrival ? format(new Date(b.estimated_arrival), "yyyy-MM-dd") : "",
  carrier: b.carrier_name || "",
  vehicle: b.vehicle_no || "",
  notes: b.notes || "",
});

const toDraft = (b: TransferBill): DraftLine[] =>
  b.lines
    .filter((l) => l.status !== "CANCELLED")
    .map((l) => ({
      id: l.id,
      productId: l.product_id,
      name: l.product.name,
      sku: l.product.sku,
      unit: l.product.unit?.name,
      quantity: String(l.quantity),
      savedQuantity: l.quantity,
      received: !isOpen(l),
    }));

const qtyChanged = (l: DraftLine) => l.id !== undefined && Number(l.quantity) !== l.savedQuantity;

/**
 * Edit a whole transfer: date and details once for every product, plus the
 * quantity of each product, removing products and adding new ones.
 */
export function TransferBillEditor({
  bill,
  branches,
  products,
  productsLoading,
  canChangeProducts,
  actingBranchId,
  onClose,
  onSaved,
}: {
  bill: TransferBill | null;
  branches: { id: string; name: string }[];
  products: (ReportItemOption & { unitName?: string })[];
  productsLoading?: boolean;
  /** Branches and new products: admin / warehouse only (also enforced by the server). */
  canChangeProducts: boolean;
  actingBranchId?: string;
  onClose: () => void;
  onSaved: (updated: TransferBill) => void;
}) {
  const initial = useMemo(() => (bill ? toDetails(bill) : null), [bill]);
  const [details, setDetails] = useState<Details | null>(initial);
  const [lines, setLines] = useState<DraftLine[]>([]);
  const [saving, setSaving] = useState(false);
  useEffect(() => {
    setDetails(initial);
    setLines(bill ? toDraft(bill) : []);
  }, [bill, initial]);

  if (!bill || !initial || !details) return null;

  const set = (patch: Partial<Details>) => setDetails((d) => (d ? { ...d, ...patch } : d));
  const setLine = (index: number, patch: Partial<DraftLine>) =>
    setLines((all) => all.map((l, i) => (i === index ? { ...l, ...patch } : l)));
  const changed = (key: keyof Details) => details[key].trim() !== initial[key].trim();

  const kept = lines.filter((l) => !l.removed);
  const added = kept.filter((l) => !l.id);
  const removed = lines.filter((l) => l.removed);
  const corrected = kept.filter(qtyChanged);
  const detailsChanged = (Object.keys(details) as (keyof Details)[]).some(changed);
  const dirty = detailsChanged || added.length + removed.length + corrected.length > 0;
  const nameOf = (id: string, fallback: string) => branches.find((b) => b.id === id)?.name ?? fallback;
  const fromName = nameOf(details.fromBranchId, bill.from_branch.name);
  const toName = nameOf(details.toBranchId, bill.to_branch.name);
  // Corrections to stock that already arrived also change the receiving branch.
  const touchesReceived =
    lines.some((l) => l.received && (l.removed || qtyChanged(l))) ||
    (lines.some((l) => l.received) && (changed("fromBranchId") || changed("toBranchId")));
  const reasons = [
    ...(initial.reason && !TRANSFER_REASONS.some((r) => r === initial.reason) ? [initial.reason] : []),
    ...TRANSFER_REASONS,
  ];

  const close = () => {
    if (saving || (dirty && !window.confirm("Close without saving your changes?"))) return;
    onClose();
  };

  const addProduct = (productId: string) => {
    const index = lines.findIndex((l) => l.productId === productId);
    if (index >= 0) {
      if (lines[index].removed) setLine(index, { removed: false });
      else toast.message(`${lines[index].name} is already on this transfer`, { description: "Change its quantity instead." });
      return;
    }
    const product = products.find((p) => p.id === productId);
    if (!product) return;
    setLines((all) => [
      ...all,
      { productId, name: product.name, sku: product.sku, unit: product.unitName, quantity: "1" },
    ]);
  };

  const save = async () => {
    const bad = kept.find((l) => !(Number(l.quantity) > 0));
    if (bad) return toast.error(`Enter a quantity greater than 0 for ${bad.name}`);
    if (!details.date) return toast.error("Choose the transfer date and time");
    if (changed("date") && new Date(details.date).getTime() > Date.now()) {
      return toast.error("Transfer date cannot be in the future");
    }

    const body: Record<string, unknown> = {};
    if (changed("date")) body.transferDate = new Date(details.date).toISOString();
    if (changed("fromBranchId")) body.fromBranchId = details.fromBranchId;
    if (changed("toBranchId")) body.toBranchId = details.toBranchId;
    if (changed("reason")) body.reason = details.reason;
    if (changed("arrival")) {
      body.estimatedArrival = details.arrival ? new Date(`${details.arrival}T00:00`).toISOString() : null;
    }
    if (changed("carrier")) body.carrierName = details.carrier.trim() || null;
    if (changed("vehicle")) body.vehicleNo = details.vehicle.trim() || null;
    if (changed("notes")) body.notes = details.notes.trim() || null;
    if (corrected.length) body.lines = corrected.map((l) => ({ id: l.id, quantity: Number(l.quantity) }));
    if (added.length) body.addLines = added.map((l) => ({ productId: l.productId, quantity: Number(l.quantity) }));
    if (removed.length) body.removeLineIds = removed.map((l) => l.id);
    if (actingBranchId) body.branchId = actingBranchId;

    setSaving(true);
    try {
      const res = await apiClient.patch(`${API_BASE}/transfers/bills/${encodeURIComponent(bill.bill_no)}`, body);
      const movedStock =
        corrected.length + added.length + removed.length > 0 || changed("fromBranchId") || changed("toBranchId");
      toast.success(movedStock ? "Transfer updated and stock corrected" : "Transfer updated");
      onSaved(res.data.data);
    } catch (e: any) {
      toast.error(e?.response?.data?.message || "Failed to update transfer");
    } finally {
      setSaving(false);
    }
  };

  const branchSelect = (key: "fromBranchId" | "toBranchId", label: string, other: string) => (
    <div className="min-w-0 space-y-1.5">
      <Label htmlFor={`edit-transfer-${key}`}>{label}</Label>
      <Select value={details[key]} onValueChange={(v) => set({ [key]: v })} disabled={!canChangeProducts}>
        <SelectTrigger id={`edit-transfer-${key}`} className="h-10 bg-white">
          <SelectValue placeholder={key === "fromBranchId" ? bill.from_branch.name : bill.to_branch.name} />
        </SelectTrigger>
        <SelectContent>
          {branches.map((b) => (
            <SelectItem key={b.id} value={b.id} disabled={b.id === other}>
              {b.name}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  );

  const summary = [
    detailsChanged && "details",
    corrected.length && `${corrected.length} qty`,
    added.length && `${added.length} added`,
    removed.length && `${removed.length} removed`,
  ].filter(Boolean);

  return (
    <DetailSheet open onOpenChange={(open) => !open && close()} size="2xl">
      <DetailSheetHeader
        icon={<Pencil className="h-5 w-5" />}
        title="Edit transfer"
        subtitle={`${plural(bill.product_count, "product")} · ${bill.reference_no}`}
      />
      <DetailSheetBody className="space-y-5 bg-slate-50/60 px-4 py-4 sm:px-6 sm:py-5">
        <section className="rounded-xl border border-slate-200 bg-white p-4">
          <div className="mb-4 flex flex-wrap items-baseline justify-between gap-x-3">
            <h3 className="text-sm font-semibold text-slate-900">Transfer details</h3>
            {bill.product_count > 1 ? (
              <p className="text-xs text-slate-500">Applies to all {bill.product_count} products</p>
            ) : null}
          </div>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
            <div className="min-w-0 space-y-1.5">
              <Label htmlFor="edit-transfer-date">Transfer date and time</Label>
              <Input
                id="edit-transfer-date"
                type="datetime-local"
                value={details.date}
                max={toDateTimeInput(new Date())}
                onChange={(e) => set({ date: e.target.value })}
                className="h-10"
              />
            </div>
            <div className="min-w-0 sm:col-span-2">
              <div className="grid grid-cols-1 items-end gap-4 sm:grid-cols-[1fr_auto_1fr] sm:gap-2">
                {branchSelect("fromBranchId", "From branch", details.toBranchId)}
                <ArrowRight className="mb-3 hidden h-4 w-4 text-slate-400 sm:block" />
                {branchSelect("toBranchId", "To branch", details.fromBranchId)}
              </div>
              {!canChangeProducts ? (
                <p className="mt-1.5 text-xs text-slate-500">Only admin or warehouse can change the branches.</p>
              ) : null}
            </div>
            <div className="min-w-0 space-y-1.5">
              <Label htmlFor="edit-transfer-reason">Reason</Label>
              <Select value={details.reason} onValueChange={(reason) => set({ reason })}>
                <SelectTrigger id="edit-transfer-reason" className="h-10">
                  <SelectValue placeholder="Select reason" />
                </SelectTrigger>
                <SelectContent>
                  {reasons.map((r) => (
                    <SelectItem key={r} value={r}>
                      {r}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="min-w-0 space-y-1.5">
              <Label htmlFor="edit-transfer-arrival">Expected arrival (optional)</Label>
              <Input
                id="edit-transfer-arrival"
                type="date"
                value={details.arrival}
                onChange={(e) => set({ arrival: e.target.value })}
                className="h-10"
              />
            </div>
            <div className="min-w-0 space-y-1.5">
              <Label htmlFor="edit-transfer-carrier">Carrier (optional)</Label>
              <Input
                id="edit-transfer-carrier"
                value={details.carrier}
                onChange={(e) => set({ carrier: e.target.value })}
                placeholder="Courier or driver"
                className="h-10"
              />
            </div>
            <div className="min-w-0 space-y-1.5">
              <Label htmlFor="edit-transfer-vehicle">Vehicle (optional)</Label>
              <Input
                id="edit-transfer-vehicle"
                value={details.vehicle}
                onChange={(e) => set({ vehicle: e.target.value })}
                placeholder="Plate number"
                className="h-10"
              />
            </div>
            <div className="min-w-0 space-y-1.5 sm:col-span-2">
              <Label htmlFor="edit-transfer-notes">Notes (optional)</Label>
              <Textarea
                id="edit-transfer-notes"
                value={details.notes}
                onChange={(e) => set({ notes: e.target.value })}
                rows={1}
                placeholder="Why was this transfer corrected?"
                className="min-h-10 resize-none text-sm"
              />
            </div>
          </div>
        </section>

        <section className="overflow-hidden rounded-xl border border-slate-200 bg-white">
          <div className="flex items-center justify-between gap-3 border-b border-slate-200 px-4 py-3">
            <h3 className="text-sm font-semibold text-slate-900">Products</h3>
            <p className="text-xs tabular-nums text-slate-500">
              {plural(kept.length, "product")} · Total qty{" "}
              {formatQty(kept.reduce((sum, l) => sum + (Number(l.quantity) || 0), 0))}
            </p>
          </div>
          <ul className="divide-y divide-slate-100">
            {lines.map((line, i) => (
              <li
                key={line.id ?? line.productId}
                className={cn("flex items-center gap-3 px-4 py-2.5", line.removed && "bg-rose-50/50")}
              >
                <span className="w-5 shrink-0 text-right text-xs tabular-nums text-slate-400">{i + 1}</span>
                <div className="min-w-0 flex-1">
                  <p
                    className={cn(
                      "text-sm font-medium leading-snug text-slate-900",
                      line.removed && "text-slate-400 line-through",
                    )}
                  >
                    {line.name}
                  </p>
                  <p className="mt-0.5 text-[11px] text-slate-400">
                    {line.removed ? (
                      <span className="text-rose-700">
                        Will be removed: stock goes back to {fromName}
                        {line.received ? ` and comes off ${toName}` : ""}
                      </span>
                    ) : !line.id ? (
                      <span className="font-medium text-emerald-700">New · in transit until {toName} receives it</span>
                    ) : (
                      <>
                        {line.received ? <span className="font-medium text-emerald-700">Received</span> : null}
                        {line.received && (qtyChanged(line) || line.sku) ? " · " : null}
                        {qtyChanged(line) ? (
                          <span className="text-amber-700">Was {formatQty(line.savedQuantity)}</span>
                        ) : (
                          line.sku
                        )}
                      </>
                    )}
                  </p>
                </div>
                {line.removed ? (
                  <Button type="button" variant="outline" size="sm" onClick={() => setLine(i, { removed: false })}>
                    <RotateCcw className="mr-1.5 h-3.5 w-3.5" />
                    Undo
                  </Button>
                ) : (
                  <>
                    <div className="relative w-28 shrink-0">
                      <Input
                        type="number"
                        min="0.001"
                        step="any"
                        inputMode="decimal"
                        aria-label={`Quantity of ${line.name}`}
                        value={line.quantity}
                        onChange={(e) => setLine(i, { quantity: e.target.value })}
                        className={cn(
                          "h-10 tabular-nums",
                          line.unit && "pr-11",
                          (qtyChanged(line) || !line.id) && "border-amber-400 bg-amber-50/50",
                        )}
                      />
                      {line.unit ? (
                        <span className="pointer-events-none absolute inset-y-0 right-3 flex max-w-8 items-center truncate text-[11px] text-slate-400">
                          {line.unit}
                        </span>
                      ) : null}
                    </div>
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      className="h-9 w-9 shrink-0 text-slate-400 hover:bg-rose-50 hover:text-rose-600"
                      title={kept.length === 1 ? "A transfer needs at least one product" : `Remove ${line.name}`}
                      disabled={kept.length === 1}
                      onClick={() =>
                        line.id ? setLine(i, { removed: true }) : setLines((all) => all.filter((_, j) => j !== i))
                      }
                    >
                      <Trash2 className="h-4 w-4" />
                    </Button>
                  </>
                )}
              </li>
            ))}
          </ul>
          {touchesReceived ? (
            <p className="flex items-start gap-2 border-t border-blue-100 bg-blue-50 px-4 py-2.5 text-xs text-blue-900">
              <Info className="mt-0.5 h-3.5 w-3.5 shrink-0" />
              Some products were already received, so their stock is corrected at {toName} too.
            </p>
          ) : null}
          {canChangeProducts ? (
            <div className="border-t border-slate-200 bg-slate-50/70 px-4 py-3">
              <ReportItemCombobox
                value=""
                onChange={addProduct}
                items={products}
                loading={productsLoading}
                placeholder="+ Add a product to this transfer"
                emptyText="No products found"
                searchPlaceholder="Search name, SKU or barcode…"
                allowAll={false}
                modal
                className="bg-white text-slate-600"
              />
            </div>
          ) : null}
        </section>
      </DetailSheetBody>
      <DetailSheetFooter className="sm:px-6">
        <p className="mr-auto hidden text-xs text-slate-500 sm:block">
          {summary.length ? `Changed: ${summary.join(", ")}` : "No changes yet"}
        </p>
        <Button type="button" variant="outline" disabled={saving} onClick={onClose}>
          Cancel
        </Button>
        <Button
          type="button"
          className="bg-blue-600 text-white hover:bg-blue-700"
          disabled={saving || !dirty}
          onClick={() => void save()}
        >
          {saving ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : null}
          Save changes
        </Button>
      </DetailSheetFooter>
    </DetailSheet>
  );
}
