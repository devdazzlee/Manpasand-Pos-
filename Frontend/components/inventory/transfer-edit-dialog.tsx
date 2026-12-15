"use client";

import { useEffect, useMemo, useState } from "react";
import { format } from "date-fns";
import { ArrowRight, Info, Loader2, Pencil } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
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
import { API_BASE } from "@/config/constants";
import apiClient from "@/lib/apiClient";

export const TRANSFER_REASONS = [
  "Stock Replenishment",
  "Branch Support",
  "Damage Return",
  "Seasonal Redistribution",
  "Other",
] as const;

export interface EditableTransfer {
  id: string;
  reference_no?: string | null;
  transfer_date: string;
  quantity: string | number;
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
}

interface FormState {
  date: string;
  quantity: string;
  productId: string;
  fromBranchId: string;
  toBranchId: string;
  reason: string;
  arrival: string;
  carrier: string;
  vehicle: string;
  notes: string;
}

/** Value for <input type="datetime-local"> in the device's own time, as the list shows it. */
const toDateTimeInput = (d: Date) => format(d, "yyyy-MM-dd'T'HH:mm");

const toForm = (t: EditableTransfer): FormState => ({
  date: toDateTimeInput(new Date(t.transfer_date)),
  quantity: String(Number(t.quantity) || ""),
  productId: t.product?.id || "",
  fromBranchId: t.from_branch_id || t.from_branch?.id || "",
  toBranchId: t.to_branch_id || t.to_branch?.id || "",
  reason: t.reason || "",
  arrival: t.estimated_arrival ? format(new Date(t.estimated_arrival), "yyyy-MM-dd") : "",
  carrier: t.carrier_name || "",
  vehicle: t.vehicle_no || "",
  notes: t.notes || "",
});

