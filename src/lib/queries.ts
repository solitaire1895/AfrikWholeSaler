import { cache } from "react";
import { unstable_cache } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { createPublicClient } from "@/lib/supabase/public";
import { getLocale } from "@/i18n/server";
import type { Locale } from "@/i18n/config";
import { cleanTranslations, localizedText } from "@/lib/product-i18n";
import type {
  Category,
  Conversation,
  Customer,
  Message,
  Order,
  OrderItem,
  Product,
  QuoteRequest,
  Shipment,
  SubCategory,
} from "@/types";

// ========================================================
// Server-side Supabase queries — AfrikWholesaler
// ========================================================

// --- Type mappers: DB row → frontend type ---

export interface ProductRow {
  id: string;
  name: string;
  slug: string;
  description: string;
  category: string;
  category_slug: string;
  sub_category: string | null;
  sub_category_slug: string | null;
  origin_country: string;
  image_url: string | null;
  images: string[] | null;
  video_url: string | null;
  moq: number;
  price_tiers: Array<{ minQuantity: number; maxQuantity: number | null; price: number; currency: string }> | null;
  stock_status: string;
  badges: string[] | null;
  specs: Array<{ label: string; value: string }> | null;
  shipping_estimate: string | null;
  import_tax_rate: number | null;
  delivery_days_min: number | null;
  delivery_days_max: number | null;
  featured: boolean;
  rating: number;
  review_count: number;
  is_active: boolean;
  translations?: unknown;
}

/** `locale` swaps in that language's name/description; omit it for the default text (admin). */
export function mapProduct(row: ProductRow, locale?: Locale): Product {
  const images = row.images && row.images.length > 0
    ? row.images
    : row.image_url
      ? [row.image_url]
      : [];

  const deliveryEstimate = row.delivery_days_min && row.delivery_days_max
    ? `${row.delivery_days_min}-${row.delivery_days_max} days`
    : "15-30 days";

  return {
    id: row.id,
    slug: row.slug,
    ...localizedText(row, row.translations, locale),
    category: row.category,
    categorySlug: row.category_slug,
    subCategory: row.sub_category || null,
    subCategorySlug: row.sub_category_slug || null,
    images,
    videoUrl: row.video_url || null,
    originCountry: row.origin_country,
    moq: row.moq,
    priceTiers: row.price_tiers || [],
    stockStatus: row.stock_status as Product["stockStatus"],
    badges: (row.badges || []) as Product["badges"],
    specs: row.specs || [],
    shippingEstimate: row.shipping_estimate ? parseFloat(row.shipping_estimate) : 0,
    importTaxEstimate: row.import_tax_rate ? Number(row.import_tax_rate) : 0,
    deliveryEstimate,
    featured: row.featured,
    rating: Number(row.rating),
    reviewCount: row.review_count,
    translations: cleanTranslations(row.translations),
  };
}

/** Shop product lists are shown in the visitor's language; admin gets the default text. */
async function mapAll(rows: ProductRow[], localized = true) {
  const locale = localized ? await getLocale() : undefined;
  return rows.map((r) => mapProduct(r, locale));
}

interface CategoryRow {
  id: string;
  name: string;
  slug: string;
  icon: string | null;
  product_count: number;
  description: string | null;
}

function mapCategory(row: CategoryRow): Category {
  return {
    id: row.id,
    name: row.name,
    slug: row.slug,
    icon: row.icon || "Package",
    productCount: row.product_count,
    image: "",
  };
}

interface SubCategoryRow {
  id: string;
  name: string;
  slug: string;
  description: string | null;
  icon: string | null;
  image: string | null;
  category_id: string;
  category_slug: string;
  product_count: number;
  is_active: boolean;
}

function mapSubCategory(row: SubCategoryRow): SubCategory {
  return {
    id: row.id,
    name: row.name,
    slug: row.slug,
    description: row.description || undefined,
    icon: row.icon || "Package",
    image: row.image || "",
    categoryId: row.category_id,
    categorySlug: row.category_slug,
    productCount: row.product_count,
  };
}

interface CustomerRow {
  id: string;
  user_id: string | null;
  company_name: string;
  contact_name: string;
  email: string;
  phone: string | null;
  country: string;
  city: string | null;
  address: string | null;
  verification_status: string;
  total_orders: number;
  total_spent: number;
  created_at: string;
  profiles?: { role: string; is_active: boolean } | null;
}

function mapCustomer(row: CustomerRow): Customer {
  const [firstName, ...lastNameParts] = row.contact_name.split(" ");
  return {
    id: row.id,
    userId: row.user_id,
    email: row.email,
    firstName: firstName || "",
    lastName: lastNameParts.join(" "),
    phone: row.phone || "",
    company: row.company_name,
    country: row.country,
    city: row.city || null,
    role: row.profiles?.role || "customer",
    isActive: row.profiles?.is_active ?? true,
    verificationStatus: row.verification_status.charAt(0).toUpperCase() + row.verification_status.slice(1) as Customer["verificationStatus"],
    totalOrders: row.total_orders,
    totalSpent: Number(row.total_spent),
    addresses: row.address
      ? [{
          id: `${row.id}-addr`,
          label: "Default",
          street: row.address,
          city: row.city || "",
          country: row.country,
          postalCode: "",
          isDefault: true,
        }]
      : [],
    createdAt: row.created_at,
  };
}

