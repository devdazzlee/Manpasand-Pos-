"use client"

import { useState } from "react"
import { Link2, Plus, Trash2 } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Switch } from "@/components/ui/switch"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import apiClient from "@/lib/apiClient"
import { toast } from "@/hooks/use-toast"

export type ProductVariantRow = {
  /** Existing product id when linking / editing */
  id?: string
  variant_label: string
  variant_option: "weight" | "color" | "pack"
  sales_rate_exc_dis_and_tax: number
  sales_rate_inc_dis_and_tax: number
  purchase_rate: number
  sku?: string
  label_barcode?: string
  is_active: boolean
}

const emptyRow = (): ProductVariantRow => ({
  variant_label: "",
  variant_option: "weight",
  sales_rate_exc_dis_and_tax: 0,
  sales_rate_inc_dis_and_tax: 0,
  purchase_rate: 0,
  is_active: true,
})

export function ProductVariantsEditor({
  enabled,
  onEnabledChange,
  rows,
  onChange,
  disabled,
}: {
  enabled: boolean
  onEnabledChange: (v: boolean) => void
  rows: ProductVariantRow[]
  onChange: (rows: ProductVariantRow[]) => void
  disabled?: boolean
}) {
  const [linkQuery, setLinkQuery] = useState("")
  const [linking, setLinking] = useState(false)

  const update = (index: number, patch: Partial<ProductVariantRow>) => {
    onChange(rows.map((r, i) => (i === index ? { ...r, ...patch } : r)))
  }

  const linkExisting = async () => {
    const q = linkQuery.trim()
    if (!q) {
      toast({ title: "Enter a product id, SKU, or barcode", variant: "destructive" })
      return
    }
    setLinking(true)
    try {
      let found: any = null
      // UUID / exact id
      if (/^[0-9a-f-]{20,}$/i.test(q)) {
        try {
          const res = await apiClient.get(`/products/${q}`)
          found = res.data?.data ?? res.data
        } catch {
          found = null
        }
      }
      if (!found) {
        const res = await apiClient.get("/products", {
          params: { search: q, limit: 10, page: 1 },
        })
        const list = res.data?.data ?? res.data ?? []
        const rowsList = Array.isArray(list) ? list : []
        found =
          rowsList.find(
            (p: any) =>
              p.id === q ||
              p.sku === q ||
              p.label_barcode === q ||
              p.custom_code === q,
          ) || rowsList[0]
      }
      if (!found?.id) {
        toast({ title: "No matching product found", variant: "destructive" })
        return
      }
      if (found.is_variant_parent) {
        toast({
          title: "Cannot link a parent product",
          description: "Link a sellable pack/color SKU instead.",
          variant: "destructive",
        })
        return
      }
      if (rows.some((r) => r.id === found.id)) {
        toast({ title: "Already linked in this form", variant: "destructive" })
        return
      }
      const price = Number(found.sales_rate_inc_dis_and_tax ?? found.sales_rate_exc_dis_and_tax ?? 0) || 0
      const labelGuess =
        found.variant_label ||
        String(found.name || "")
          .replace(/^.*\(([^)]+)\)\s*$/, "$1")
          .trim() ||
        found.name ||
        ""
      onChange([
        ...rows.filter((r) => r.variant_label.trim() || r.id),
        {
          id: found.id,
          variant_label: labelGuess,
          variant_option: (found.variant_option as ProductVariantRow["variant_option"]) || "weight",
          sales_rate_exc_dis_and_tax: Number(found.sales_rate_exc_dis_and_tax) || price,
          sales_rate_inc_dis_and_tax: price,
          purchase_rate: Number(found.purchase_rate) || 0,
          sku: found.sku || "",
          label_barcode: found.label_barcode || found.custom_code || "",
          is_active: found.is_active !== false,
        },
      ])
      setLinkQuery("")
      toast({ title: "Linked existing product", description: found.name })
    } catch (e: any) {
      toast({
        title: "Could not link product",
        description: e?.response?.data?.message || e?.message || "Try again",
        variant: "destructive",
      })
    } finally {
      setLinking(false)
    }
  }

  return (
    <div className="space-y-3 rounded-lg border border-border bg-muted/20 p-4">
      <div className="flex items-start justify-between gap-3">
        <div className="space-y-0.5">
          <Label className="text-sm font-semibold">Has variations (pack / color)</Label>
          <p className="text-xs text-muted-foreground">
            Website pack/color options (e.g. 250gms / 500gms). New Sale still sells this product at
            the parent price — packs are for the website only.
          </p>
        </div>
        <Switch checked={enabled} onCheckedChange={onEnabledChange} disabled={disabled} />
      </div>

      {enabled && (
        <div className="space-y-3">
          {rows.map((row, index) => (
            <div
              key={row.id || `new-${index}`}
              className="grid grid-cols-1 gap-2 rounded-md border bg-white p-3 sm:grid-cols-12 sm:items-end"
            >
              <div className="space-y-1 sm:col-span-2">
                <Label className="text-xs">Type</Label>
                <Select
                  value={row.variant_option}
                  onValueChange={(v) =>
                    update(index, { variant_option: v as ProductVariantRow["variant_option"] })
                  }
                  disabled={disabled}
                >
                  <SelectTrigger className="h-9">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="weight">Weight / pack</SelectItem>
                    <SelectItem value="color">Color</SelectItem>
                    <SelectItem value="pack">Pack</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-1 sm:col-span-3">
                <Label className="text-xs">Label *</Label>
                <Input
                  className="h-9"
                  placeholder="250gms / Red"
                  value={row.variant_label}
                  onChange={(e) => update(index, { variant_label: e.target.value })}
                  disabled={disabled}
                />
              </div>
              <div className="space-y-1 sm:col-span-2">
                <Label className="text-xs">Sale price (Rs)</Label>
                <Input
                  className="h-9"
                  type="number"
                  min={0}
                  value={row.sales_rate_inc_dis_and_tax || ""}
                  onChange={(e) => {
                    const n = Number(e.target.value) || 0
                    update(index, {
                      sales_rate_inc_dis_and_tax: n,
                      sales_rate_exc_dis_and_tax: n,
                    })
                  }}
                  disabled={disabled}
                />
              </div>
              <div className="space-y-1 sm:col-span-2">
                <Label className="text-xs">Cost (Rs)</Label>
                <Input
                  className="h-9"
                  type="number"
                  min={0}
                  value={row.purchase_rate || ""}
                  onChange={(e) => update(index, { purchase_rate: Number(e.target.value) || 0 })}
                  disabled={disabled}
                />
              </div>
              <div className="space-y-1 sm:col-span-2">
                <Label className="text-xs">Barcode (optional)</Label>
                <Input
                  className="h-9 font-mono text-xs"
                  placeholder="Auto SKU if empty"
                  value={row.label_barcode || ""}
                  onChange={(e) => update(index, { label_barcode: e.target.value })}
                  disabled={disabled}
                />
              </div>
              <div className="flex justify-end sm:col-span-1">
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  className="h-9 w-9 text-red-600"
                  onClick={() => onChange(rows.filter((_, i) => i !== index))}
                  disabled={disabled || rows.length <= 1}
                  aria-label="Remove variation"
                >
                  <Trash2 className="h-4 w-4" />
                </Button>
              </div>
              {row.id ? (
                <p className="sm:col-span-12 text-[11px] text-muted-foreground">
                  Linked product id {row.id.slice(0, 8)}…
                </p>
              ) : null}
            </div>
          ))}
          <div className="flex flex-col gap-2 sm:flex-row sm:items-end">
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="gap-1.5"
              onClick={() => onChange([...rows, emptyRow()])}
              disabled={disabled}
            >
              <Plus className="h-3.5 w-3.5" />
              Add variation
            </Button>
            <div className="flex flex-1 flex-col gap-1 sm:max-w-md">
              <Label className="text-xs text-muted-foreground">Link existing product (id / SKU / barcode)</Label>
              <div className="flex gap-2">
                <Input
                  className="h-9 font-mono text-xs"
                  placeholder="Search or paste product id"
                  value={linkQuery}
                  onChange={(e) => setLinkQuery(e.target.value)}
                  disabled={disabled || linking}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      e.preventDefault()
                      void linkExisting()
                    }
                  }}
                />
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  className="h-9 gap-1.5 shrink-0"
                  onClick={() => void linkExisting()}
                  disabled={disabled || linking}
                >
                  <Link2 className="h-3.5 w-3.5" />
                  Link
                </Button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}

export { emptyRow as emptyVariantRow }
