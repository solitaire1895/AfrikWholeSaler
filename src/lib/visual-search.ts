import "server-only";

// ========================================================
// Camera search, server side: no model here (shared hosting can't run one).
// Browsers send 512-number vectors (see visual-search-client.ts); this file
// validates them and lists the product photos still to index.
// ========================================================

export const DIMENSIONS = 512;

/** A well-formed embedding from the browser, or null. */
export function parseEmbedding(value: unknown): number[] | null {
  if (!Array.isArray(value) || value.length !== DIMENSIONS) return null;
  const v = value.map(Number);
  return v.every((x) => Number.isFinite(x) && Math.abs(x) <= 1) ? v : null;
}

/** pgvector text form: "[0.1,0.2,...]". */
export const toVector = (v: number[]) => `[${v.join(",")}]`;

type ProductPhotoRow = { id: string; photo: string | null; image_url: string | null };
const mainPhoto = (p: ProductPhotoRow) => p.photo || p.image_url || null;

/** Stored key: "<model>|<photo url>", so a photo change or a new model both re-index. */
export const indexKey = (model: string, url: string) => `${model}|${url}`;

/**
 * Active products whose main photo has no embedding for `model` yet.
 * With `productIds` only those products are checked (two small queries, used
 * after a save). Without, the whole catalogue is scanned, reading only the
 * product id and its first photo (the "Index photos" button).
 */
export async function pendingProductPhotos(model: string, limit = 50, productIds?: string[]) {
  const { createAdminClient } = await import("@/lib/supabase/admin");
  const db = createAdminClient();
  const PHOTO_COLUMNS = "id, image_url, photo:images->>0";

  let products: ProductPhotoRow[];
  let done: { product_id: string; image_url: string }[];

  if (productIds?.length) {
    const ids = productIds.slice(0, 50);
    const [p, e] = await Promise.all([
      db.from("products").select(PHOTO_COLUMNS).eq("is_active", true).in("id", ids),
      db.from("product_image_embeddings").select("product_id, image_url").in("product_id", ids),
    ]);
    if (p.error) throw p.error;
    if (e.error) throw e.error;
    products = (p.data ?? []) as unknown as ProductPhotoRow[];
    done = (e.data ?? []) as { product_id: string; image_url: string }[];
  } else {
    // PostgREST returns at most 1000 rows per request: page through.
    async function all<T>(table: string, columns: string, active: boolean) {
      const out: T[] = [];
      for (let from = 0; from < 50_000; from += 1000) {
        let q = db.from(table).select(columns).order(table === "products" ? "id" : "product_id").range(from, from + 999);
        if (active) q = q.eq("is_active", true);
        const { data, error } = await q;
        if (error) throw error;
        out.push(...((data ?? []) as T[]));
        if (!data || data.length < 1000) break;
      }
      return out;
    }
    [products, done] = await Promise.all([
      all<ProductPhotoRow>("products", PHOTO_COLUMNS, true),
      all<{ product_id: string; image_url: string }>("product_image_embeddings", "product_id, image_url", false),
    ]);
  }

  const indexed = new Map(done.map((d) => [d.product_id, d.image_url]));
  const todo = products.flatMap((p) => {
    const url = mainPhoto(p);
    return url && indexed.get(p.id) !== indexKey(model, url) ? [{ id: p.id, url }] : [];
  });
  return { items: todo.slice(0, limit), remaining: todo.length };
}
