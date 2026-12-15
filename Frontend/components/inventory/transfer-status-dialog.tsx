"use client";

import { useEffect, useState } from "react";
import { CheckCircle2, Loader2, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { cn } from "@/lib/utils";
import { lineQty, openLines, plural, type TransferBill } from "@/components/inventory/transfer-bill";

/** "cancel" (sender) and "reject" (receiver, "Not received") both return the stock to the source. */
export type TransferAction = { bill: TransferBill; mode: "receive" | "reject" | "cancel" };

/** `many` = several products to choose from; a single product has no tick boxes. */
const COPY = {
  receive: {
    title: () => "Receive this transfer",
    hint: (b: TransferBill) => `Tick what arrived. It is added to ${b.to_branch.name}; anything unticked stays in transit.`,
    button: (n: number) => `Receive ${plural(n, "product")}`,
  },
  reject: {
    title: (many: boolean) => (many ? "What did not arrive?" : "Mark as not received?"),
    hint: (b: TransferBill, many: boolean) =>
      `${many ? "Tick what you did not get. It" : "You did not get this product. It"} goes back to ${b.from_branch.name}.`,
    button: (n: number) => (n ? `Mark ${n} not received` : "Not received"),
  },
  cancel: {
    title: () => "Cancel this transfer?",
    hint: (b: TransferBill, many: boolean) =>
      `${many ? "Ticked products go" : "This product goes"} back to ${b.from_branch.name}. This can't be undone.`,
    button: (n: number) => `Cancel ${plural(n, "product")}`,
  },
};

/** Confirm a status change, for the whole transfer or only some of its products. */
export function TransferStatusDialog({
  action,
  busy,
  onClose,
  onConfirm,
}: {
  action: TransferAction | null;
  busy: boolean;
  onClose: () => void;
  onConfirm: (action: TransferAction, lineIds: string[]) => void;
}) {
  const [picked, setPicked] = useState<string[]>([]);
  useEffect(() => {
    if (!action) return;
    const ids = openLines(action.bill).map((l) => l.id);
    // "Not received" is usually one or two products, so that list starts empty.
    setPicked(action.mode === "reject" && ids.length > 1 ? [] : ids);
  }, [action]);

  if (!action) return null;
  const { bill, mode } = action;
  const copy = COPY[mode];
  const lines = openLines(bill);
  const many = lines.length > 1;
  const all = picked.length === lines.length;
  const receive = mode === "receive";

  return (
    <Dialog open onOpenChange={(open) => !open && !busy && onClose()}>
      <DialogContent className="flex max-h-[90dvh] flex-col gap-0 overflow-hidden rounded-xl p-0 sm:max-w-md">
        <div className="flex shrink-0 items-start gap-3 p-5 pb-4">
          <span
            className={cn(
              "flex h-10 w-10 shrink-0 items-center justify-center rounded-full",
              receive ? "bg-emerald-50 text-emerald-600" : "bg-rose-50 text-rose-600",
            )}
          >
            {receive ? <CheckCircle2 className="h-5 w-5" /> : <X className="h-5 w-5" />}
          </span>
          <div className="min-w-0">
            <DialogTitle className="pr-6 text-base font-semibold text-slate-900">{copy.title(many)}</DialogTitle>
            <DialogDescription className="mt-1 text-sm text-slate-600">{copy.hint(bill, many)}</DialogDescription>
          </div>
        </div>

        {many ? (
          <label className="flex shrink-0 cursor-pointer items-center gap-3 border-y border-slate-200 bg-slate-50 px-5 py-2.5 text-xs font-semibold text-slate-600">
            <Checkbox checked={all} onCheckedChange={() => setPicked(all ? [] : lines.map((l) => l.id))} />
            All products
            <span className="ml-auto font-medium tabular-nums">
              {picked.length} of {lines.length}
            </span>
          </label>
        ) : null}
        <ul className={cn("min-h-0 flex-1 divide-y divide-slate-100 overflow-y-auto", !many && "border-t border-slate-200")}>
          {lines.map((line) => (
            <li key={line.id}>
              <label className="flex cursor-pointer items-center gap-3 px-5 py-3 text-sm hover:bg-slate-50">
                {many ? (
                  <Checkbox
                    checked={picked.includes(line.id)}
                    onCheckedChange={(on) =>
                      setPicked((p) => (on === true ? [...p, line.id] : p.filter((id) => id !== line.id)))
                    }
                  />
                ) : null}
                <span className="min-w-0 flex-1 text-slate-900">{line.product.name}</span>
                <span className="shrink-0 font-semibold tabular-nums text-slate-900">{lineQty(line)}</span>
              </label>
            </li>
          ))}
        </ul>

        <div className="flex shrink-0 justify-end gap-2 border-t border-slate-200 px-5 py-3">
          <Button variant="outline" onClick={onClose} disabled={busy}>
            {receive ? "Not now" : "Keep transfer"}
          </Button>
          <Button
            className={cn("text-white", receive ? "bg-emerald-600 hover:bg-emerald-700" : "bg-rose-600 hover:bg-rose-700")}
            disabled={busy || !picked.length}
            onClick={() => onConfirm(action, picked)}
          >
            {busy ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : null}
            {mode === "cancel" && all ? "Cancel transfer" : copy.button(picked.length)}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