interface OrderRow {
  id: string;
  order_number: string;
  customer_id: string;
  status: string;
  total_amount: number;
  currency: string;
  payment_status: string;
  awaiting_price?: boolean;
  amount_paid?: number | null;
  wallet_applied?: number | null;
  shipping_address: Record<string, string> | null;
  notes: string | null;
  created_at: string;
  updated_at: string;
}

interface OrderItemRow {
  id: string;
  product_id: string | null;
  product_name: string;
  quantity: number;
  unit_price: number;
  total_price: number;
  image_url: string | null;
}

function mapOrderStatus(dbStatus: string): Order["status"] {
  const statusMap: Record<string, Order["status"]> = {
    pending: "Pending",
    confirmed: "Confirmed",
    processing: "Sourcing",
    quality_check: "Quality Check",
    shipped: "Shipped",
    in_transit: "In Customs",
    delivered: "Delivered",
    cancelled: "Cancelled",
    refunded: "Cancelled",
  };
  return statusMap[dbStatus] || "Pending";
}

function mapOrderItems(rows: OrderItemRow[]): OrderItem[] {
  return rows.map((row) => ({
    productId: row.product_id || "",
    productName: row.product_name,
    productImage: row.image_url || "",
    quantity: row.quantity,
    unitPrice: Number(row.unit_price),
    totalPrice: Number(row.total_price),
  }));
}

interface QuoteRow {
  id: string;
  customer_id: string | null;
  user_id: string | null;
  product_id: string | null;
  product_name: string;
  quantity: number;
  target_price: number | null;
  destination_country: string;
  description: string | null;
  attachments: string[] | null;
  status: string;
  created_at: string;
}

function mapQuoteStatus(dbStatus: string): QuoteRequest["status"] {
  const statusMap: Record<string, QuoteRequest["status"]> = {
    draft: "Submitted",
    submitted: "Submitted",
    under_review: "Under Review",
    quoted: "Quoted",
    accepted: "Accepted",
    rejected: "Rejected",
    expired: "Expired",
  };
  return statusMap[dbStatus] || "Submitted";
}

function mapQuoteRequest(row: QuoteRow): QuoteRequest {
  return {
    id: row.id,
    productId: row.product_id,
    productName: row.product_name,
    quantity: row.quantity,
    targetPrice: row.target_price ? Number(row.target_price) : 0,
    destinationCountry: row.destination_country,
    attachments: row.attachments || [],
    status: mapQuoteStatus(row.status),
    createdAt: row.created_at,
  };
}

interface ShipmentRow {
  id: string;
  shipment_number: string;
  order_id: string | null;
  customer_id: string;
  carrier: string;
  tracking_number: string | null;
  status: string;
  estimated_delivery: string | null;
  milestones: Array<{ status: string; timestamp: string; note?: string; location?: string }> | null;
}

function mapShipment(row: ShipmentRow): Shipment {
  const milestones = (row.milestones || []).map((m) => ({
    status: m.status,
    location: m.location || "",
    timestamp: m.timestamp,
    completed: true, // milestones stored in DB are completed ones
  }));

  return {
    id: row.id,
    orderId: row.order_id || "",
    carrier: row.carrier,
    trackingNumber: row.tracking_number || "",
    milestones,
    estimatedDelivery: row.estimated_delivery
      ? new Date(row.estimated_delivery).toLocaleDateString("en-US", {
          year: "numeric",
          month: "long",
          day: "numeric",
        })
      : "TBD",
  };
}

interface ConversationRow {
  id: string;
  customer_id: string;
  user_id: string | null;
  assigned_agent_id: string | null;
  status: string;
  priority: string;
  tags: string[] | null;
  subject: string | null;
  last_message_at: string | null;
  created_at: string;
}

interface MessageRow {
  id: string;
  conversation_id: string;
  sender_type: string;
  sender_id: string | null;
  content: string;
  attachments: string[] | null;
  is_internal_note: boolean;
  read_at: string | null;
  created_at: string;
}

function mapMessage(row: MessageRow): Message {
  const senderRoleMap: Record<string, Message["senderRole"]> = {
    customer: "customer",
    agent: "agent",
    ai_assistant: "ai",
    system: "ai",
  };

  return {
    id: row.id,
    conversationId: row.conversation_id,
    senderId: row.sender_id || "",
    senderRole: senderRoleMap[row.sender_type] || "customer",
    content: row.content,
    attachments: row.attachments || [],
    isInternalNote: row.is_internal_note,
    createdAt: row.created_at,
  };
}

// ========================================================
// Public query functions
// ========================================================

