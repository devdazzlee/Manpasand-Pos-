"use client";

import { useEffect } from "react";
import { keepPreviousData, useQuery, useQueryClient } from "@tanstack/react-query";

import { qk } from "@/lib/query/query-keys";
import { STALE_TIME } from "@/lib/query/query-client";
import {
  fetchProducts,
  fetchAllPosProducts,
  readPosCatalogCache,
  fetchProductCostHistory,
  type ProductQuery,
  type PosProduct,
} from "@/lib/api/products";

const EMPTY: PosProduct[] = [];

/** Cost history + running weighted-average cost for one product. */
export function useProductCostHistory(id: string | null, options?: { enabled?: boolean }) {
  return useQuery({
    queryKey: ["products", "cost-history", id ?? ""] as const,
    queryFn: ({ signal }) => fetchProductCostHistory(id as string, signal),
    staleTime: STALE_TIME.volatile,
    enabled: Boolean(id) && (options?.enabled ?? true),
  });
}

/**
 * Paginated / filtered product list for the POS grid.
 *
 * - One cache entry per unique filter combo (search + category + page…), so the
 *   same query fired from two places de-dupes to a single request.
 * - `keepPreviousData` keeps the current grid on screen while the next
 *   search/page loads instead of flashing empty.
 * - `signal` cancels the in-flight request when the filters change again.
 */
export function useProducts(params: ProductQuery, options?: { enabled?: boolean }) {
  const query = useQuery({
    queryKey: qk.products.list(params as Record<string, unknown>),
    queryFn: ({ signal }) => fetchProducts(params, signal),
    staleTime: STALE_TIME.catalog,
    placeholderData: keepPreviousData,
    enabled: options?.enabled ?? true,
  });

  return {
    ...query,
    products: query.data?.data ?? EMPTY,
    meta: query.data?.meta ?? null,
    /** True only on the very first load — use for skeletons, not for refetches. */
    isFirstLoad: query.isPending,
    /** True while a background search/page change resolves. */
    isRefreshing: query.isFetching && !query.isPending,
  };
}

/**
 * The full sellable POS catalog for one billing branch.
 *
 * Stock numbers are always that branch's on-hand qty — never an all-branch sum.
 * Pass `branchId` from the New Sale branch picker (or the locked JWT branch).
 */
export function useAllPosProducts(options?: { enabled?: boolean; branchId?: string | null }) {
  const qc = useQueryClient();
  const enabled = options?.enabled ?? true;
  const branchId = options?.branchId?.trim() || null;
  const catalogKey = qk.products.posCatalog(branchId);

  // Seed from the offline cache once, if React Query has nothing yet. Marked
  // stale (updatedAt: 0) so the network revalidation still runs on mount.
  useEffect(() => {
    if (!enabled) return;
    if (qc.getQueryData(catalogKey)) return;
    let cancelled = false;
    readPosCatalogCache(branchId).then((cached) => {
      if (cancelled || cached.length === 0) return;
      if (qc.getQueryData(catalogKey)) return;
      qc.setQueryData(catalogKey, cached, { updatedAt: 0 });
    });
    return () => {
      cancelled = true;
    };
  }, [qc, enabled, catalogKey, branchId]);

  const query = useQuery({
    queryKey: catalogKey,
    queryFn: () => fetchAllPosProducts(branchId),
    staleTime: 5 * 60_000,
    gcTime: 30 * 60_000,
    enabled,
  });

  return {
    ...query,
    products: query.data ?? EMPTY,
    /** No cached catalog yet — show skeletons. Once seeded from IndexedDB this
     *  is false even while the first network fetch is still in flight. */
    isFirstLoad: query.isPending && (query.data ?? EMPTY).length === 0,
    isRefreshing: query.isFetching && !query.isPending,
  };
}
