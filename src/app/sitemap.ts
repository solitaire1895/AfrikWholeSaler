import type { MetadataRoute } from "next";
import { createClient } from "@supabase/supabase-js";
import { absoluteUrl, HREFLANG, languageAlternates } from "@/i18n/seo";
import { defaultLocale, type Locale } from "@/i18n/config";

// /sitemap.xml — public pages, categories, sub-categories with products and
// every active product. Regenerated at most once an hour.
//
// Pages whose text is translated (home, categories, sub-categories…) list
// their four language versions. A product lists only the languages it has a
// translation for: an untranslated product's /en, /es and /zh pages repeat
// the French text, and announcing them would hand Google duplicates.
export const revalidate = 3600;

/** The API returns at most 1000 rows per request: products are read in pages. */
const PAGE = 1000;
const MAX_PRODUCTS = 50_000; // one sitemap file holds at most 50,000 URLs

const STATIC_PAGES: { path: string; priority: number; changeFrequency: MetadataRoute.Sitemap[number]["changeFrequency"] }[] = [
  { path: "/", priority: 1, changeFrequency: "daily" },
  { path: "/products", priority: 0.9, changeFrequency: "daily" },
  { path: "/quote", priority: 0.7, changeFrequency: "monthly" },
  { path: "/track", priority: 0.5, changeFrequency: "monthly" },
  { path: "/privacy", priority: 0.2, changeFrequency: "yearly" },
  { path: "/terms", priority: 0.2, changeFrequency: "yearly" },
];

type Entry = MetadataRoute.Sitemap[number];
type Extra = Omit<Entry, "url" | "alternates">;

/** A page translated in every language. */
const entry = (path: string, extra: Extra = {}): Entry => ({
  url: absoluteUrl(path, defaultLocale),
  alternates: { languages: languageAlternates(path) },
  ...extra,
});

/** A product: French, plus only the languages it is translated into. */
function productEntry(path: string, translated: Locale[], extra: Extra): Entry {
  if (translated.length === 0) return { url: absoluteUrl(path, defaultLocale), ...extra };
  const languages: Record<string, string> = { [HREFLANG[defaultLocale]]: absoluteUrl(path, defaultLocale) };
  for (const l of translated) languages[HREFLANG[l]] = absoluteUrl(path, l);
  languages["x-default"] = absoluteUrl(path, defaultLocale);
  return { url: absoluteUrl(path, defaultLocale), alternates: { languages }, ...extra };
}

type ProductRow = { slug: string; updated_at: string | null; images: unknown; en: string | null; es: string | null; zh: string | null };
const TRANSLATED = ["en", "es", "zh"] as const satisfies readonly Locale[];

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  // Public catalog data only: the anonymous key, no cookies.
  const supabase = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!, {
    auth: { persistSession: false },
  });

  async function allProducts(): Promise<ProductRow[]> {
    const out: ProductRow[] = [];
    for (let from = 0; from < MAX_PRODUCTS; from += PAGE) {
      // Only the translated names, not the whole translations column: enough
      // to know which languages a product has, and much lighter.
      const { data, error } = await supabase
        .from("products")
        .select("slug, updated_at, images, en:translations->en->>name, es:translations->es->>name, zh:translations->zh->>name")
        .eq("is_active", true)
        .order("id")
        .range(from, from + PAGE - 1);
      // A database error must not fail a deploy (the sitemap is also built
      // then): list what was read; the next hourly rebuild fills the rest.
      if (error) {
        console.error("sitemap: products", error.message);
        break;
      }
      out.push(...((data ?? []) as unknown as ProductRow[]));
      if (!data || data.length < PAGE) break;
    }
    return out;
  }

  const [products, { data: categories }, { data: subCategories }] = await Promise.all([
    allProducts().catch((err: unknown) => {
      console.error("sitemap: products", err instanceof Error ? err.message : err);
      return [] as ProductRow[];
    }),
    supabase.from("categories").select("slug, updated_at"),
    supabase.from("sub_categories").select("slug, category_slug, updated_at").eq("is_active", true).gt("product_count", 0),
  ]);

  return [
    ...STATIC_PAGES.map((p) => entry(p.path, { priority: p.priority, changeFrequency: p.changeFrequency })),
    ...(categories ?? []).map((c) =>
      entry(`/categories/${encodeURIComponent(c.slug)}`, { lastModified: c.updated_at ?? undefined, changeFrequency: "weekly", priority: 0.7 })
    ),
    ...(subCategories ?? []).map((s) =>
      entry(`/categories/${encodeURIComponent(s.category_slug)}/${encodeURIComponent(s.slug)}`, {
        lastModified: s.updated_at ?? undefined,
        changeFrequency: "weekly",
        priority: 0.6,
      })
    ),
    ...products.map((p) =>
      productEntry(
        `/products/${encodeURIComponent(p.slug)}`,
        TRANSLATED.filter((l) => p[l]),
        {
          lastModified: p.updated_at ?? undefined,
          changeFrequency: "weekly",
          priority: 0.8,
          images: Array.isArray(p.images) ? (p.images as string[]).slice(0, 3) : undefined,
        }
      )
    ),
  ];
}