// --- Catalog caching ---
//
// Public catalog reads (products, categories, sub-categories) are cached for
// CATALOG_TTL seconds and shared by every visitor, so a page view no longer
// hits the database each time. Admin edits call revalidateTag(CATALOG_TAG)
// (see app/actions/crud.ts), so changes made in the admin show up at once;
// rows written directly to the database (imports) show up within CATALOG_TTL.
// A failed query throws inside the cached function, so errors are never
// cached: the caller just gets an empty result for that one request, as before.

export const CATALOG_TAG = "catalog";
const CATALOG_TTL = 300;

/** Every column ProductRow uses: no search_vector, embeddings, etc. */
export const PRODUCT_COLUMNS =
  "id, name, slug, description, category, category_slug, sub_category, sub_category_slug, origin_country, image_url, images, video_url, moq, price_tiers, stock_status, badges, specs, shipping_estimate, import_tax_rate, delivery_days_min, delivery_days_max, featured, rating, review_count, is_active, translations";

const CATEGORY_COLUMNS = "id, name, slug, icon, product_count, description";
const SUB_CATEGORY_COLUMNS =
  "id, name, slug, description, icon, image, category_id, category_slug, product_count, is_active";

function cachedCatalog<A extends unknown[], R>(key: string, fn: (...args: A) => Promise<R>) {
  return unstable_cache(fn, ["catalog", key], { revalidate: CATALOG_TTL, tags: [CATALOG_TAG] });
}

/** Runs a cached catalog read; on a database error returns `fallback` (uncached). */
async function orFallback<R>(read: Promise<R>, fallback: R): Promise<R> {
  try {
    return await read;
  } catch {
    return fallback;
  }
}

// --- Products ---
//
// The cache keeps raw rows (all languages); each request then picks the
// visitor's language with mapAll / mapProduct, so one cached copy serves
// every locale.

async function selectProducts(build: (q: ReturnType<ReturnType<typeof createPublicClient>["from"]>) => PromiseLike<{ data: unknown; error: unknown }>) {
  const { data, error } = await build(createPublicClient().from("products"));
  if (error) throw error;
  return (data ?? []) as ProductRow[];
}

/** All active products, read fresh from the database (admin pages). */
export async function getProductsFresh({ localized = false } = {}): Promise<Product[]> {
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("products")
    .select(PRODUCT_COLUMNS)
    .eq("is_active", true)
    .order("created_at", { ascending: false });

  if (error || !data) return [];
  return mapAll(data as ProductRow[], localized);
}

const readFeaturedProducts = cachedCatalog("products:featured", (limit: number) =>
  selectProducts((q) =>
    q.select(PRODUCT_COLUMNS).eq("is_active", true).eq("featured", true).order("rating", { ascending: false }).limit(limit)
  )
);

export async function getFeaturedProducts(limit = 8): Promise<Product[]> {
  return mapAll(await orFallback(readFeaturedProducts(limit), []));
}

const readProductBySlug = cachedCatalog("products:slug", async (slug: string) => {
  const rows = await selectProducts((q) => q.select(PRODUCT_COLUMNS).eq("slug", slug).eq("is_active", true).limit(1));
  return rows[0] ?? null;
});

export async function getProductBySlug(slug: string): Promise<Product | null> {
  const row = await orFallback(readProductBySlug(slug), null);
  return row ? mapProduct(row, await getLocale()) : null;
}

/** Admin: products imported from a CSV that still need photos (hidden from the shop). */
export async function getDraftProducts({ localized = true } = {}): Promise<Product[]> {
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("products")
    .select(PRODUCT_COLUMNS)
    .eq("is_active", false)
    .eq("images", "[]")
    .order("created_at", { ascending: false })
    .limit(500);

  if (error || !data) return [];
  return mapAll(data as ProductRow[], localized);
}

// --- Product lists (shop): 48 at a time, filtered and sorted in the database ---
//
// /products and the category pages used to send every matching product to the
// browser (4,167 products, ~3.6 MB) and filter there. They now ask for one
// page at a time; "Show more" calls /api/products for the next one.

export const LIST_PAGE_SIZE = 48;
export const LIST_SORTS = ["featured", "price-low", "price-high", "rating"] as const;
export type ListSort = (typeof LIST_SORTS)[number];
/** ?filter= values of /products and the badge each one shows. */
export const LIST_BADGES = { featured: "Featured", "best-seller": "Best Seller", new: "New" } as const;
const STOCK_STATUSES = ["In Stock", "Low Stock", "Out of Stock", "Pre-Order"] as const;

export interface ListQuery {
  category: string | null;
  sub: string | null;
  stock: (typeof STOCK_STATUSES)[number] | null;
  badge: keyof typeof LIST_BADGES | null;
  sort: ListSort;
  q: string;
  offset: number;
}

const slugParam = (v: string | null | undefined) => (v && /^[a-z0-9-]{1,100}$/.test(v) ? v : null);