/** Edit an in-transit transfer. Only the fields that changed are sent. */
export function TransferEditDialog({
  transfer,
  branches,
  products,
  productsLoading,
  canChangeRoute,
  actingBranchId,
  onClose,
  onSaved,
}: {
  transfer: EditableTransfer | null;
  branches: { id: string; name: string }[];
  products: ReportItemOption[];
  productsLoading?: boolean;
  /** Product and branches: admin / warehouse only (also enforced by the server). */
  canChangeRoute: boolean;
  actingBranchId?: string;
  onClose: () => void;
  onSaved: (updated: any) => void;
}) {
  const initial = useMemo(() => (transfer ? toForm(transfer) : null), [transfer]);
  const [form, setForm] = useState<FormState | null>(initial);
  const [saving, setSaving] = useState(false);
  useEffect(() => setForm(initial), [initial]);

  // The transfer's own product may be missing from the list (e.g. inactive).
  const productOptions = useMemo(() => {
    const own = transfer?.product;
    return own && !products.some((p) => p.id === own.id) ? [own, ...products] : products;
  }, [products, transfer]);

  if (!transfer || !initial || !form) return null;

  const set = (patch: Partial<FormState>) => setForm((f) => (f ? { ...f, ...patch } : f));
  const changed = (key: keyof FormState) => form[key].trim() !== initial[key].trim();
  const dirty = (Object.keys(form) as (keyof FormState)[]).some(changed);
  const movesStock =
    Number(form.quantity) !== Number(initial.quantity) ||
    changed("productId") ||
    changed("fromBranchId") ||
    changed("toBranchId");
  const reasons = [
    ...(initial.reason && !TRANSFER_REASONS.some((r) => r === initial.reason) ? [initial.reason] : []),
    ...TRANSFER_REASONS,
  ];

  const save = async () => {
    const quantity = Number(form.quantity);
    if (!Number.isFinite(quantity) || quantity <= 0) return toast.error("Enter a quantity greater than 0");
    if (!form.date) return toast.error("Choose the transfer date and time");
    if (changed("date") && new Date(form.date).getTime() > Date.now()) {
      return toast.error("Transfer date cannot be in the future");
    }
    if (form.fromBranchId === form.toBranchId) return toast.error("From and To must be different branches");

    const body: Record<string, unknown> = {};
    if (changed("date")) body.transferDate = new Date(form.date).toISOString();
    if (quantity !== Number(initial.quantity)) body.quantity = quantity;
    if (changed("productId")) body.productId = form.productId;
    if (changed("fromBranchId")) body.fromBranchId = form.fromBranchId;
    if (changed("toBranchId")) body.toBranchId = form.toBranchId;
    if (changed("reason")) body.reason = form.reason;
    if (changed("arrival")) {
      body.estimatedArrival = form.arrival ? new Date(`${form.arrival}T00:00`).toISOString() : null;
    }
    if (changed("carrier")) body.carrierName = form.carrier.trim() || null;
    if (changed("vehicle")) body.vehicleNo = form.vehicle.trim() || null;
    if (changed("notes")) body.notes = form.notes.trim() || null;
    if (!Object.keys(body).length) return onClose();
    if (actingBranchId) body.branchId = actingBranchId;

    setSaving(true);
    try {
      const res = await apiClient.patch(`${API_BASE}/transfers/${transfer.id}`, body);
      toast.success(movesStock ? "Transfer updated and stock corrected" : "Transfer updated");
      onSaved(res.data?.data);
    } catch (e: any) {
      toast.error(e?.response?.data?.message || "Failed to update transfer");
    } finally {
      setSaving(false);
    }
  };

  const branchSelect = (key: "fromBranchId" | "toBranchId", label: string, other: string, fallback?: string) => (
    <div className="min-w-0 space-y-1.5">
      <Label htmlFor={`edit-transfer-${key}`}>{label}</Label>
      <Select value={form[key]} onValueChange={(v) => set({ [key]: v })} disabled={!canChangeRoute}>
        <SelectTrigger id={`edit-transfer-${key}`} className="h-10">
          <SelectValue placeholder={fallback || "Select branch"} />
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

  return (
    <Dialog open onOpenChange={(open) => !open && !saving && onClose()}>
      <DialogContent className="flex max-h-[92dvh] flex-col gap-0 overflow-hidden rounded-xl p-0 sm:max-w-2xl">
        <DialogHeader className="shrink-0 border-b border-slate-200 px-5 py-4 pr-12 text-left">
          <div className="flex items-center gap-3">
            <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-amber-50 text-amber-700">
              <Pencil className="h-5 w-5" />
            </span>
            <div className="min-w-0">
              <DialogTitle className="text-base">Edit transfer</DialogTitle>
              <DialogDescription className="truncate text-xs">
                {transfer.product?.name || "Product"}
                {transfer.reference_no ? ` · ${transfer.reference_no}` : ""}
              </DialogDescription>
            </div>
          </div>
        </DialogHeader>

        <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-5 py-4">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div className="min-w-0 space-y-1.5">
              <Label htmlFor="edit-transfer-date">Transfer date and time</Label>
              <Input
                id="edit-transfer-date"
                type="datetime-local"
                value={form.date}
                max={toDateTimeInput(new Date())}
                onChange={(e) => set({ date: e.target.value })}
                className="h-10"
              />
            </div>
            <div className="min-w-0 space-y-1.5">
              <Label htmlFor="edit-transfer-qty">Quantity</Label>
              <Input
                id="edit-transfer-qty"
                type="number"
                min="0.001"
                step="any"
                inputMode="decimal"
                value={form.quantity}
                onChange={(e) => set({ quantity: e.target.value })}
                className="h-10 tabular-nums"
              />
              {Number(form.quantity) !== Number(initial.quantity) ? (
                <p className="text-[11px] text-slate-500">Was {formatQty(Number(initial.quantity) || 0)}</p>
              ) : null}
            </div>
          </div>

          <div className="min-w-0 space-y-1.5">
            <Label>Product</Label>
            {canChangeRoute ? (
              <ReportItemCombobox
                value={form.productId}
                onChange={(productId) => set({ productId })}
                items={productOptions}
                loading={productsLoading}
                placeholder="Select product"
                emptyText="No products found"
                searchPlaceholder="Search name, SKU or barcode…"
                allowAll={false}
                modal
              />
            ) : (
              <Input value={transfer.product?.name || "—"} disabled className="h-10" />
            )}
          </div>

          <div className="grid grid-cols-1 items-end gap-4 sm:grid-cols-[1fr_auto_1fr] sm:gap-2">
            {branchSelect("fromBranchId", "From branch", form.toBranchId, transfer.from_branch?.name)}
            <ArrowRight className="mb-3 hidden h-4 w-4 text-slate-400 sm:block" />
            {branchSelect("toBranchId", "To branch", form.fromBranchId, transfer.to_branch?.name)}
          </div>
          {!canChangeRoute ? (
            <p className="text-xs text-slate-500">Only admin or warehouse can change the product or branches.</p>
          ) : null}

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div className="min-w-0 space-y-1.5">
              <Label htmlFor="edit-transfer-reason">Reason</Label>
              <Select value={form.reason} onValueChange={(reason) => set({ reason })}>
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
                value={form.arrival}
                onChange={(e) => set({ arrival: e.target.value })}
                className="h-10"
              />
            </div>
            <div className="min-w-0 space-y-1.5">
              <Label htmlFor="edit-transfer-carrier">Carrier (optional)</Label>
              <Input
                id="edit-transfer-carrier"
                value={form.carrier}
                onChange={(e) => set({ carrier: e.target.value })}
                placeholder="Courier or driver"
                className="h-10"
              />
            </div>
            <div className="min-w-0 space-y-1.5">
              <Label htmlFor="edit-transfer-vehicle">Vehicle (optional)</Label>
              <Input
                id="edit-transfer-vehicle"
                value={form.vehicle}
                onChange={(e) => set({ vehicle: e.target.value })}
                placeholder="Plate number"
                className="h-10"
              />
            </div>
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="edit-transfer-notes">Notes (optional)</Label>
            <Textarea
              id="edit-transfer-notes"
              value={form.notes}
              onChange={(e) => set({ notes: e.target.value })}
              rows={2}
              placeholder="Why was this transfer corrected?"
              className="resize-none text-sm"
            />
          </div>

          {movesStock ? (
            <p className="flex items-start gap-2 rounded-lg border border-blue-100 bg-blue-50 px-3 py-2 text-xs text-blue-900">
              <Info className="mt-0.5 h-3.5 w-3.5 shrink-0" />
              Stock at the sending branch is corrected automatically when you save.
            </p>
          ) : null}
        </div>

        <DialogFooter className="shrink-0 gap-2 border-t border-slate-200 bg-slate-50 px-5 py-3 sm:space-x-0">
          <Button type="button" variant="outline" disabled={saving} onClick={onClose}>
            Cancel
          </Button>
          <Button
            type="button"
            className="bg-amber-600 text-white hover:bg-amber-700"
            disabled={saving || !dirty}
            onClick={() => void save()}
          >
            {saving ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : null}
            Save changes
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
