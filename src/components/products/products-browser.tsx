"use client";

import { NotFoundChat } from "@/components/search/not-found-chat";
import { CameraSearchButton } from "@/components/search/camera-search";

import { useEffect, useMemo, useRef, useState, useTransition } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { Loader2, Search, SlidersHorizontal, X, Package } from "lucide-react";
import { Navbar } from "@/components/layout/navbar";
import { Footer } from "@/components/layout/footer";
import { ProductCard } from "@/components/product/product-card";
import type { Product, Category, SubCategory, StockStatus } from "@/types";
import { useI18n } from "@/i18n/client";
import { categoryName, subCategoryName } from "@/i18n/names";
import { FilterChip, FilterDrawer, FilterOption, FilterSection } from "@/components/filters/filter-ui";

const stockStatuses: StockStatus[] = [
  "In Stock",
  "Low Stock",
  "Out of Stock",
  "Pre-Order",
];

/** URL parameters the list reads (also sent to /api/products for "Show more"). */
const LIST_PARAMS = ["category", "sub", "stock", "filter", "sort", "q"] as const;

/**
 * The server sends the first 48 products matching the address
 * (/products?category=…&sub=…&stock=…&sort=…&q=…), already filtered and
 * sorted. Changing a filter changes the address, and the server sends the
 * new first page; "Show more" asks /api/products for the next 48.
 */