/** Reads a list request from URL parameters; anything unknown falls back to "all". */
export function parseListQuery(get: (name: string) => string | null | undefined): ListQuery {
  const stock = get("stock");
  const badge = get("filter");
  const sort = get("sort");
  return {
    category: slugParam(get("category")),
    sub: slugParam(get("sub")),
    stock: (STOCK_STATUSES as readonly string[]).includes(stock ?? "") ? (stock as ListQuery["stock"]) : null,
    badge: badge && badge in LIST_BADGES ? (badge as ListQuery["badge"]) : null,
    sort: (LIST_SORTS as readonly string[]).includes(sort ?? "") ? (sort as ListSort) : "featured",
    // Characters that would change the meaning of the database filter are dropped.
    q: (get("q") ?? "").replace(/[,()*%\\:"']/g, " ").replace(/\s+/g, " ").trim().slice(0, 80),
    offset: Math.min(10_000, Math.max(0, Math.floor(Number(get("offset")) || 0))),
  };
}

/** Columns a product card needs (no specs, video or anything the card doesn't show). */
const CARD_COLUMNS =
  "id, name, slug, description, category, category_slug, sub_category, sub_category_slug, origin_country, image_url, images, moq, price_tiers, stock_status, badges, shipping_estimate, import_tax_rate, delivery_days_min, delivery_days_max, featured, rating, review_count, translations";

async function readListPage(category: string | null, sub: string | null, stock: string | null, badge: string | null, sort: ListSort, q: string, offset: number) {
  let query = createPublicClient().from("products").select(CARD_COLUMNS, { count: "exact" }).eq("is_active", true);
  if (category) query = query.eq("category_slug", category);
  if (sub) query = query.eq("sub_category_slug", sub);
  if (stock) query = query.eq("stock_status", stock);
  if (badge) query = query.filter("badges", "cs", JSON.stringify([LIST_BADGES[badge as keyof typeof LIST_BADGES]]));
  if (q) query = query.or(`name.ilike.*${q}*,description.ilike.*${q}*,category.ilike.*${q}*`);
  // Same orders as the browser used: first price tier, rating, or featured first then newest.
  if (sort === "price-low" || sort === "price-high") {
    query = query.order("price_tiers->0->price", { ascending: sort === "price-low", nullsFirst: false });
  } else if (sort === "rating") {
    query = query.order("rating", { ascending: false });
  } else {
    query = query.order("featured", { ascending: false }).order("created_at", { ascending: false });
  }
  // Ties: newest first, like the old list; the id keeps pages stable.
  if (sort !== "featured") query = query.order("created_at", { ascending: false });
  const { data, error, count } = await query.order("id").range(offset, offset + LIST_PAGE_SIZE - 1);
  if (error) throw error;
  return { rows: (data ?? []) as unknown as ProductRow[], total: count ?? 0 };
}

// Lists without a search are cached (a few hundred combinations at most);
// typed searches are not, there would be one entry per text typed.
const readListPageCached = cachedCatalog("products:list", readListPage);

/** One page of a shop product list, as cards in the visitor's language, and how many match in all. */
export async function listProducts(query: ListQuery, locale?: Locale): Promise<{ items: Product[]; total: number }> {
  const { category, sub, stock, badge, sort, q, offset } = query;
  const read = q ? readListPage : readListPageCached;
  const { rows, total } = await orFallback(read(category, sub, stock, badge, sort, q, offset), { rows: [], total: 0 });
  const lang = locale ?? (await getLocale());
  return { items: rows.map((r) => toCard(mapProduct(r, lang))), total };
}

// --- Categories ---

const readCategories = cachedCatalog("categories", async () => {
  const { data, error } = await createPublicClient()
    .from("categories")
    .select(CATEGORY_COLUMNS)
    .order("name", { ascending: true });
  if (error) throw error;
  return ((data ?? []) as CategoryRow[]).map(mapCategory);
});

export async function getCategories(): Promise<Category[]> {
  return orFallback(readCategories(), []);
}

const readCategoryBySlug = cachedCatalog("categories:slug", async (slug: string) => {
  const { data, error } = await createPublicClient()
    .from("categories")
    .select(CATEGORY_COLUMNS)
    .eq("slug", slug)
    .maybeSingle();
  if (error) throw error;
  return data ? mapCategory(data as CategoryRow) : null;
});

export async function getCategoryBySlug(slug: string): Promise<Category | null> {
  return orFallback(readCategoryBySlug(slug), null);
}

// --- Sub-Categories ---

const readSubCategories = cachedCatalog("sub-categories", async () => {
  const { data, error } = await createPublicClient()
    .from("sub_categories")
    .select(SUB_CATEGORY_COLUMNS)
    .eq("is_active", true)
    .order("name", { ascending: true });
  if (error) throw error;
  return ((data ?? []) as SubCategoryRow[]).map(mapSubCategory);
});

export async function getSubCategories(): Promise<SubCategory[]> {
  return orFallback(readSubCategories(), []);
}

const readSubCategoriesByCategory = cachedCatalog("sub-categories:category", async (categorySlug: string) => {
  const { data, error } = await createPublicClient()
    .from("sub_categories")
    .select(SUB_CATEGORY_COLUMNS)
    .eq("category_slug", categorySlug)
    .eq("is_active", true)
    .order("name", { ascending: true });
  if (error) throw error;
  return ((data ?? []) as SubCategoryRow[]).map(mapSubCategory);
});

export async function getSubCategoriesByCategory(categorySlug: string): Promise<SubCategory[]> {
  return orFallback(readSubCategoriesByCategory(categorySlug), []);
}

export async function getSubCategoryBySlug(slug: string): Promise<SubCategory | null> {
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("sub_categories")
    .select("*")
    .eq("slug", slug)
    .eq("is_active", true)
    .single();

  if (error || !data) return null;
  return mapSubCategory(data as SubCategoryRow);
}

// --- Customer ---

/**
 * The logged-in user's customer row (created on first use).
 * Memoised per request with React cache(): the dashboard layout and page both
 * ask for it, and now share one lookup.
 */
export const getCurrentCustomer = cache(async (): Promise<Customer | null> => {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return null;

  // Try to fetch existing customer record
  const { data, error } = await supabase
    .from("customers")
    .select("*")
    .eq("user_id", user.id)
    .maybeSingle();

  if (data) return mapCustomer(data as CustomerRow);

  // No customer row found — auto-create one from profile data
  // This prevents redirect loops for users who have a profile but no customer record
  const { data: profile } = await supabase
    .from("profiles")
    .select("*")
    .eq("id", user.id)
    .single();

  if (!profile) return null;

  const contactName = [profile.first_name, profile.last_name]
    .filter(Boolean)
    .join(" ") || user.email || "Unknown User";
  const companyName = profile.company || "Individual Buyer";

  const { data: newCustomer, error: insertError } = await supabase
    .from("customers")
    .insert({
      user_id: user.id,
      company_name: companyName,
      contact_name: contactName,
      email: profile.email || user.email,
      phone: profile.phone || null,
      country: profile.country || "Unknown",
    })
    .select("*")
    .single();

  if (insertError || !newCustomer) return null;
  return mapCustomer(newCustomer as CustomerRow);
});

export async function getCustomerById(id: string): Promise<Customer | null> {
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("customers")
    .select("*")
    .eq("id", id)
    .single();

  if (error || !data) return null;
  return mapCustomer(data as CustomerRow);
}

export async function getAllCustomers(): Promise<Customer[]> {
  const supabase = await createClient();
  
  // Fetch customers and profiles separately (join through auth.users doesn't work via API)
  const [customersRes, profilesRes] = await Promise.all([
    supabase.from("customers").select("*").order("created_at", { ascending: false }),
    supabase.from("profiles").select("id, role, is_active"),
  ]);

  if (customersRes.error || !customersRes.data) return [];

  // Build a profile lookup map
  const profileMap = new Map<string, { role: string; is_active: boolean }>();
  if (profilesRes.data) {
    for (const p of profilesRes.data as Array<{ id: string; role: string; is_active: boolean }>) {
      profileMap.set(p.id, { role: p.role, is_active: p.is_active });
    }
  }

  // Merge profile data into customer rows
  return (customersRes.data as CustomerRow[]).map((row) => {
    const profile = row.user_id ? profileMap.get(row.user_id) : null;
    return mapCustomer({
      ...row,
      profiles: profile ? { role: profile.role, is_active: profile.is_active } : null,
    });
  });
}

// --- Orders ---

// Orders are read together with their items in ONE query (PostgREST embed),
// instead of one extra order_items query per order.
const ORDER_WITH_ITEMS = "*, order_items(*)";

type OrderWithItemsRow = OrderRow & { order_items: OrderItemRow[] | null };

function mapOrderWithItems(orderRow: OrderWithItemsRow): Order {
  const itemRows = [...(orderRow.order_items || [])].sort((x, y) =>
    String((x as { created_at?: string }).created_at ?? "").localeCompare(
      String((y as { created_at?: string }).created_at ?? "")
    )
  );
  return {
    id: orderRow.id,
    orderNumber: orderRow.order_number,
    customerId: orderRow.customer_id,
    items: mapOrderItems(itemRows),
    status: mapOrderStatus(orderRow.status),
    totalAmount: Number(orderRow.total_amount),
    currency: orderRow.currency,
    paymentStatus: orderRow.payment_status as Order["paymentStatus"],
    awaitingPrice: orderRow.awaiting_price ?? false,
    amountPaid: Number(orderRow.amount_paid ?? 0),
    walletApplied: Number(orderRow.wallet_applied ?? 0),
    createdAt: orderRow.created_at,
    updatedAt: orderRow.updated_at,
  };
}

export async function getOrdersByCustomer(customerId: string): Promise<Order[]> {
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("orders")
    .select(ORDER_WITH_ITEMS)
    .eq("customer_id", customerId)
    .order("created_at", { ascending: false });

  if (error || !data) return [];
  return (data as OrderWithItemsRow[]).map(mapOrderWithItems);
}

/** All orders, newest first. Pass `limit` when only the latest few are shown. */
export async function getAllOrders(limit?: number): Promise<Order[]> {
  const supabase = await createClient();
  let query = supabase
    .from("orders")
    .select(ORDER_WITH_ITEMS)
    .order("created_at", { ascending: false });
  if (limit) query = query.limit(limit);
  const { data, error } = await query;

  if (error || !data) return [];
  return (data as OrderWithItemsRow[]).map(mapOrderWithItems);
}

export async function getOrderById(id: string): Promise<Order | null> {
  const supabase = await createClient();
  const { data: orderRow, error } = await supabase
    .from("orders")
    .select("*")
    .eq("id", id)
    .single();

  if (error || !orderRow) return null;

  const { data: itemsData } = await supabase
    .from("order_items")
    .select("*")
    .eq("order_id", id)
    .order("created_at", { ascending: true });

  const items = mapOrderItems((itemsData || []) as OrderItemRow[]);

  return {
    id: orderRow.id,
    orderNumber: orderRow.order_number,
    customerId: orderRow.customer_id,
    items,
    status: mapOrderStatus(orderRow.status),
    totalAmount: Number(orderRow.total_amount),
    currency: orderRow.currency,
    createdAt: orderRow.created_at,
    updatedAt: orderRow.updated_at,
  };
}

// --- Quote Requests ---

export async function getQuotesByCustomer(customerId: string): Promise<QuoteRequest[]> {
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("quote_requests")
    .select("*")
    .eq("customer_id", customerId)
    .order("created_at", { ascending: false });

  if (error || !data) return [];
  return (data as QuoteRow[]).map(mapQuoteRequest);
}

export async function getQuotesByUser(userId: string): Promise<QuoteRequest[]> {
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("quote_requests")
    .select("*")
    .eq("user_id", userId)
    .order("created_at", { ascending: false });

  if (error || !data) return [];
  return (data as QuoteRow[]).map(mapQuoteRequest);
}

/** All quote requests, newest first. Pass `limit` when only the latest few are shown. */
export async function getAllQuotes(limit?: number): Promise<QuoteRequest[]> {
  const supabase = await createClient();
  let query = supabase
    .from("quote_requests")
    .select("*")
    .order("created_at", { ascending: false });
  if (limit) query = query.limit(limit);
  const { data, error } = await query;

  if (error || !data) return [];
  return (data as QuoteRow[]).map(mapQuoteRequest);
}

// --- Shipments ---

export async function getShipmentsByCustomer(customerId: string): Promise<Shipment[]> {
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("shipments")
    .select("*")
    .eq("customer_id", customerId)
    .order("created_at", { ascending: false });

  if (error || !data) return [];
  return (data as ShipmentRow[]).map(mapShipment);
}

export async function getAllShipments(): Promise<Shipment[]> {
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("shipments")
    .select("*")
    .order("created_at", { ascending: false });

  if (error || !data) return [];
  return (data as ShipmentRow[]).map(mapShipment);
}

// --- Conversations & Messages ---

export async function getConversationsByCustomer(customerId: string): Promise<Conversation[]> {
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("conversations")
    .select("*")
    .eq("customer_id", customerId)
    .order("last_message_at", { ascending: false, nullsFirst: false });

  if (error || !data) return [];

  const conversations = data as ConversationRow[];
  if (conversations.length === 0) return [];

  // One query each for the unread messages and the customer's name, instead
  // of two queries per conversation. Every conversation here belongs to the
  // same customer.
  const [unreadRes, customerRes] = await Promise.all([
    supabase
      .from("messages")
      .select("conversation_id")
      .in("conversation_id", conversations.map((c) => c.id))
      .is("read_at", null)
      .neq("sender_type", "customer"),
    supabase.from("customers").select("contact_name").eq("id", customerId).maybeSingle(),
  ]);

  const unreadByConversation = new Map<string, number>();
  for (const row of (unreadRes.data || []) as Array<{ conversation_id: string }>) {
    unreadByConversation.set(row.conversation_id, (unreadByConversation.get(row.conversation_id) || 0) + 1);
  }
  const customerName = customerRes.data?.contact_name || "Unknown";

  return conversations.map((conv) => ({
    id: conv.id,
    customerId: conv.customer_id,
    customerName,
    assignedAgentId: conv.assigned_agent_id,
    priority: (conv.priority.charAt(0).toUpperCase() + conv.priority.slice(1)) as Conversation["priority"],
    tags: conv.tags || [],
    unreadCount: unreadByConversation.get(conv.id) || 0,
    lastMessageAt: conv.last_message_at || conv.created_at,
  }));
}

export async function getAllConversations(): Promise<Conversation[]> {
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("conversations")
    .select("*")
    .order("last_message_at", { ascending: false, nullsFirst: false });

  if (error || !data) return [];

  const conversations = data as ConversationRow[];
  const result: Conversation[] = [];

  for (const conv of conversations) {
    const { count } = await supabase
      .from("messages")
      .select("*", { count: "exact", head: true })
      .eq("conversation_id", conv.id)
      .is("read_at", null)
      .neq("sender_type", "customer");

    const { data: customerData } = await supabase
      .from("customers")
      .select("contact_name")
      .eq("id", conv.customer_id)
      .single();

    result.push({
      id: conv.id,
      customerId: conv.customer_id,
      customerName: customerData?.contact_name || "Unknown",
      assignedAgentId: conv.assigned_agent_id,
      priority: (conv.priority.charAt(0).toUpperCase() + conv.priority.slice(1)) as Conversation["priority"],
      tags: conv.tags || [],
      unreadCount: count || 0,
      lastMessageAt: conv.last_message_at || conv.created_at,
    });
  }

  return result;
}

export async function getMessagesByConversation(conversationId: string): Promise<Message[]> {
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("messages")
    .select("*")
    .eq("conversation_id", conversationId)
    .order("created_at", { ascending: true });

  if (error || !data) return [];
  return (data as MessageRow[]).map(mapMessage);
}

// --- Profile / Auth helpers ---

/** The logged-in user's profile row. Memoised per request (layout + page + isUserStaff share it). */
export const getCurrentUserProfile = cache(async () => {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return null;

  const { data, error } = await supabase
    .from("profiles")
    .select("*")
    .eq("id", user.id)
    .single();

  if (error || !data) return null;
  return data;
});

export async function isUserStaff(): Promise<boolean> {
  const profile = await getCurrentUserProfile();
  if (!profile) return false;
  const staffRoles = ["sales_rep", "support_agent", "warehouse_staff", "logistics_staff", "operations_manager", "admin", "super_admin"];
  return staffRoles.includes(profile.role);
}

export async function isUserAdmin(): Promise<boolean> {
  const profile = await getCurrentUserProfile();
  if (!profile) return false;
  return ["admin", "super_admin"].includes(profile.role);
}

// --- Staff ---

interface StaffRow {
  id: string;
  user_id: string;
  employee_id: string | null;
  department: string | null;
  position: string | null;
  hire_date: string | null;
  is_active: boolean;
  created_at: string;
}

export async function getAllStaff(): Promise<Array<{
  id: string;
  userId: string;
  employeeId: string | null;
  department: string;
  position: string;
  firstName: string;
  lastName: string;
  email: string;
  role: string;
  avatarUrl: string | null;
  hireDate: string | null;
  isActive: boolean;
  profileIsActive: boolean;
}>> {
  const supabase = await createClient();
  
  // Fetch staff and profiles separately (join through auth.users doesn't work via API)
  const [staffRes, profilesRes] = await Promise.all([
    supabase.from("staff").select("*").order("created_at", { ascending: false }),
    supabase.from("profiles").select("id, email, first_name, last_name, role, avatar_url, is_active"),
  ]);

  if (staffRes.error || !staffRes.data) return [];

  // Build a profile lookup map
  const profileMap = new Map<string, { email: string; first_name: string | null; last_name: string | null; role: string; avatar_url: string | null; is_active: boolean }>();
  if (profilesRes.data) {
    for (const p of profilesRes.data as Array<{ id: string; email: string; first_name: string | null; last_name: string | null; role: string; avatar_url: string | null; is_active: boolean }>) {
      profileMap.set(p.id, p);
    }
  }

  return (staffRes.data as StaffRow[]).map((row) => {
    const profile = profileMap.get(row.user_id);
    return {
      id: row.id,
      userId: row.user_id,
      employeeId: row.employee_id,
      department: row.department || "General",
      position: row.position || "Staff",
      firstName: profile?.first_name || "",
      lastName: profile?.last_name || "",
      email: profile?.email || "",
      role: profile?.role || "staff",
      avatarUrl: profile?.avatar_url || null,
      hireDate: row.hire_date,
      isActive: row.is_active,
      profileIsActive: profile?.is_active ?? true,
    };
  });
}

// --- All Profiles (for admin user search) ---

export async function getAllProfiles(): Promise<Array<{
  id: string;
  email: string;
  firstName: string;
  lastName: string;
  role: string;
  isActive: boolean;
}>> {
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("profiles")
    .select("id, email, first_name, last_name, role, is_active")
    .order("created_at", { ascending: false });

  if (error || !data) return [];

  return (data as Array<{ id: string; email: string; first_name: string | null; last_name: string | null; role: string; is_active: boolean }>).map((row) => ({
    id: row.id,
    email: row.email,
    firstName: row.first_name || "",
    lastName: row.last_name || "",
    role: row.role,
    isActive: row.is_active,
  }));
}

// --- Dashboard Stats ---

export async function getAdminDashboardStats(): Promise<{
  totalRevenue: number;
  pendingQuotes: number;
  activeOrders: number;
  activeShipments: number;
  unreadMessages: number;
  totalCustomers: number;
  totalProducts: number;
}> {
  const supabase = await createClient();

  const [ordersRes, quotesRes, shipmentsRes, convsRes, customersRes, productsRes] = await Promise.all([
    supabase.from("orders").select("total_amount, status").neq("status", "cancelled"),
    supabase.from("quote_requests").select("status").in("status", ["submitted", "under_review"]),
    supabase.from("shipments").select("status, milestones").neq("status", "delivered"),
    supabase.from("conversations").select("status").eq("status", "open"),
    supabase.from("customers").select("id", { count: "exact", head: true }),
    supabase.from("products").select("id", { count: "exact", head: true }).eq("is_active", true),
  ]);

  const totalRevenue = (ordersRes.data || []).reduce((sum, o) => sum + Number(o.total_amount), 0);
  const pendingQuotes = quotesRes.data?.length || 0;
  const activeOrders = ordersRes.data?.filter((o) => !["delivered", "cancelled"].includes(o.status)).length || 0;
  const activeShipments = shipmentsRes.data?.length || 0;
  const unreadMessages = convsRes.data?.length || 0;
  const totalCustomers = customersRes.count || 0;
  const totalProducts = productsRes.count || 0;

  return { totalRevenue, pendingQuotes, activeOrders, activeShipments, unreadMessages, totalCustomers, totalProducts };
}

export async function getCustomerDashboardStats(customerId: string): Promise<{
  activeOrders: number;
  inTransit: number;
  pendingQuotes: number;
  unreadMessages: number;
  totalSpent: number;
}> {
  const supabase = await createClient();

  const [ordersRes, shipmentsRes, quotesRes, convsRes] = await Promise.all([
    supabase.from("orders").select("total_amount, status").eq("customer_id", customerId),
    supabase.from("shipments").select("status").eq("customer_id", customerId).neq("status", "delivered"),
    supabase.from("quote_requests").select("status").eq("customer_id", customerId).in("status", ["submitted", "under_review"]),
    supabase.from("conversations").select("id", { count: "exact", head: true }).eq("customer_id", customerId),
  ]);

  const orders = ordersRes.data || [];
  const activeOrders = orders.filter((o) => !["delivered", "cancelled"].includes(o.status)).length;
  const totalSpent = orders.reduce((sum, o) => sum + Number(o.total_amount), 0);
  const inTransit = shipmentsRes.data?.length || 0;
  const pendingQuotes = quotesRes.data?.length || 0;
  const unreadMessages = convsRes.count || 0;

  return { activeOrders, inTransit, pendingQuotes, unreadMessages, totalSpent };
}

// --- Related Products ---

const readRelatedProducts = cachedCatalog(
  "products:related",
  (categorySlug: string, productId: string, limit: number) =>
    selectProducts((q) =>
      q.select(PRODUCT_COLUMNS).eq("category_slug", categorySlug).eq("is_active", true).neq("id", productId).limit(limit)
    )
);

export async function getRelatedProducts(product: Product, limit = 4): Promise<Product[]> {
  return mapAll(await orFallback(readRelatedProducts(product.categorySlug, product.id, limit), []));
}

// --- Purchase Requests ---

export interface PurchaseRequest {
  id: string;
  prNumber: string;
  quoteRequestId: string | null;
  productName: string;
  description: string | null;
  quantity: number;
  targetUnitPrice: number | null;
  factoryName: string | null;
  factoryContact: string | null;
  factoryQuotedPrice: number | null;
  status: string;
  notes: string | null;
  adminNotes: string | null;
  requestedBy: string;
  expectedDeliveryDate: string | null;
  createdAt: string;
}

interface PurchaseRequestRow {
  id: string;
  pr_number: string;
  quote_request_id: string | null;
  product_name: string;
  description: string | null;
  quantity: number;
  target_unit_price: number | null;
  factory_name: string | null;
  factory_contact: string | null;
  factory_quoted_price: number | null;
  status: string;
  notes: string | null;
  admin_notes: string | null;
  requested_by: string;
  expected_delivery_date: string | null;
  created_at: string;
}

function mapPurchaseRequest(row: PurchaseRequestRow): PurchaseRequest {
  return {
    id: row.id,
    prNumber: row.pr_number,
    quoteRequestId: row.quote_request_id,
    productName: row.product_name,
    description: row.description,
    quantity: row.quantity,
    targetUnitPrice: row.target_unit_price ? Number(row.target_unit_price) : null,
    factoryName: row.factory_name,
    factoryContact: row.factory_contact,
    factoryQuotedPrice: row.factory_quoted_price ? Number(row.factory_quoted_price) : null,
    status: row.status,
    notes: row.notes,
    adminNotes: row.admin_notes,
    requestedBy: row.requested_by,
    expectedDeliveryDate: row.expected_delivery_date,
    createdAt: row.created_at,
  };
}

export async function getAllPurchaseRequests(): Promise<PurchaseRequest[]> {
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("purchase_requests")
    .select("*")
    .order("created_at", { ascending: false });

  if (error || !data) return [];
  return (data as PurchaseRequestRow[]).map(mapPurchaseRequest);
}


// --- Countries ---

export async function getCountries(): Promise<Array<{ id: number; name: string; code: string; region: string }>> {
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("countries")
    .select("id, name, code, region")
    .eq("is_active", true)
    .order("name", { ascending: true });

  if (error || !data) return [];
  return data as Array<{ id: number; name: string; code: string; region: string }>;
}

/**
 * What a product card and the list filters need, nothing more. Lists send
 * every product to the browser: full descriptions, translations and specs
 * made /products weigh 8 MB.
 */
export function toCard(p: Product): Product {
  return {
    ...p,
    description: p.description.length > 200 ? `${p.description.slice(0, 200)}…` : p.description,
    images: p.images.slice(0, 1),
    specs: [],
    videoUrl: null,
    translations: undefined,
  };
}
