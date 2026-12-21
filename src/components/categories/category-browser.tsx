"use client";

import { NotFoundChat } from "@/components/search/not-found-chat";
import Image from "next/image";
import Link from "next/link";
import { useState } from "react";
import { usePathname } from "next/navigation";
import { ChevronRight, Package, ArrowRight, Loader2 } from "lucide-react";
import { Navbar } from "@/components/layout/navbar";
import { Footer } from "@/components/layout/footer";
import { ProductCard } from "@/components/product/product-card";
import { cn } from "@/lib/utils";
import type { Product, Category, SubCategory } from "@/types";
import { useI18n } from "@/i18n/client";
import { categoryName, subCategoryName } from "@/i18n/names";

export function CategoryBrowser({
  category,
  subCategories,
  subCategory,
  initial,
  allCategories,
}: {
  category: Category;
  subCategories: SubCategory[];
  /** Set on /categories/<category>/<sub>. */
  subCategory?: SubCategory | null;
  /** The first 48 products of this (sub-)category and how many there are in all. */
  initial: { items: Product[]; total: number };
  allCategories: Category[];
}) {
  const { t, format, locale } = useI18n();
  const C = t.catalog.category;
  const name = categoryName(t, category.slug, category.name);

  // Each sub-category has its own page (/categories/<category>/<sub>): the
  // buttons are real links, and each page arrives with its first 48 products.
  const pathname = usePathname() ?? "";
  const base = `/categories/${category.slug}`;
  const at = pathname.indexOf(base);
  const prefix = at > 0 ? pathname.slice(0, at) : ""; // "/en" for English, "" for French
  const selected = subCategory ?? null;
  const selectedSubCategory = selected?.slug ?? "all";
  const subHref = (slug?: string) => `${prefix}${base}${slug ? `/${encodeURIComponent(slug)}` : ""}`;

  // "Show more": the next 48 from /api/products.
  // Kept with the list it extends: a new list from the server starts again at 48.
  const [extra, setExtra] = useState<{ list: typeof initial; items: Product[] }>({ list: initial, items: [] });
  const more = extra.list === initial ? extra.items : [];
  const [loadingMore, setLoadingMore] = useState(false);
  const [moreError, setMoreError] = useState(false);
  const categoryProducts = [...initial.items, ...more];
  async function showMore() {
    setLoadingMore(true);
    setMoreError(false);
    try {
      const params = new URLSearchParams({ category: category.slug, offset: String(categoryProducts.length), lang: locale });
      if (selected) params.set("sub", selected.slug);
      const res = await fetch(`/api/products?${params}`);
      if (!res.ok) throw new Error(String(res.status));
      const json = (await res.json()) as { items: Product[] };
      setExtra({ list: initial, items: [...more, ...json.items] });
    } catch {
      setMoreError(true);
    } finally {
      setLoadingMore(false);
    }
  }
  const selectedName = selected ? subCategoryName(t, selected.slug, selected.name) : null;

  return (
    <>
      <Navbar />
      <main className="min-h-screen pt-16">
        {/* Breadcrumb */}
        <div className="border-b border-border bg-surface">
          <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8 py-4">
            <nav className="flex items-center gap-1.5 text-sm text-text-secondary">
              <Link href="/" className="hover:text-brand">
                {t.catalog.list.home}
              </Link>
              <ChevronRight className="h-3.5 w-3.5" />
              <Link href="/products" className="hover:text-brand">
                {t.catalog.list.products}
              </Link>
              <ChevronRight className="h-3.5 w-3.5" />
              {selectedName ? (
                <>
                  <Link href={subHref()} className="hover:text-brand">
                    {name}
                  </Link>
                  <ChevronRight className="h-3.5 w-3.5" />
                  <span className="text-text-primary font-medium">{selectedName}</span>
                </>
              ) : (
                <span className="text-text-primary font-medium">{name}</span>
              )}
            </nav>
          </div>
        </div>

        {/* Category Hero */}
        <div className="relative overflow-hidden border-b border-border">
          <div className="relative h-48 sm:h-64">
            {category.image ? (
              <Image
                src={category.image}
                alt={name}
                fill
                sizes="100vw"
                className="object-cover"
                priority
              />
            ) : (
              <div className="absolute inset-0 gradient-dark" />
            )}
            <div className="absolute inset-0 bg-gradient-to-r from-navy/80 to-navy/40" />
            <div className="absolute inset-0 flex items-center">
              <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8 w-full">
                <div className="flex items-center gap-3 mb-2">
                  <div className="flex h-12 w-12 items-center justify-center rounded-[var(--radius-md)] bg-white/10 backdrop-blur-sm">
                    <Package className="h-6 w-6 text-gold" />
                  </div>
                </div>
                {selectedName && <p className="text-sm font-medium text-white/70">{name}</p>}
                <h1 className="text-3xl sm:text-4xl font-bold text-white tracking-tight">
                  {selectedName ?? name}
                </h1>
                <p className="mt-2 text-white/70 text-sm sm:text-base">
                  {format(C.available, { n: selected ? selected.productCount : category.productCount })}
                </p>
              </div>
            </div>
          </div>
        </div>

        {/* Sub-Categories Filter Bar */}
        {subCategories.length > 0 && (
          <div className="border-b border-border bg-surface">
            <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8 py-4">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-sm font-semibold text-navy mr-2">{C.subCategories}</span>
                <Link
                  href={subHref()}
                 
                  aria-current={selectedSubCategory === "all" ? "page" : undefined}
                  className={cn(
                    "rounded-full px-3 py-1.5 text-xs font-medium transition-colors",
                    selectedSubCategory === "all"
                      ? "bg-brand text-white"
                      : "bg-surface-secondary text-text-secondary hover:bg-border"
                  )}
                >
                  {C.all}
                </Link>
                {subCategories.map((subCat) => (
                  <Link
                    key={subCat.id}
                    href={subHref(subCat.slug)}
                    aria-current={selectedSubCategory === subCat.slug ? "page" : undefined}
                    className={cn(
                      "rounded-full px-3 py-1.5 text-xs font-medium transition-colors",
                      selectedSubCategory === subCat.slug
                        ? "bg-brand text-white"
                        : "bg-surface-secondary text-text-secondary hover:bg-border"
                    )}
                  >
                    {subCategoryName(t, subCat.slug, subCat.name)}
                    <span className="ml-1 opacity-60">({subCat.productCount})</span>
                  </Link>
                ))}
              </div>
            </div>
          </div>
        )}

        {/* Products Grid */}
        <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8 py-8">
          {categoryProducts.length > 0 ? (
            <>
              <div className="flex items-center justify-between mb-6">
                <p className="text-sm text-text-secondary">
                  {initial.total === 1 ? C.showingOne : format(C.showing, { n: initial.total })}
                </p>
                <Link
                  href="/products"
                  className="flex items-center gap-1.5 text-sm font-medium text-brand hover:text-brand-hover"
                >
                  {C.viewAll}
                  <ArrowRight className="h-4 w-4" />
                </Link>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4">
                {categoryProducts.map((product) => (
                  <ProductCard key={product.id} product={product} />
                ))}
              </div>
              {initial.total > categoryProducts.length && (
                <div className="flex flex-col items-center gap-2 pt-6">
                  <button
                    onClick={showMore}
                    disabled={loadingMore}
                    className="flex h-11 items-center gap-2 rounded-full border border-border bg-surface px-6 text-sm font-semibold text-navy transition-colors hover:bg-surface-secondary disabled:opacity-60"
                  >
                    {loadingMore && <Loader2 className="h-4 w-4 animate-spin" />}
                    {format(t.catalog.list.showMore, { n: initial.total - categoryProducts.length })}
                  </button>
                  {moreError && <p role="alert" className="text-sm text-error">{t.admin.common.failed}</p>}
                </div>
              )}
            </>
          ) : (
            <NotFoundChat className="my-12" />
          )}

          {/* Other Categories */}
          <div className="mt-16 pt-8 border-t border-border">
            <h2 className="text-lg font-bold text-navy mb-4">
              {C.browseOther}
            </h2>
            <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-3">
              {allCategories
                .filter((c) => c.slug !== category.slug)
                .map((cat) => (
                  <Link
                    key={cat.id}
                    href={`/categories/${cat.slug}`}
                    className="group flex flex-col items-center gap-2 p-4 rounded-[var(--radius-lg)] border border-border bg-surface hover:border-brand/30 hover:shadow-[var(--shadow-card)] transition-all"
                  >
                    <div className="relative h-12 w-12 overflow-hidden rounded-[var(--radius-sm)]">
                      {cat.image ? (
                        <Image
                          src={cat.image}
                          alt={categoryName(t, cat.slug, cat.name)}
                          fill
                          sizes="48px"
                          className="object-cover"
                        />
                      ) : (
                        <div className="flex h-full items-center justify-center bg-surface-secondary">
                          <Package className="h-6 w-6 text-text-disabled" />
                        </div>
                      )}
                    </div>
                    <span className="text-xs font-medium text-text-primary text-center group-hover:text-brand transition-colors">
                      {categoryName(t, cat.slug, cat.name)}
                    </span>
                  </Link>
                ))}
            </div>
          </div>
        </div>
      </main>
      <Footer />
    </>
  );
}

export function CategoryNotFound() {
  const { t } = useI18n();
  const C = t.catalog.category;
  return (
    <>
      <Navbar />
      <main className="min-h-screen pt-16 flex items-center justify-center">
        <div className="text-center">
          <h1 className="text-2xl font-bold text-navy mb-2">
            {C.notFoundTitle}
          </h1>
          <p className="text-text-secondary mb-4">
            {C.notFoundText}
          </p>
          <Link
            href="/products"
            className="inline-flex h-11 items-center justify-center gap-2 rounded-[var(--radius-button)] bg-brand px-6 text-sm font-semibold text-white hover:bg-brand-hover transition-colors"
          >
            {C.browseAll}
          </Link>
        </div>
      </main>
      <Footer />
    </>
  );
}