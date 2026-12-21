"use client";

import { useState, useTransition, useRef, useCallback, useEffect } from "react";
import Image from "next/image";
import { useRouter } from "next/navigation";
import {
  Package,
  Plus,
  Search,
  Edit2,
  Trash2,
  Star,
  X,
  Upload,
  ChevronLeft,
  ChevronRight,
  Link as LinkIcon,
  Video,
  Trash,
  FileSpreadsheet,
  ImagePlus,
} from "lucide-react";
import { ProductImport } from "@/components/admin/product-import";
import { PhotoIndexButton, TranslationFields, indexPendingPhotos, readTranslations } from "@/components/admin/product-translations";
import { Card } from "@/components/ui/card";
import { formatPrice, cn } from "@/lib/utils";
import { useCurrency } from "@/lib/currency-context";
import { PriceCalculator } from "@/components/admin/price-calculator";
import {
  createProduct,
  updateProduct,
  deleteProduct,
  deleteProductVideo,
  bulkUpdateProducts,
  type BulkProductAction,
} from "@/app/actions/crud";
import type { Product, Category, SubCategory, PriceTier } from "@/types";
import { uploadProductImage, uploadProductVideoFile, type MediaResult } from "@/lib/product-media";
import { slugify } from "@/lib/slug";
import { useI18n } from "@/i18n/client";
import { categoryName, subCategoryName } from "@/i18n/names";

interface ProductsManagerProps {
  products: Product[];
  /** Imported from CSV, waiting for photos (hidden from the shop). */
  drafts?: Product[];
  categories: Category[];
  subCategories: SubCategory[];
}