export function ProductsBrowser({
  initial,
  categories,
  subCategories,
}: {
  initial: { items: Product[]; total: number };
  categories: Category[];
  subCategories: SubCategory[];
}) {
  const searchParams = useSearchParams();
  const pathname = usePathname();
  const router = useRouter();
  const { t, format, locale } = useI18n();
  const L = t.catalog.list;
  const [isPending, startTransition] = useTransition();

  const selectedCategory = searchParams.get("category") || "all";
  const selectedSubCategory = searchParams.get("sub") || "all";
  const selectedStock = searchParams.get("stock") || "all";
  const sortBy = searchParams.get("sort") || "featured";
  const urlSearch = searchParams.get("q") || "";

  const [search, setSearch] = useState(urlSearch);
  const [showFilters, setShowFilters] = useState(false);

  /** Changes some list parameters ("all" or "" removes one) and loads that list. */
  const setParams = (changes: Partial<Record<(typeof LIST_PARAMS)[number], string>>) => {
    const next = new URLSearchParams(searchParams.toString());
    for (const [k, v] of Object.entries(changes)) {
      if (!v || v === "all" || (k === "sort" && v === "featured")) next.delete(k);
      else next.set(k, v);
    }
    const qs = next.toString();
    startTransition(() => router.replace(qs ? `${pathname}?${qs}` : pathname, { scroll: false }));
  };

  // The search box asks the server 0.3 s after typing stops.
  const typed = useRef(false);
  useEffect(() => {
    if (!typed.current) return;
    const id = setTimeout(() => setParams({ q: search.trim() }), 300);
    return () => clearTimeout(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only when the text changes
  }, [search]);
  const onSearch = (value: string) => {
    typed.current = true;
    setSearch(value);
  };

  const activeCount = [selectedCategory !== "all", selectedSubCategory !== "all", selectedStock !== "all"].filter(Boolean).length;
  const clearFilters = () => setParams({ category: "all", sub: "all", stock: "all" });

  // Pages added with "Show more", for the list currently in the address.
  const listKey = LIST_PARAMS.map((k) => searchParams.get(k) ?? "").join("|");
  const [more, setMore] = useState<{ key: string; items: Product[] }>({ key: "", items: [] });
  const [loadingMore, setLoadingMore] = useState(false);
  const [moreError, setMoreError] = useState(false);
  const shownProducts = useMemo(
    () => (more.key === listKey ? [...initial.items, ...more.items] : initial.items),
    [initial.items, more, listKey]
  );
  const total = initial.total;

  async function showMore() {
    setLoadingMore(true);
    setMoreError(false);
    try {
      const params = new URLSearchParams();
      for (const k of LIST_PARAMS) {
        const v = searchParams.get(k);
        if (v) params.set(k, v);
      }
      params.set("offset", String(shownProducts.length));
      params.set("lang", locale);
      const res = await fetch(`/api/products?${params}`);
      if (!res.ok) throw new Error(String(res.status));
      const json = (await res.json()) as { items: Product[] };
      const loaded = more.key === listKey ? more.items : [];
      setMore({ key: listKey, items: [...loaded, ...json.items] });
    } catch {
      setMoreError(true);
    } finally {
      setLoadingMore(false);
    }
  }

  const availableSubCategories = useMemo(() => {
    if (selectedCategory === "all") return [];
    return subCategories.filter((sc) => sc.categorySlug === selectedCategory);
  }, [selectedCategory, subCategories]);

  const activeCategory = categories.find((c) => c.slug === selectedCategory);
  const activeCategoryName =
    selectedCategory === "all" || !activeCategory
      ? L.allProducts
      : categoryName(t, activeCategory.slug, activeCategory.name);

  // Same filter contents for the desktop sidebar and the mobile slide-over.
  const filterPanel = (
    <>
      <FilterSection title={L.categories}>
        <FilterOption
          label={L.allCategories}
          active={selectedCategory === "all"}
          onClick={() => setParams({ category: "all", sub: "all" })}
        />
        {categories.map((cat) => (
          <FilterOption
            key={cat.id}
            label={categoryName(t, cat.slug, cat.name)}
            count={cat.productCount}
            active={selectedCategory === cat.slug}
            onClick={() => setParams({ category: cat.slug, sub: "all" })}
          />
        ))}
      </FilterSection>

      {availableSubCategories.length > 0 && (
        <FilterSection title={L.subCategories}>
          <FilterOption label={L.allSubCategories} active={selectedSubCategory === "all"} onClick={() => setParams({ sub: "all" })} />
          {availableSubCategories.map((subCat) => (
            <FilterOption
              key={subCat.id}
              label={subCategoryName(t, subCat.slug, subCat.name)}
              count={subCat.productCount}
              active={selectedSubCategory === subCat.slug}
              onClick={() => setParams({ sub: subCat.slug })}
            />
          ))}
        </FilterSection>
      )}

      <FilterSection title={L.availability}>
        <FilterOption label={L.all} active={selectedStock === "all"} onClick={() => setParams({ stock: "all" })} />
        {stockStatuses.map((status) => (
          <FilterOption
            key={status}
            label={t.catalog.stock[status]}
            active={selectedStock === status}
            onClick={() => setParams({ stock: status })}
          />
        ))}
      </FilterSection>
    </>
  );

  return (
    <>
      <Navbar />
      <main className="min-h-screen pt-16">
        {/* Page Header */}
        <div className="border-b border-border bg-surface">
          <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8 py-8">
            <div className="flex items-center gap-2 text-sm text-text-secondary mb-2">
              <Package className="h-4 w-4" />
              <span>{L.home}</span>
              <span>/</span>
              <span className="text-text-primary font-medium">{L.products}</span>
            </div>
            <h1 className="text-3xl font-bold text-navy tracking-tight">
              {activeCategoryName}
            </h1>
            <p className="mt-2 text-text-secondary">
              {L.lead}{" "}
              {total === 1 ? L.foundOne : format(L.found, { n: total })}
            </p>
          </div>
        </div>

        <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8 py-8">
          {/* Search, sort and (below desktop) the filters button */}
          <div className="mb-4 flex flex-col gap-3 sm:flex-row">
            <div className="relative flex-1">
              <Search className="absolute left-4 top-1/2 h-4 w-4 -translate-y-1/2 text-text-disabled" />
              <input
                type="text"
                placeholder={L.searchPlaceholder}
                value={search}
                onChange={(e) => onSearch(e.target.value)}
                className="h-12 w-full rounded-full border border-border bg-surface pl-11 pr-20 text-sm text-text-primary placeholder:text-text-disabled transition-all focus:border-brand focus:outline-none focus:ring-2 focus:ring-brand/20"
              />
              <div className="absolute right-2 top-1/2 flex -translate-y-1/2 items-center gap-0.5">
                {search && (
                  <button
                    onClick={() => onSearch("")}
                    aria-label={L.clear}
                    className="flex h-8 w-8 items-center justify-center rounded-full text-text-disabled hover:bg-surface-secondary hover:text-text-primary"
                  >
                    <X className="h-4 w-4" />
                  </button>
                )}
                {/* The only search box on this page: photo search lives here too */}
                <CameraSearchButton />
              </div>
            </div>
            <div className="flex gap-3">
              <select
                value={sortBy}
                onChange={(e) => setParams({ sort: e.target.value })}
                className="h-12 flex-1 cursor-pointer rounded-full border border-border bg-surface px-5 text-sm text-text-primary focus:border-brand focus:outline-none sm:flex-none"
              >
                <option value="featured">{L.sortFeatured}</option>
                <option value="price-low">{L.sortPriceLow}</option>
                <option value="price-high">{L.sortPriceHigh}</option>
                <option value="rating">{L.sortRating}</option>
              </select>
              <button
                onClick={() => setShowFilters(true)}
                className="relative flex h-12 items-center gap-2 rounded-full border border-navy bg-navy px-5 text-sm font-semibold text-white transition-colors hover:bg-navy-light lg:hidden"
              >
                <SlidersHorizontal className="h-4 w-4" />
                {L.filters}
                {activeCount > 0 && (
                  <span className="flex h-5 min-w-5 items-center justify-center rounded-full bg-brand px-1.5 text-[11px] font-bold">
                    {activeCount}
                  </span>
                )}
              </button>
            </div>
          </div>

          {/* Active filters */}
          {activeCount > 0 && (
            <div className="mb-6 flex flex-wrap items-center gap-2">
              <span className="text-[11px] font-semibold uppercase tracking-[0.18em] text-text-secondary">{L.activeFilters}</span>
              {selectedCategory !== "all" && (
                <FilterChip
                  label={activeCategoryName}
                  removeLabel={L.clear}
                  onRemove={() => setParams({ category: "all", sub: "all" })}
                />
              )}
              {selectedSubCategory !== "all" && (
                <FilterChip
                  label={(() => {
                    const sc = availableSubCategories.find((x) => x.slug === selectedSubCategory);
                    return sc ? subCategoryName(t, sc.slug, sc.name) : selectedSubCategory;
                  })()}
                  removeLabel={L.clear}
                  onRemove={() => setParams({ sub: "all" })}
                />
              )}
              {selectedStock !== "all" && (
                <FilterChip
                  label={t.catalog.stock[selectedStock as StockStatus] ?? selectedStock}
                  removeLabel={L.clear}
                  onRemove={() => setParams({ stock: "all" })}
                />
              )}
              <button onClick={clearFilters} className="ml-1 text-xs font-medium text-brand underline-offset-2 hover:underline">
                {L.clearFilters}
              </button>
            </div>
          )}

          <div className="flex items-start gap-8">
            {/* Desktop: sidebar that stays in view while scrolling */}
            <aside className="sticky top-24 hidden max-h-[calc(100vh-7rem)] w-64 shrink-0 overflow-y-auto rounded-[20px] border border-border bg-surface px-5 py-1 lg:block">
              {filterPanel}
            </aside>

            {/* Mobile & tablet: slide-over panel — the grid never moves */}
            <FilterDrawer
              open={showFilters}
              onClose={() => setShowFilters(false)}
              title={L.filters}
              closeLabel={L.closeFilters}
              footer={
                <div className="flex gap-3">
                  <button
                    onClick={clearFilters}
                    disabled={activeCount === 0}
                    className="h-12 rounded-full border border-border px-5 text-sm font-medium text-navy transition-colors hover:bg-surface-secondary disabled:opacity-40"
                  >
                    {L.clear}
                  </button>
                  <button
                    onClick={() => setShowFilters(false)}
                    className="h-12 flex-1 rounded-full bg-brand text-sm font-semibold text-white shadow-[var(--shadow-button)] transition-colors hover:bg-brand-hover"
                  >
                    {total === 1 ? L.showResultsOne : format(L.showResults, { n: total })}
                  </button>
                </div>
              }
            >
              {filterPanel}
            </FilterDrawer>

            {/* Product Grid */}
            <div className={`relative flex-1 transition-opacity ${isPending ? "opacity-50" : ""}`} aria-busy={isPending}>
              {isPending && <Loader2 className="absolute left-1/2 top-10 z-10 h-7 w-7 -translate-x-1/2 animate-spin text-brand" />}
              {shownProducts.length > 0 ? (
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4">
                  {shownProducts.map((product) => (
                    <ProductCard key={product.id} product={product} />
                  ))}
                  {total > shownProducts.length && (
                    <div className="col-span-full flex flex-col items-center gap-2 pt-4">
                      <button
                        onClick={showMore}
                        disabled={loadingMore}
                        className="flex h-11 items-center gap-2 rounded-full border border-border bg-surface px-6 text-sm font-semibold text-navy transition-colors hover:bg-surface-secondary disabled:opacity-60"
                      >
                        {loadingMore && <Loader2 className="h-4 w-4 animate-spin" />}
                        {format(L.showMore, { n: total - shownProducts.length })}
                      </button>
                      {moreError && <p role="alert" className="text-sm text-error">{t.admin.common.failed}</p>}
                    </div>
                  )}
                </div>
              ) : (
                <NotFoundChat className="my-12">
                  <button
                    onClick={() => {
                      setSearch("");
                      typed.current = false;
                      startTransition(() => router.replace(pathname, { scroll: false }));
                    }}
                    className="mt-4 text-sm font-medium text-brand hover:text-brand-hover"
                  >
                    {L.clearFilters}
                  </button>
                </NotFoundChat>
              )}
            </div>
          </div>
        </div>
      </main>
      <Footer />
    </>
  );
}