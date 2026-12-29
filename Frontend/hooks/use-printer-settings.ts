"use client";

import { useState, useEffect, useCallback } from "react";
import { getPrinters } from "@/lib/print-server";

/* ------------------------------------------------------------------ */
/*  Types                                                              */
/* ------------------------------------------------------------------ */
export interface PrinterInfo {
  name: string;
  isDefault?: boolean;
  status?: string;
  receiptProfile?: {
    roll?: string;
    printableWidthMM?: number;
    columns?: { fontA: number; fontB: number };
  };
  languageHint?: string;
  labelProfile?: {
    paperSize?: string;
    widthMM?: number;
    heightMM?: number;
    dpi?: number;
    language?: string;
    model?: string;
  };
  [key: string]: any; // extra fields the server may return
}

function isLabelPrinter(p: PrinterInfo): boolean {
  const s = `${p.name || ''} ${p.driver?.name || ''}`.toLowerCase();
  return (
    p.languageHint === 'epl' ||
    p.languageHint === 'zpl' ||
    /\(epl\)|eltron|\blp\s*2844\b|lp2844|ups lp|blackcopper|bc-?lp\s*\d+|zebra|zdesigner|bixolon|bpl-?z|slp-?dx\s*220/.test(s)
  );
}

function isReceiptPrinter(p: PrinterInfo): boolean {
  return !isLabelPrinter(p) && (p.languageHint === 'escpos' || p.languageHint === 'generic' || !p.languageHint);
}

export interface PrinterSettings {
  receiptPrinter: string | null; // name of receipt printer
  barcodePrinter: string | null; // name of barcode printer
}

const STORAGE_KEY = "pos_printer_settings";

/* ------------------------------------------------------------------ */
/*  Helpers                                                            */
/* ------------------------------------------------------------------ */
function loadSettings(): PrinterSettings {
  if (typeof window === "undefined") return { receiptPrinter: null, barcodePrinter: null };
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) return JSON.parse(raw) as PrinterSettings;
  } catch {}
  return { receiptPrinter: null, barcodePrinter: null };
}

function persistSettings(s: PrinterSettings) {
  if (typeof window !== "undefined") {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(s));
  }
}

/* ------------------------------------------------------------------ */
/*  Hook                                                               */
/* ------------------------------------------------------------------ */
export function usePrinterSettings() {
  const [printers, setPrinters] = useState<PrinterInfo[]>([]);
  const [loading, setLoading] = useState(true);
  const [settings, setSettings] = useState<PrinterSettings>(loadSettings);

  /* Fetch available printers from print-server / backend */
  const refresh = useCallback(async () => {
    setLoading(true);
    try {
      const result = await getPrinters();
      if (result.success && result.data) {
        const list = result.data as PrinterInfo[];
        setPrinters(list);

        setSettings((prev) => {
          // Keep the user's Printer Settings picks. Only fill a blank slot
          // (first setup). Never overwrite a saved choice just because the
          // printer list refreshed after login — even if that name is missing
          // from the live list for a moment (print server slow / offline).
          const updated = { ...prev };
          let changed = false;

          if (!prev.receiptPrinter) {
            const receipt =
              list.find(isReceiptPrinter) ||
              list.find((p) => p.languageHint === "escpos") ||
              list.find((p) => p.isDefault) ||
              list[0];
            if (receipt) {
              updated.receiptPrinter = receipt.name;
              changed = true;
            }
          }
          if (!prev.barcodePrinter) {
            const labelPrinter =
              list.find(isLabelPrinter) ||
              list.find((p) => p.languageHint === "epl" || p.languageHint === "zpl");
            if (labelPrinter) {
              updated.barcodePrinter = labelPrinter.name;
              changed = true;
            }
          }

          if (changed) persistSettings(updated);
          return changed ? updated : prev;
        });
      }
    } catch (err) {
      console.error("Failed to load printers:", err);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    refresh();
  }, [refresh]);

  /* Setters */
  const setReceiptPrinter = useCallback((name: string) => {
    setSettings((prev) => {
      const next = { ...prev, receiptPrinter: name };
      persistSettings(next);
      return next;
    });
  }, []);

  const setBarcodePrinter = useCallback((name: string) => {
    setSettings((prev) => {
      const next = { ...prev, barcodePrinter: name };
      persistSettings(next);
      return next;
    });
  }, []);

  /* Convenience getters that return full PrinterInfo objects */
  const getReceiptPrinterObj = useCallback((): PrinterInfo | null => {
    if (!settings.receiptPrinter) return null;
    return printers.find((p) => p.name === settings.receiptPrinter) ?? { name: settings.receiptPrinter };
  }, [printers, settings.receiptPrinter]);

  const getBarcodePrinterObj = useCallback((): PrinterInfo | null => {
    if (!settings.barcodePrinter) return null;
    return printers.find((p) => p.name === settings.barcodePrinter) ?? { name: settings.barcodePrinter };
  }, [printers, settings.barcodePrinter]);

  return {
    printers,
    loading,
    settings,
    receiptPrinter: settings.receiptPrinter,
    barcodePrinter: settings.barcodePrinter,
    setReceiptPrinter,
    setBarcodePrinter,
    getReceiptPrinterObj,
    getBarcodePrinterObj,
    refresh,
  };
}