export function ProductsManager({
  products: initialProducts,
  drafts: initialDrafts = [],
  categories,
  subCategories,
}: ProductsManagerProps) {
  const { formatPrice: formatCurrencyPrice } = useCurrency();
  const { t, format } = useI18n();
  const P = t.adminCatalog.products;
  const C = t.admin.common;
  const router = useRouter();
  const [confirmingDelete, setConfirmingDelete] = useState<Product | null>(null);
  const [showImport, setShowImport] = useState(false);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [bulkChoice, setBulkChoice] = useState("");
  const B = t.ops.bulk;
  const [notice, setNotice] = useState<string | null>(null);
  // Drafts are kept in local state too, so adding a photo to one moves it to
  // the product list without reloading the whole catalogue from the server.
  const [drafts, setDrafts] = useState(initialDrafts);
  const isDraft = (p: Product | null) => !!p && drafts.some((d) => d.id === p.id);
  const stock = t.catalog.stock as Record<string, string>;
  const [products, setProducts] = useState(initialProducts);
  const [search, setSearch] = useState("");
  const [categoryFilter, setCategoryFilter] = useState("all");

  // When the server sends a fresh list (after router.refresh), start from it.
  // Done during render rather than in an effect, which would render twice.
  const [syncedFrom, setSyncedFrom] = useState(initialProducts);
  const [syncedDraftsFrom, setSyncedDraftsFrom] = useState(initialDrafts);
  if (syncedFrom !== initialProducts) {
    setSyncedFrom(initialProducts);
    setProducts(initialProducts);
  }
  if (syncedDraftsFrom !== initialDrafts) {
    setSyncedDraftsFrom(initialDrafts);
    setDrafts(initialDrafts);
  }
  const [showForm, setShowForm] = useState(false);
  const [editingProduct, setEditingProduct] = useState<Product | null>(null);
  const [isPending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);

  // Image management state
  const [imageUrls, setImageUrls] = useState<string[]>([]);
  const [isUploading, setIsUploading] = useState(false);
  const [manualUrl, setManualUrl] = useState("");
  const fileInputRef = useRef<HTMLInputElement>(null);
  const formErrorRef = useRef<HTMLDivElement>(null);

  // Video management state
  const [videoUrl, setVideoUrl] = useState<string | null>(null);
  const [isUploadingVideo, setIsUploadingVideo] = useState(false);
  const videoInputRef = useRef<HTMLInputElement>(null);

  // Pricing tiers state
  const [priceTiers, setPriceTiers] = useState<PriceTier[]>([
    { minQuantity: 1, maxQuantity: null, price: 0, currency: "USD" },
  ]);

  // Sub-category state
  const [selectedCategoryId, setSelectedCategoryId] = useState<string>("");
  const [selectedSubCategorySlug, setSelectedSubCategorySlug] = useState<string>("");

  const filteredProducts = products.filter((p) => {
    if (categoryFilter !== "all" && p.categorySlug !== categoryFilter) return false;
    if (search.trim()) {
      const q = search.toLowerCase();
      return p.name.toLowerCase().includes(q) || p.category.toLowerCase().includes(q);
    }
    return true;
  });

  // Filter sub-categories based on selected category
  const availableSubCategories = selectedCategoryId
    ? subCategories.filter((sc) => sc.categoryId === selectedCategoryId)
    : [];

  function openAddForm() {
    setEditingProduct(null);
    setImageUrls([]);
    setManualUrl("");
    setVideoUrl(null);
    setPriceTiers([{ minQuantity: 1, maxQuantity: null, price: 0, currency: "USD" }]);
    setSelectedCategoryId("");
    setSelectedSubCategorySlug("");
    setShowForm(true);
    setError(null);
  }

  function openEditForm(product: Product) {
    setEditingProduct(product);
    setImageUrls(product.images);
    setManualUrl("");
    setVideoUrl(product.videoUrl);
    setPriceTiers(
      product.priceTiers.length > 0
        ? product.priceTiers
        : [{ minQuantity: product.moq, maxQuantity: null, price: 0, currency: "USD" }]
    );
    // Find the category ID from the categories list
    const cat = categories.find((c) => c.slug === product.categorySlug);
    setSelectedCategoryId(cat?.id || "");
    setSelectedSubCategorySlug(product.subCategorySlug || "");
    setShowForm(true);
    setError(null);
  }

  function closeForm() {
    setShowForm(false);
    setEditingProduct(null);
    setError(null);
    setImageUrls([]);
    setManualUrl("");
    setVideoUrl(null);
    setPriceTiers([{ minQuantity: 1, maxQuantity: null, price: 0, currency: "USD" }]);
    setSelectedCategoryId("");
    setSelectedSubCategorySlug("");
  }

  const toggleSelected = (id: string) =>
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  /** "feature:1", "stock:Low Stock", "category:<id>", "hide" → the server action. */
  function applyBulk() {
    const ids = [...selected];
    if (!bulkChoice || ids.length === 0) return;
    const [kind, ...rest] = bulkChoice.split(":");
    const value = rest.join(":");
    const action: BulkProductAction =
      kind === "feature"
        ? { kind: "feature", value: value === "1" }
        : kind === "stock"
          ? { kind: "stock", value: value as Product["stockStatus"] }
          : kind === "category"
            ? { kind: "category", categoryId: value }
            : { kind: "hide" };
    if (action.kind === "hide" && !window.confirm(format(B.confirmHide, { n: ids.length }))) return;
    startTransition(async () => {
      const result = await bulkUpdateProducts(ids, action);
      if (!result.success) {
        setError(result.error || C.failed);
        return;
      }
      const cat = action.kind === "category" ? categories.find((c) => c.id === action.categoryId) : null;
      setProducts((prev) =>
        action.kind === "hide"
          ? prev.filter((p) => !selected.has(p.id))
          : prev.map((p) =>
              !selected.has(p.id)
                ? p
                : action.kind === "feature"
                  ? { ...p, featured: action.value }
                  : action.kind === "stock"
                    ? { ...p, stockStatus: action.value }
                    : cat
                      ? { ...p, category: cat.name, categorySlug: cat.slug, subCategory: null, subCategorySlug: null }
                      : p
            )
      );
      setNotice(format(B.done, { n: ids.length }));
      setSelected(new Set());
      setBulkChoice("");
    });
  }

  function handleDelete(productId: string) {
    setConfirmingDelete(null);
    startTransition(async () => {
      const result = await deleteProduct(productId);
      if (result.success) {
        setProducts((prev) => prev.filter((p) => p.id !== productId));
        setDrafts((prev) => prev.filter((d) => d.id !== productId));
      } else {
        setError(result.error || C.failed);
      }
    });
  }

  const mediaError = useCallback(
    (result: Exclude<MediaResult, { url: string }>, name: string) => {
      if (result.error === "failed") return `${name}: ${result.detail ?? C.failed}`;
      return format(P[result.error], { name });
    },
    [P, C.failed, format]
  );

  // --- Image upload handlers ---

  const handleFileSelect = useCallback(async (files: FileList | null) => {
    if (!files || files.length === 0) return;

    setIsUploading(true);
    setError(null);

    try {
      // Straight to Supabase Storage, one file at a time (no server size limit).
      const problems: string[] = [];
      for (const file of Array.from(files)) {
        const result = await uploadProductImage(file);
        if ("url" in result) setImageUrls((prev) => [...prev, result.url]);
        else problems.push(mediaError(result, file.name));
      }
      if (problems.length) setError(problems.join(" "));
    } catch {
      setError(P.uploadImagesFailed);
    } finally {
      setIsUploading(false);
      if (fileInputRef.current) {
        fileInputRef.current.value = "";
      }
    }
  }, [P.uploadImagesFailed, mediaError]);

  const handleDrop = useCallback((e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    handleFileSelect(e.dataTransfer.files);
  }, [handleFileSelect]);

  const handleDragOver = useCallback((e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
  }, []);

  function removeImage(index: number) {
    setImageUrls((prev) => prev.filter((_, i) => i !== index));
  }

  function moveImageLeft(index: number) {
    if (index === 0) return;
    setImageUrls((prev) => {
      const next = [...prev];
      [next[index - 1], next[index]] = [next[index], next[index - 1]];
      return next;
    });
  }

  function moveImageRight(index: number) {
    setImageUrls((prev) => {
      if (index >= prev.length - 1) return prev;
      const next = [...prev];
      [next[index], next[index + 1]] = [next[index + 1], next[index]];
      return next;
    });
  }

  function addManualUrl() {
    const url = manualUrl.trim();
    if (!url) return;
    setImageUrls((prev) => [...prev, url]);
    setManualUrl("");
  }

  // --- Video upload handlers ---

  const handleVideoSelect = useCallback(async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    const file = files[0];

    setIsUploadingVideo(true);
    setError(null);

    try {
      const result = await uploadProductVideoFile(file);
      if ("url" in result) setVideoUrl(result.url);
      else setError(mediaError(result, file.name));
    } catch {
      setError(P.uploadVideoFailed);
    } finally {
      setIsUploadingVideo(false);
      if (videoInputRef.current) {
        videoInputRef.current.value = "";
      }
    }
  }, [P.uploadVideoFailed, mediaError]);

  async function handleRemoveVideo() {
    if (!videoUrl) return;
    // Extract file path from URL for deletion
    const urlParts = videoUrl.split("/");
    const filePath = urlParts.slice(-2).join("/"); // user_id/filename.ext

    startTransition(async () => {
      const result = await deleteProductVideo(filePath);
      if (result.success) {
        setVideoUrl(null);
      } else {
        setError(result.error || C.failed);
      }
    });
  }

  // --- Pricing tier handlers ---

  function addPriceTier() {
    const lastTier = priceTiers[priceTiers.length - 1];
    const newMin = lastTier?.maxQuantity ? lastTier.maxQuantity + 1 : (lastTier?.minQuantity || 1) + 1;
    setPriceTiers([...priceTiers, { minQuantity: newMin, maxQuantity: null, price: 0, currency: "USD" }]);
  }

  function removePriceTier(index: number) {
    if (priceTiers.length === 1) return; // Keep at least one tier
    setPriceTiers(priceTiers.filter((_, i) => i !== index));
  }

  function updatePriceTier(index: number, field: keyof PriceTier, value: string | number | null) {
    setPriceTiers((prev) => {
      const next = [...prev];
      next[index] = { ...next[index], [field]: value };
      return next;
    });
  }

  function showFormError(message: string) {
    setError(message);
    requestAnimationFrame(() => formErrorRef.current?.scrollIntoView({ behavior: "smooth", block: "nearest" }));
  }

  function handleSubmit(formData: FormData) {
    startTransition(async () => {
     try {
      const categoryName = formData.get("category") as string;
      const categoryObj = categories.find((c) => c.name === categoryName);
      const subCategorySlug = formData.get("subCategorySlug") as string;
      const subCategoryObj = subCategories.find((sc) => sc.slug === subCategorySlug);

      const moq = parseInt(formData.get("moq") as string) || 1;

      // Ensure first tier's minQuantity matches MOQ
      const finalPriceTiers = priceTiers.map((tier, idx) => ({
        ...tier,
        minQuantity: idx === 0 ? moq : tier.minQuantity,
        price: parseFloat(String(tier.price)) || 0,
      }));

      const input = {
        name: formData.get("name") as string,
        slug: slugify((formData.get("slug") as string) || (formData.get("name") as string)),
        description: formData.get("description") as string,
        translations: readTranslations(formData),
        category: categoryName,
        categorySlug: categoryObj?.slug || "",
        categoryId: categoryObj?.id,
        subCategory: subCategoryObj?.name || null,
        subCategorySlug: subCategoryObj?.slug || null,
        subCategoryId: subCategoryObj?.id || null,
        originCountry: formData.get("originCountry") as string || "China",
        images: imageUrls,
        videoUrl: videoUrl,
        moq,
        priceTiers: finalPriceTiers,
        stockStatus: formData.get("stockStatus") as string || "In Stock",
        stockQuantity: parseInt(formData.get("stockQuantity") as string) || 0,
        badges: [] as string[],
        specs: [] as Array<{ label: string; value: string }>,
        featured: formData.get("featured") === "on",
      };

      if (editingProduct) {
        const wasDraft = isDraft(editingProduct);
        const result = await updateProduct(editingProduct.id, { ...input, publish: wasDraft });
        // Camera search: index this product's photo from this browser, in the background.
        if (result.success) indexPendingPhotos([editingProduct.id]).catch(() => {});
        if (result.success && wasDraft) {
          // Leaves the "needs media" list and goes live once it has a photo,
          // without reloading the whole catalogue.
          const published = input.images.length > 0;
          if (published) {
            const live: Product = {
              ...editingProduct,
              name: input.name,
              slug: input.slug,
              description: input.description,
              translations: input.translations,
              category: input.category,
              categorySlug: input.categorySlug,
              subCategory: input.subCategory,
              subCategorySlug: input.subCategorySlug,
              originCountry: input.originCountry,
              images: input.images,
              videoUrl: input.videoUrl,
              moq: input.moq,
              priceTiers: input.priceTiers,
              stockStatus: input.stockStatus as Product["stockStatus"],
              featured: input.featured,
            };
            setDrafts((prev) => prev.filter((d) => d.id !== editingProduct.id));
            setProducts((prev) => [live, ...prev]);
          }
          closeForm();
          return;
        }
        if (result.success) {
          // Update local state immediately
          setProducts((prev) =>
            prev.map((p) =>
              p.id === editingProduct.id
                ? {
                    ...p,
                    name: input.name,
                    slug: input.slug,
                    description: input.description,
                    translations: input.translations,
                    category: input.category,
                    categorySlug: input.categorySlug,
                    subCategory: input.subCategory,
                    subCategorySlug: input.subCategorySlug,
                    originCountry: input.originCountry,
                    images: input.images,
                    videoUrl: input.videoUrl,
                    moq: input.moq,
                    priceTiers: input.priceTiers,
                    stockStatus: input.stockStatus as Product["stockStatus"],
                    featured: input.featured,
                  }
                : p
            )
          );
          setShowForm(false);
          setEditingProduct(null);
        } else {
          showFormError(format(P.saveFailed, { error: result.error || C.failed }));
        }
      } else {
        const result = await createProduct(input);
        // Camera search: index the new photo from this browser, in the background.
        const newId = (result.data as { id?: string } | undefined)?.id;
        if (result.success && newId) indexPendingPhotos([newId]).catch(() => {});
        if (result.success) {
          // Fetch the fresh list from the server without reloading the page.
          closeForm();
          router.refresh();
        } else {
          showFormError(format(P.saveFailed, { error: result.error || C.failed }));
        }
      }
     } catch (err) {
      // The request itself failed (network, or the page is older than the
      // last deploy: "Failed to find Server Action"). Entries stay in the form.
      const message = err instanceof Error ? err.message : String(err);
      showFormError(/server action|failed to fetch|unexpected response/i.test(message) ? P.reloadNeeded : format(P.saveFailed, { error: message }));
     }
    });
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-navy tracking-tight">{P.title}</h1>
          <p className="mt-1 text-sm text-text-secondary">
            {P.lead}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <PhotoIndexButton />
          <button
            onClick={() => setShowImport(true)}
            className="flex h-10 items-center gap-2 rounded-[var(--radius-button)] border border-border px-4 text-sm font-semibold text-navy hover:bg-surface-secondary transition-colors"
          >
            <FileSpreadsheet className="h-4 w-4" />
            {P.importCsv}
          </button>
          <button
            onClick={openAddForm}
            className="flex h-10 items-center gap-2 rounded-[var(--radius-button)] bg-brand px-4 text-sm font-semibold text-white hover:bg-brand-hover transition-colors"
          >
            <Plus className="h-4 w-4" />
            {P.add}
          </button>
        </div>
      </div>

      {notice && (
        <div role="status" className="flex items-center justify-between rounded-[var(--radius-sm)] border border-success/20 bg-success/10 px-4 py-3 text-sm text-navy">
          <span>{notice}</span>
          <button onClick={() => setNotice(null)} aria-label={C.dismiss} className="text-text-secondary hover:text-navy">
            <X className="h-4 w-4" />
          </button>
        </div>
      )}

      {drafts.length > 0 && (
        <Card className="p-4">
          <h2 className="text-sm font-semibold text-navy">{format(P.needsMediaTitle, { count: drafts.length })}</h2>
          <p className="mt-0.5 text-xs text-text-secondary">{P.needsMediaLead}</p>
          <ul className="mt-3 max-h-72 divide-y divide-border overflow-y-auto">
            {drafts.map((d) => (
              <li key={d.id} className="flex items-center justify-between gap-3 py-2">
                <div className="min-w-0">
                  <p className="truncate text-sm font-medium text-text-primary">{d.name}</p>
                  <p className="text-xs text-text-secondary">{categoryName(t, d.categorySlug, d.category)}</p>
                </div>
                <div className="flex shrink-0 gap-1">
                  <button
                    onClick={() => openEditForm(d)}
                    className="flex h-8 items-center gap-1.5 rounded-[var(--radius-sm)] bg-brand px-3 text-xs font-semibold text-white hover:bg-brand-hover"
                  >
                    <ImagePlus className="h-3.5 w-3.5" /> {P.addMedia}
                  </button>
                  <button
                    onClick={() => setConfirmingDelete(d)}
                    aria-label={C.delete}
                    className="flex h-8 w-8 items-center justify-center rounded-[var(--radius-sm)] text-text-secondary hover:bg-surface-secondary hover:text-error"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              </li>
            ))}
          </ul>
        </Card>
      )}

      {showImport && (
        <ProductImport
          categories={categories}
          subCategories={subCategories}
          onClose={() => setShowImport(false)}
          onImported={(count) => {
            if (count > 0) setNotice(format(P.imported, { count }));
            router.refresh();
          }}
        />
      )}

      {error && (
        <div className="flex items-center justify-between rounded-[var(--radius-sm)] border border-error/20 bg-error/10 px-4 py-3 text-sm text-error">
          <span>{error}</span>
          <button onClick={() => setError(null)} aria-label={C.dismiss} className="text-error/70 hover:text-error">
            <X className="h-4 w-4" />
          </button>
        </div>
      )}

      <div className="flex flex-col sm:flex-row gap-3">
        <div className="relative flex-1">
          <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-text-disabled" />
          <input
            type="text"
            placeholder={P.search}
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="w-full h-11 rounded-[var(--radius-input)] border border-border bg-surface pl-10 pr-4 text-sm focus:border-brand focus:outline-none"
          />
        </div>
        <select
          value={categoryFilter}
          onChange={(e) => setCategoryFilter(e.target.value)}
          className="h-11 rounded-[var(--radius-input)] border border-border bg-surface px-4 text-sm focus:border-brand focus:outline-none cursor-pointer"
        >
          <option value="all">{P.allCategories}</option>
          {categories.map((c) => (
            <option key={c.id} value={c.slug}>{categoryName(t, c.slug, c.name)}</option>
          ))}
        </select>
      </div>

      {selected.size > 0 && (
        <div className="sticky top-16 z-20 flex flex-wrap items-center gap-2 rounded-[var(--radius-lg)] border border-brand/30 bg-brand-light/60 px-4 py-3 backdrop-blur">
          <span className="text-sm font-semibold text-navy">{format(B.selected, { n: selected.size })}</span>
          <select
            value={bulkChoice}
            onChange={(e) => setBulkChoice(e.target.value)}
            aria-label={B.action}
            className="h-9 min-w-0 flex-1 rounded-[var(--radius-input)] border border-border bg-surface px-3 text-sm sm:flex-none"
          >
            <option value="">{B.action}</option>
            <option value="feature:1">{B.feature}</option>
            <option value="feature:0">{B.unfeature}</option>
            {(["In Stock", "Low Stock", "Out of Stock", "Pre-Order"] as const).map((st) => (
              <option key={st} value={`stock:${st}`}>{format(B.stockTo, { status: stock[st] ?? st })}</option>
            ))}
            {categories.map((c) => (
              <option key={c.id} value={`category:${c.id}`}>{format(B.moveTo, { category: categoryName(t, c.slug, c.name) })}</option>
            ))}
            <option value="hide">{B.hide}</option>
          </select>
          <button
            onClick={applyBulk}
            disabled={!bulkChoice || isPending}
            className="h-9 rounded-[var(--radius-button)] bg-brand px-4 text-sm font-semibold text-white hover:bg-brand-hover disabled:opacity-50"
          >
            {B.apply}
          </button>
          <button onClick={() => setSelected(new Set())} className="ml-auto text-sm font-medium text-text-secondary hover:text-navy">
            {B.clear}
          </button>
        </div>
      )}

      <Card className="overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full">
            <thead>
              <tr className="border-b border-border bg-surface-secondary/50">
                <th className="w-10 pl-4 py-3">
                  <input
                    type="checkbox"
                    aria-label={B.selectAll}
                    checked={filteredProducts.length > 0 && filteredProducts.every((p) => selected.has(p.id))}
                    onChange={(e) => setSelected(e.target.checked ? new Set(filteredProducts.map((p) => p.id)) : new Set())}
                    className="h-4 w-4 cursor-pointer accent-[var(--color-brand)]"
                  />
                </th>
                <th className="text-left px-4 py-3 text-xs font-semibold text-text-secondary uppercase tracking-wide">{P.colProduct}</th>
                <th className="text-left px-4 py-3 text-xs font-semibold text-text-secondary uppercase tracking-wide hidden sm:table-cell">{P.colCategory}</th>
                <th className="text-left px-4 py-3 text-xs font-semibold text-text-secondary uppercase tracking-wide">{P.colPrice}</th>
                <th className="text-left px-4 py-3 text-xs font-semibold text-text-secondary uppercase tracking-wide hidden md:table-cell">{P.colStock}</th>
                <th className="text-left px-4 py-3 text-xs font-semibold text-text-secondary uppercase tracking-wide hidden lg:table-cell">{P.colRating}</th>
                <th className="text-right px-4 py-3 text-xs font-semibold text-text-secondary uppercase tracking-wide">{C.actions}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {filteredProducts.length > 0 ? (
                filteredProducts.map((product) => (
                  <tr key={product.id} className={cn("hover:bg-surface-secondary/30 transition-colors", selected.has(product.id) && "bg-brand-light/30")}>
                    <td className="w-10 pl-4 py-3">
                      <input
                        type="checkbox"
                        aria-label={format(B.select, { name: product.name })}
                        checked={selected.has(product.id)}
                        onChange={() => toggleSelected(product.id)}
                        className="h-4 w-4 cursor-pointer accent-[var(--color-brand)]"
                      />
                    </td>
                    <td className="px-4 py-3">
                      <div className="flex items-center gap-3">
                        <div className="relative h-10 w-10 shrink-0 overflow-hidden rounded-[var(--radius-sm)] bg-surface-secondary">
                          {product.images[0] ? (
                            <Image src={product.images[0]} alt={product.name} fill sizes="40px" className="object-cover" />
                          ) : (
                            <div className="flex h-full items-center justify-center">
                              <Package className="h-5 w-5 text-text-disabled" />
                            </div>
                          )}
                        </div>
                        <div className="min-w-0">
                          <p className="text-sm font-medium text-text-primary truncate max-w-[200px]">{product.name}</p>
                          <p className="text-xs text-text-secondary">{format(P.moq, { n: product.moq })}</p>
                        </div>
                      </div>
                    </td>
                    <td className="px-4 py-3 hidden sm:table-cell">
                      <span className="text-sm text-text-secondary">{categoryName(t, product.categorySlug, product.category)}</span>
                      {product.subCategory && (
                        <span className="text-xs text-text-disabled block">{subCategoryName(t, product.subCategorySlug, product.subCategory)}</span>
                      )}
                    </td>
                    <td className="px-4 py-3">
                      <p className="text-sm font-semibold text-navy">{formatCurrencyPrice(product.priceTiers[0]?.price ?? 0)}</p>
                      {product.priceTiers.length > 1 && (
                        <p className="text-xs text-text-secondary">{format(P.to, { price: formatCurrencyPrice(product.priceTiers[product.priceTiers.length - 1]?.price ?? 0) })}</p>
                      )}
                    </td>
                    <td className="px-4 py-3 hidden md:table-cell">
                      <span className={cn(
                        "inline-flex items-center rounded-full px-2 py-0.5 text-xs font-medium",
                        product.stockStatus === "In Stock" ? "bg-success/10 text-success" :
                        product.stockStatus === "Low Stock" ? "bg-warning/10 text-warning" :
                        "bg-surface-secondary text-text-secondary"
                      )}>
                        {stock[product.stockStatus] ?? product.stockStatus}
                      </span>
                    </td>
                    <td className="px-4 py-3 hidden lg:table-cell">
                      <div className="flex items-center gap-1">
                        <Star className="h-3.5 w-3.5 fill-gold text-gold" />
                        <span className="text-sm font-medium text-text-primary">{product.rating}</span>
                        <span className="text-xs text-text-secondary">({product.reviewCount})</span>
                      </div>
                    </td>
                    <td className="px-4 py-3">
                      <div className="flex items-center justify-end gap-1">
                        <button
                          onClick={() => openEditForm(product)}
                          aria-label={C.edit}
                          className="flex h-8 w-8 items-center justify-center rounded-[var(--radius-sm)] text-text-secondary hover:bg-surface-secondary hover:text-brand"
                        >
                          <Edit2 className="h-3.5 w-3.5" />
                        </button>
                        <button
                          onClick={() => setConfirmingDelete(product)}
                          disabled={isPending}
                          aria-label={C.delete}
                          className="flex h-8 w-8 items-center justify-center rounded-[var(--radius-sm)] text-text-secondary hover:bg-surface-secondary hover:text-error disabled:opacity-50"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))
              ) : (
                <tr>
                  <td colSpan={7} className="px-4 py-12 text-center">
                    <Package className="h-10 w-10 text-text-disabled mx-auto mb-3" />
                    <p className="text-sm text-text-secondary">{P.none}</p>
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </Card>

      {/* Delete confirmation */}
      {confirmingDelete && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-navy/40 p-4"
          onClick={() => setConfirmingDelete(null)}
        >
          <Card
            role="alertdialog"
            aria-modal="true"
            className="w-full max-w-sm p-6"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="mb-4 flex h-11 w-11 items-center justify-center rounded-full bg-error/10 text-error">
              <Trash2 className="h-5 w-5" />
            </div>
            <h2 className="text-lg font-bold text-navy">{C.delete}</h2>
            <p className="mt-1 text-sm font-medium text-text-primary">{confirmingDelete.name}</p>
            <p className="mt-2 text-sm text-text-secondary">{P.confirmDelete}</p>
            <div className="mt-6 flex justify-end gap-2">
              <button
                onClick={() => setConfirmingDelete(null)}
                className="rounded-[var(--radius-sm)] px-4 py-2 text-sm font-medium text-text-secondary hover:bg-surface-secondary"
              >
                {C.cancel}
              </button>
              <button
                onClick={() => handleDelete(confirmingDelete.id)}
                className="rounded-[var(--radius-sm)] bg-error px-4 py-2 text-sm font-medium text-white hover:opacity-90"
              >
                {C.delete}
              </button>
            </div>
          </Card>
        </div>
      )}

      {/* Product Form Modal */}
      {showForm && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-navy/40 p-4">
          <Card className="w-full max-w-2xl max-h-[90vh] overflow-y-auto p-6">
            <div className="flex items-center justify-between mb-6">
              <h2 className="text-lg font-bold text-navy">
                {editingProduct ? P.editTitle : P.add}
              </h2>
              <button
                onClick={closeForm}
                aria-label={C.close}
                className="flex h-8 w-8 items-center justify-center rounded-[var(--radius-sm)] text-text-secondary hover:bg-surface-secondary"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <form
              onSubmit={(e) => {
                e.preventDefault();
                handleSubmit(new FormData(e.currentTarget));
              }}
              className="space-y-4"
            >
              {error && (
                <div
                  ref={formErrorRef}
                  role="alert"
                  className="flex items-start gap-2 rounded-[14px] border border-error/20 bg-error/10 px-4 py-3 text-sm text-error"
                >
                  <span className="flex-1">{error}</span>
                  <button type="button" onClick={() => setError(null)} aria-label={C.dismiss} className="shrink-0 text-error/70 hover:text-error">
                    <X className="h-4 w-4" />
                  </button>
                </div>
              )}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-medium text-text-secondary mb-1.5">{P.name}</label>
                  <input
                    type="text"
                    name="name"
                    defaultValue={editingProduct?.name || ""}
                    required
                    className="w-full h-10 rounded-[var(--radius-input)] border border-border bg-surface px-4 text-sm focus:border-brand focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-text-secondary mb-1.5">{P.slug}</label>
                  <input
                    type="text"
                    name="slug"
                    defaultValue={editingProduct?.slug || ""}
                    placeholder={P.slugPlaceholder}
                    className="w-full h-10 rounded-[var(--radius-input)] border border-border bg-surface px-4 text-sm focus:border-brand focus:outline-none"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-text-secondary mb-1.5">{P.description}</label>
                <textarea
                  name="description"
                  defaultValue={editingProduct?.description || ""}
                  rows={3}
                  required
                  className="w-full rounded-[var(--radius-input)] border border-border bg-surface px-4 py-2 text-sm focus:border-brand focus:outline-none"
                />
              </div>

              <TranslationFields product={editingProduct} />

              {/* Category & Sub-Category */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-medium text-text-secondary mb-1.5">{P.category}</label>
                  <select
                    name="category"
                    defaultValue={editingProduct?.category || ""}
                    onChange={(e) => {
                      const cat = categories.find((c) => c.name === e.target.value);
                      setSelectedCategoryId(cat?.id || "");
                      setSelectedSubCategorySlug("");
                    }}
                    required
                    className="w-full h-10 rounded-[var(--radius-input)] border border-border bg-surface px-4 text-sm focus:border-brand focus:outline-none cursor-pointer"
                  >
                    <option value="">{P.selectCategory}</option>
                    {categories.map((c) => (
                      <option key={c.id} value={c.name}>{categoryName(t, c.slug, c.name)}</option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-text-secondary mb-1.5">{P.subCategory}</label>
                  <select
                    name="subCategorySlug"
                    value={selectedSubCategorySlug}
                    onChange={(e) => setSelectedSubCategorySlug(e.target.value)}
                    disabled={!selectedCategoryId || availableSubCategories.length === 0}
                    className="w-full h-10 rounded-[var(--radius-input)] border border-border bg-surface px-4 text-sm focus:border-brand focus:outline-none cursor-pointer disabled:opacity-50"
                  >
                    <option value="">{P.noSubCategory}</option>
                    {availableSubCategories.map((sc) => (
                      <option key={sc.id} value={sc.slug}>{subCategoryName(t, sc.slug, sc.name)}</option>
                    ))}
                  </select>
                  {!selectedCategoryId && (
                    <p className="text-xs text-text-disabled mt-1">{P.categoryFirst}</p>
                  )}
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-medium text-text-secondary mb-1.5">{P.origin}</label>
                  <input
                    type="text"
                    name="originCountry"
                    defaultValue={editingProduct?.originCountry || "China"}
                    className="w-full h-10 rounded-[var(--radius-input)] border border-border bg-surface px-4 text-sm focus:border-brand focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-text-secondary mb-1.5">{P.stockQuantity}</label>
                  <input
                    type="number"
                    name="stockQuantity"
                    defaultValue={0}
                    min={0}
                    className="w-full h-10 rounded-[var(--radius-input)] border border-border bg-surface px-4 text-sm focus:border-brand focus:outline-none"
                  />
                </div>
              </div>

              {/* Image Upload Section */}
              <div>
                <label className="block text-xs font-medium text-text-secondary mb-1.5">
                  {P.images}
                  {imageUrls.length > 0 && (
                    <span className="ml-1 text-text-disabled">{format(P.imageCount, { n: imageUrls.length })}</span>
                  )}
                </label>

                {/* Upload dropzone */}
                <div
                  onDrop={handleDrop}
                  onDragOver={handleDragOver}
                  onClick={() => fileInputRef.current?.click()}
                  className={cn(
                    "flex flex-col items-center justify-center gap-2 rounded-[var(--radius-input)] border-2 border-dashed border-border bg-surface-secondary/30 px-4 py-6 cursor-pointer transition-colors hover:border-brand hover:bg-brand-light/20",
                    isUploading && "border-brand bg-brand-light/20"
                  )}
                >
                  {isUploading ? (
                    <>
                      <div className="h-6 w-6 animate-spin rounded-full border-2 border-brand border-t-transparent" />
                      <p className="text-xs text-text-secondary">{P.uploadingImages}</p>
                    </>
                  ) : (
                    <>
                      <Upload className="h-6 w-6 text-text-disabled" />
                      <p className="text-xs text-text-secondary text-center">
                        <span className="font-medium text-brand">{P.clickUpload}</span> {P.orDrag}
                      </p>
                      <p className="text-xs text-text-disabled">{P.imageFormats}</p>
                    </>
                  )}
                </div>
                <input
                  ref={fileInputRef}
                  type="file"
                  accept="image/*"
                  multiple
                  onChange={(e) => handleFileSelect(e.target.files)}
                  className="hidden"
                />

                {/* Image previews with reorder/remove */}
                {imageUrls.length > 0 && (
                  <div className="mt-3 space-y-2">
                    <div className="flex flex-wrap gap-3">
                      {imageUrls.map((url, index) => (
                        <div
                          key={`${url}-${index}`}
                          className="group relative h-24 w-24 overflow-hidden rounded-[var(--radius-sm)] border border-border bg-surface-secondary"
                        >
                          <Image
                            src={url}
                            alt={format(P.imageAlt, { n: index + 1 })}
                            fill
                            sizes="96px"
                            className="object-cover"
                          />
                          {index === 0 && (
                            <div className="absolute bottom-0 left-0 right-0 bg-brand/90 px-1 py-0.5 text-center text-[10px] font-semibold text-white">
                              {P.main}
                            </div>
                          )}
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              removeImage(index);
                            }}
                            aria-label={P.removeImage}
                            className="absolute top-1 right-1 flex h-5 w-5 items-center justify-center rounded-full bg-navy/70 text-white opacity-0 transition-opacity group-hover:opacity-100 hover:bg-error"
                          >
                            <X className="h-3 w-3" />
                          </button>
                          <div className="absolute bottom-1 right-1 flex gap-0.5 opacity-0 transition-opacity group-hover:opacity-100">
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                moveImageLeft(index);
                              }}
                              disabled={index === 0}
                              aria-label={P.moveLeft}
                              className="flex h-5 w-5 items-center justify-center rounded bg-navy/70 text-white hover:bg-navy disabled:opacity-30"
                            >
                              <ChevronLeft className="h-3 w-3" />
                            </button>
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                moveImageRight(index);
                              }}
                              disabled={index === imageUrls.length - 1}
                              aria-label={P.moveRight}
                              className="flex h-5 w-5 items-center justify-center rounded bg-navy/70 text-white hover:bg-navy disabled:opacity-30"
                            >
                              <ChevronRight className="h-3 w-3" />
                            </button>
                          </div>
                        </div>
                      ))}
                    </div>
                    <p className="text-xs text-text-disabled">
                      {P.reorderHint}
                    </p>
                  </div>
                )}

                {/* Manual URL input for external images */}
                <div className="mt-3 flex gap-2">
                  <div className="relative flex-1">
                    <LinkIcon className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-text-disabled" />
                    <input
                      type="url"
                      value={manualUrl}
                      onChange={(e) => setManualUrl(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter") {
                          e.preventDefault();
                          addManualUrl();
                        }
                      }}
                      placeholder={P.urlPlaceholder}
                      className="w-full h-10 rounded-[var(--radius-input)] border border-border bg-surface pl-10 pr-4 text-sm focus:border-brand focus:outline-none"
                    />
                  </div>
                  <button
                    type="button"
                    onClick={addManualUrl}
                    disabled={!manualUrl.trim()}
                    className="flex h-10 items-center rounded-[var(--radius-button)] border border-border px-4 text-sm font-medium text-text-primary hover:bg-surface-secondary transition-colors disabled:opacity-50"
                  >
                    {P.addUrl}
                  </button>
                </div>
              </div>

              {/* Video Upload Section */}
              <div>
                <label className="block text-xs font-medium text-text-secondary mb-1.5">
                  {P.video}
                </label>

                {videoUrl ? (
                  <div className="space-y-2">
                    <div className="relative rounded-[var(--radius-sm)] border border-border bg-surface-secondary overflow-hidden">
                      <video
                        src={videoUrl}
                        controls
                        className="w-full max-h-64 object-contain"
                      />
                      <button
                        type="button"
                        onClick={handleRemoveVideo}
                        disabled={isPending}
                        aria-label={P.removeVideo}
                        className="absolute top-2 right-2 flex h-7 w-7 items-center justify-center rounded-full bg-navy/70 text-white hover:bg-error transition-colors disabled:opacity-50"
                      >
                        <Trash className="h-3.5 w-3.5" />
                      </button>
                    </div>
                    <p className="text-xs text-text-disabled">
                      {P.videoUploaded}
                    </p>
                  </div>
                ) : (
                  <div
                    onClick={() => videoInputRef.current?.click()}
                    className={cn(
                      "flex flex-col items-center justify-center gap-2 rounded-[var(--radius-input)] border-2 border-dashed border-border bg-surface-secondary/30 px-4 py-6 cursor-pointer transition-colors hover:border-brand hover:bg-brand-light/20",
                      isUploadingVideo && "border-brand bg-brand-light/20"
                    )}
                  >
                    {isUploadingVideo ? (
                      <>
                        <div className="h-6 w-6 animate-spin rounded-full border-2 border-brand border-t-transparent" />
                        <p className="text-xs text-text-secondary">{P.uploadingVideo}</p>
                      </>
                    ) : (
                      <>
                        <Video className="h-6 w-6 text-text-disabled" />
                        <p className="text-xs text-text-secondary text-center">
                          <span className="font-medium text-brand">{P.clickUpload}</span> {P.aVideo}
                        </p>
                        <p className="text-xs text-text-disabled">{P.videoFormats}</p>
                      </>
                    )}
                  </div>
                )}
                <input
                  ref={videoInputRef}
                  type="file"
                  accept="video/*"
                  onChange={(e) => handleVideoSelect(e.target.files)}
                  className="hidden"
                />
              </div>

              {/* MOQ */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-medium text-text-secondary mb-1.5">{P.moqLabel}</label>
                  <input
                    type="number"
                    name="moq"
                    defaultValue={editingProduct?.moq || 1}
                    min={1}
                    required
                    onChange={(e) => {
                      const newMoq = parseInt(e.target.value) || 1;
                      // Update first tier's minQuantity to match MOQ
                      setPriceTiers((prev) => {
                        if (prev.length === 0) return prev;
                        const next = [...prev];
                        next[0] = { ...next[0], minQuantity: newMoq };
                        return next;
                      });
                    }}
                    className="w-full h-10 rounded-[var(--radius-input)] border border-border bg-surface px-4 text-sm focus:border-brand focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-text-secondary mb-1.5">{P.stockStatus}</label>
                  <select
                    name="stockStatus"
                    defaultValue={editingProduct?.stockStatus || "In Stock"}
                    className="w-full h-10 rounded-[var(--radius-input)] border border-border bg-surface px-4 text-sm focus:border-brand focus:outline-none cursor-pointer"
                  >
                    <option value="In Stock">{stock["In Stock"]}</option>
                    <option value="Low Stock">{stock["Low Stock"]}</option>
                    <option value="Out of Stock">{stock["Out of Stock"]}</option>
                    <option value="Pre-Order">{stock["Pre-Order"]}</option>
                  </select>
                </div>
              </div>

              {/* Price Tiers Section */}
              <div>
                <div className="flex items-center justify-between mb-2">
                  <label className="block text-xs font-medium text-text-secondary">
                    {P.tiers}
                    <span className="ml-1 text-text-disabled">{format(P.tierCount, { n: priceTiers.length })}</span>
                  </label>
                  <button
                    type="button"
                    onClick={addPriceTier}
                    className="flex h-7 items-center gap-1 rounded-[var(--radius-sm)] border border-border px-2 text-xs font-medium text-text-primary hover:bg-surface-secondary transition-colors"
                  >
                    <Plus className="h-3 w-3" />
                    {P.addTier}
                  </button>
                </div>

                <div className="mb-2">
                  <PriceCalculator tiers={priceTiers} onApply={(i, usd) => updatePriceTier(i, "price", usd)} />
                </div>

                <div className="space-y-2">
                  {priceTiers.map((tier, index) => (
                    <div
                      key={index}
                      className="grid grid-cols-12 gap-2 items-center rounded-[var(--radius-sm)] border border-border bg-surface-secondary/30 p-2"
                    >
                      <div className="col-span-3">
                        <label className="block text-[10px] font-medium text-text-disabled mb-0.5">{P.minQty}</label>
                        <input
                          type="number"
                          value={tier.minQuantity}
                          onChange={(e) => updatePriceTier(index, "minQuantity", parseInt(e.target.value) || 0)}
                          min={0}
                          className="w-full h-8 rounded-[var(--radius-sm)] border border-border bg-surface px-2 text-xs focus:border-brand focus:outline-none"
                        />
                      </div>
                      <div className="col-span-3">
                        <label className="block text-[10px] font-medium text-text-disabled mb-0.5">{P.maxQty}</label>
                        <input
                          type="number"
                          value={tier.maxQuantity ?? ""}
                          onChange={(e) => updatePriceTier(index, "maxQuantity", e.target.value ? parseInt(e.target.value) : null)}
                          min={0}
                          placeholder="∞"
                          className="w-full h-8 rounded-[var(--radius-sm)] border border-border bg-surface px-2 text-xs focus:border-brand focus:outline-none"
                        />
                      </div>
                      <div className="col-span-3">
                        <label className="block text-[10px] font-medium text-text-disabled mb-0.5">{P.price}</label>
                        <input
                          type="number"
                          value={tier.price}
                          onChange={(e) => updatePriceTier(index, "price", parseFloat(e.target.value) || 0)}
                          min={0}
                          step="0.01"
                          className="w-full h-8 rounded-[var(--radius-sm)] border border-border bg-surface px-2 text-xs focus:border-brand focus:outline-none"
                        />
                      </div>
                      <div className="col-span-3 flex items-end justify-end pb-0.5">
                        <button
                          type="button"
                          onClick={() => removePriceTier(index)}
                          disabled={priceTiers.length === 1}
                          aria-label={P.removeTier}
                          className="flex h-8 w-8 items-center justify-center rounded-[var(--radius-sm)] text-text-secondary hover:bg-error/10 hover:text-error transition-colors disabled:opacity-30"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
                <p className="text-xs text-text-disabled mt-1.5">
                  {P.tiersHint}
                </p>
              </div>

              {/* Featured checkbox */}
              <div className="flex items-center gap-2">
                <label className="flex items-center gap-2 text-sm text-text-primary cursor-pointer">
                  <input
                    type="checkbox"
                    name="featured"
                    defaultChecked={editingProduct?.featured || false}
                    className="h-4 w-4 rounded border-border"
                  />
                  {P.featured}
                </label>
              </div>

              <div className="flex justify-end gap-3 pt-4 border-t border-border">
                <button
                  type="button"
                  onClick={closeForm}
                  className="flex h-10 items-center rounded-[var(--radius-button)] border border-border px-4 text-sm font-medium text-text-primary hover:bg-surface-secondary transition-colors"
                >
                  {C.cancel}
                </button>
                <button
                  type="submit"
                  disabled={isPending || isUploading || isUploadingVideo}
                  className="flex h-10 items-center rounded-[var(--radius-button)] bg-brand px-6 text-sm font-semibold text-white hover:bg-brand-hover transition-colors disabled:opacity-50"
                >
                  {isPending ? C.saving : isUploading ? P.uploadingImages : isUploadingVideo ? P.uploadingVideo : editingProduct ? P.update : P.create}
                </button>
              </div>
            </form>
          </Card>
        </div>
      )}
    </div>
  );
}