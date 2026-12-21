"use client";

import { NotFoundChat } from "@/components/search/not-found-chat";
import { localizedText } from "@/lib/product-i18n";
import { useState, useEffect, useMemo } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { Search, SlidersHorizontal, ChevronLeft, ChevronRight, X } from "lucide-react";
import { ProductCard } from "@/components/product/product-card";
import { cn } from "@/lib/utils";
import type { Product, Category } from "@/types";
import { useI18n } from "@/i18n/client";
import { categoryName } from "@/i18n/names";
import { FilterDrawer, FilterOption, FilterSection } from "@/components/filters/filter-ui";

interface SearchResultsProps {
  query: string;
  category: string;
  sort: string;
  page: number;
  minPrice?: number;
  maxPrice?: number;
  inStock: boolean;
  categories: Category[];
}

interface SearchResult {
  results: Product[];
  total: number;
  page: number;
  pageSize: number;
  facets: { categories: Record<string, number> };
}


export function SearchResults({
  query: initialQuery,
  category: initialCategory,
  sort: initialSort,
  page: initialPage,
  minPrice: initialMinPrice,
  maxPrice: initialMaxPrice,
  inStock: initialInStock,
  categories,
}: SearchResultsProps) {
  const router = useRouter();
  const { t, format, locale } = useI18n();
  const S = t.catalog.search;
  const sortOptions = [
    { value: "relevance", label: S.sortRelevance },
    { value: "price_asc", label: S.sortPriceAsc },
    { value: "price_desc", label: S.sortPriceDesc },
    { value: "newest", label: S.sortNewest },
    { value: "rating", label: S.sortRating },
  ];
  const [showFilters, setShowFilters] = useState(false);

  // Local filter state
  const [selectedCategory, setSelectedCategory] = useState(initialCategory);
  const [selectedSort, setSelectedSort] = useState(initialSort);
  const [minPrice, setMinPrice] = useState(initialMinPrice?.toString() || "");
  const [maxPrice, setMaxPrice] = useState(initialMaxPrice?.toString() || "");
  const [inStockOnly, setInStockOnly] = useState(initialInStock);

  // Price inputs search once typing pauses, not on every keystroke.
  const [debouncedMin, setDebouncedMin] = useState(minPrice);
  const [debouncedMax, setDebouncedMax] = useState(maxPrice);
  useEffect(() => {
    const t = setTimeout(() => {
      setDebouncedMin(minPrice);
      setDebouncedMax(maxPrice);
    }, 400);
    return () => clearTimeout(t);
  }, [minPrice, maxPrice]);

  // The request for the current filters; results are kept per request, so a
  // slow older response can never overwrite a newer one.
  const requestQuery = useMemo(() => {
    const params = new URLSearchParams();
    if (initialQuery) params.set("q", initialQuery);
    if (selectedCategory) params.set("category", selectedCategory);
    if (selectedSort) params.set("sort", selectedSort);
    params.set("page", String(initialPage));
    if (debouncedMin) params.set("minPrice", debouncedMin);
    if (debouncedMax) params.set("maxPrice", debouncedMax);
    if (inStockOnly) params.set("inStock", "true");
    return params.toString();
  }, [initialQuery, selectedCategory, selectedSort, initialPage, debouncedMin, debouncedMax, inStockOnly]);

  const [result, setResult] = useState<{ query: string; data: SearchResult | null } | null>(null);
  const loading = result?.query !== requestQuery;
  const data = result?.data ?? null;

  useEffect(() => {
    let active = true;
    fetch(`/api/search?${requestQuery}`)
      .then((res) => res.json())
      .then((json: SearchResult) => active && setResult({ query: requestQuery, data: json }))
      .catch(() => active && setResult({ query: requestQuery, data: null }));
    return () => {
      active = false;
    };
  }, [requestQuery]);

  function updateUrl(key: string, value: string) {
    const params = new URLSearchParams(window.location.search);
    if (value) params.set(key, value);
    else params.delete(key);
    params.delete("page"); // Reset to page 1 on filter change
    router.push(`/search?${params.toString()}`);
  }

  function applyFilters() {
    if (selectedCategory !== initialCategory) updateUrl("category", selectedCategory);
    if (selectedSort !== initialSort) updateUrl("sort", selectedSort);
    if (minPrice) updateUrl("minPrice", minPrice);
    if (maxPrice) updateUrl("maxPrice", maxPrice);
    if (inStockOnly) updateUrl("inStock", "true");
    setShowFilters(false);
  }

  function handlePageChange(newPage: number) {
    const params = new URLSearchParams(window.location.search);
    params.set("page", String(newPage));
    router.push(`/search?${params.toString()}`);
  }

  const totalPages = data ? Math.ceil(data.total / data.pageSize) : 0;
  const products = data?.results || [];

  // Map raw DB rows to Product type
  const mappedProducts: Product[] = (products as unknown as Record<string, unknown>[]).map((p) => ({
    id: p.id as string,
    slug: p.slug as string,
    ...localizedText({ name: p.name as string, description: p.description as string }, p.translations, locale),
    category: p.category as string,
    categorySlug: p.category_slug as string,
    subCategory: (p.sub_category as string) || null,
    subCategorySlug: (p.sub_category_slug as string) || null,
    images: (p.images as string[]) || [],
    videoUrl: (p.video_url as string) || null,
    originCountry: p.origin_country as string,
    moq: p.moq as number,
    priceTiers: (p.price_tiers as Product["priceTiers"]) || [],
    stockStatus: p.stock_status as Product["stockStatus"],
    badges: (p.badges as Product["badges"]) || [],
    specs: (p.specs as Product["specs"]) || [],
    shippingEstimate: p.shipping_estimate ? parseFloat(p.shipping_estimate as string) : 0,
    importTaxEstimate: p.import_tax_rate ? Number(p.import_tax_rate) : 0,
    deliveryEstimate: p.delivery_days_min && p.delivery_days_max
      ? `${p.delivery_days_min}-${p.delivery_days_max} days`
      : "15-30 days",
    featured: p.featured as boolean,
    rating: Number(p.rating),
    reviewCount: p.review_count as number,
  }));

  return (
    <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8 py-8">
      {/* Search header */}
      <div className="mb-6">
        <h1 className="text-2xl font-bold text-navy tracking-tight">
          {initialQuery ? format(S.resultsFor, { q: initialQuery }) : S.allProducts}
        </h1>
        <p className="mt-1 text-sm text-text-secondary">
          {loading ? S.searching : format(S.found, { n: data?.total || 0 })}
        </p>
      </div>

      {/* Toolbar */}
      <div className="flex items-center justify-between mb-6">
        <button
          onClick={() => setShowFilters(true)}
          className="flex h-11 items-center gap-2 rounded-full border border-navy bg-navy px-5 text-sm font-semibold text-white transition-colors hover:bg-navy-light"
        >
          <SlidersHorizontal className="h-4 w-4" />
          {S.filters}
        </button>

        <select
          value={selectedSort}
          onChange={(e) => {
            setSelectedSort(e.target.value);
            updateUrl("sort", e.target.value);
          }}
          className="h-11 cursor-pointer rounded-full border border-border bg-surface px-5 text-sm focus:border-brand focus:outline-none"
        >
          {sortOptions.map((opt) => (
            <option key={opt.value} value={opt.value}>{opt.label}</option>
          ))}
        </select>
      </div>

      <div className="flex gap-6">
        {/* Filters: slide-over panel, so the results grid never moves */}
        <FilterDrawer
          open={showFilters}
          onClose={() => setShowFilters(false)}
          title={S.filters}
          closeLabel={t.catalog.list.closeFilters}
          footer={
            <div className="flex gap-3">
              <button
                onClick={() => {
                  setSelectedCategory("");
                  setMinPrice("");
                  setMaxPrice("");
                  setInStockOnly(false);
                  router.push(`/search?${new URLSearchParams(initialQuery ? { q: initialQuery } : {}).toString()}`);
                  setShowFilters(false);
                }}
                className="h-12 rounded-full border border-border px-5 text-sm font-medium text-navy transition-colors hover:bg-surface-secondary"
              >
                {t.catalog.list.clear}
              </button>
              <button
                onClick={applyFilters}
                className="h-12 flex-1 rounded-full bg-brand text-sm font-semibold text-white shadow-[var(--shadow-button)] transition-colors hover:bg-brand-hover"
              >
                {S.apply}
              </button>
            </div>
          }
        >
          <FilterSection title={S.category}>
            <FilterOption
              label={S.allCategories}
              active={!selectedCategory}
              onClick={() => {
                setSelectedCategory("");
                updateUrl("category", "");
              }}
            />
            {categories.map((cat) => (
              <FilterOption
                key={cat.id}
                label={categoryName(t, cat.slug, cat.name)}
                count={data?.facets?.categories?.[cat.name]}
                active={selectedCategory === cat.slug}
                onClick={() => {
                  setSelectedCategory(cat.slug);
                  updateUrl("category", cat.slug);
                }}
              />
            ))}
          </FilterSection>

          <FilterSection title={S.priceRange}>
            <div className="flex gap-2">
              <input type="number" inputMode="decimal" value={minPrice} onChange={(e) => setMinPrice(e.target.value)} placeholder={S.min} className="h-11 w-full rounded-full border border-border bg-surface px-4 text-sm focus:border-brand focus:outline-none focus:ring-2 focus:ring-brand/20" />
              <input type="number" inputMode="decimal" value={maxPrice} onChange={(e) => setMaxPrice(e.target.value)} placeholder={S.max} className="h-11 w-full rounded-full border border-border bg-surface px-4 text-sm focus:border-brand focus:outline-none focus:ring-2 focus:ring-brand/20" />
            </div>
          </FilterSection>

          <FilterSection title={t.catalog.list.availability}>
            <FilterOption
              label={S.inStockOnly}
              active={inStockOnly}
              onClick={() => {
                setInStockOnly(!inStockOnly);
                updateUrl("inStock", !inStockOnly ? "true" : "");
              }}
            />
          </FilterSection>
        </FilterDrawer>

        {/* Results grid */}
        <div className="flex-1">
          {loading ? (
            <div className="flex items-center justify-center py-20">
              <div className="h-10 w-10 animate-spin rounded-full border-2 border-brand border-t-transparent" />
            </div>
          ) : mappedProducts.length > 0 ? (
            <>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4">
                {mappedProducts.map((product) => (
                  <ProductCard key={product.id} product={product} />
                ))}
              </div>

              {/* Pagination */}
              {totalPages > 1 && (
                <div className="flex items-center justify-center gap-2 mt-8">
                  <button
                    onClick={() => handlePageChange(initialPage - 1)}
                    aria-label={S.previousPage}
                    disabled={initialPage <= 1}
                    className="flex h-9 w-9 items-center justify-center rounded-[var(--radius-sm)] border border-border text-text-secondary hover:bg-surface-secondary disabled:opacity-30"
                  >
                    <ChevronLeft className="h-4 w-4" />
                  </button>
                  {Array.from({ length: Math.min(totalPages, 7) }, (_, i) => {
                    const pageNum = i + 1;
                    return (
                      <button
                        key={pageNum}
                        onClick={() => handlePageChange(pageNum)}
                        className={cn(
                          "flex h-9 w-9 items-center justify-center rounded-[var(--radius-sm)] text-sm font-medium transition-colors",
                          pageNum === initialPage
                            ? "bg-brand text-white"
                            : "border border-border text-text-secondary hover:bg-surface-secondary"
                        )}
                      >
                        {pageNum}
                      </button>
                    );
                  })}
                  <button
                    onClick={() => handlePageChange(initialPage + 1)}
                    aria-label={S.nextPage}
                    disabled={initialPage >= totalPages}
                    className="flex h-9 w-9 items-center justify-center rounded-[var(--radius-sm)] border border-border text-text-secondary hover:bg-surface-secondary disabled:opacity-30"
                  >
                    <ChevronRight className="h-4 w-4" />
                  </button>
                </div>
              )}
            </>
          ) : (
            <div className="py-12">
              <p className="mb-6 text-center text-sm text-text-secondary">
                {initialQuery
                  ? format(S.emptyQuery, { q: initialQuery })
                  : S.emptyNoQuery}
              </p>
              <NotFoundChat />
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
