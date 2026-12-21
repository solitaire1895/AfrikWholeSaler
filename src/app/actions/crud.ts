"use server";

import { after } from "next/server";
import { sendChatMessageEmail } from "@/lib/email";
import { rateLimit } from "@/lib/rate-limit";
import { detectImage, detectVideo } from "@/lib/file-signature";
import { slugify } from "@/lib/slug";
import { cleanTranslations } from "@/lib/product-i18n";
import { IMPORT_MAX_ROWS, type ImportRow } from "@/lib/product-import";

/** URL-safe product slug, made unique ("men-hoodie", "men-hoodie-2"…). */
async function uniqueProductSlug(
  supabase: Awaited<ReturnType<typeof createClient>>,
  wanted: string,
  excludeId?: string
): Promise<string> {
  const base = slugify(wanted) || "product";
  const { data } = await supabase.from("products").select("id, slug").like("slug", `${base}%`);
  const taken = new Set((data ?? []).filter((p) => p.id !== excludeId).map((p) => p.slug as string));
  if (!taken.has(base)) return base;
  for (let n = 2; ; n++) if (!taken.has(`${base}-${n}`)) return `${base}-${n}`;
}
import { te } from "@/i18n/errors";
import { createClient } from "@/lib/supabase/server";
import { revalidatePath, revalidateTag } from "next/cache";
import { CATALOG_TAG } from "@/lib/queries";

// ========================================================
// Server Actions — AfrikWholesaler CRUD
// ========================================================

interface ActionResult {
  success: boolean;
  error?: string;
  data?: unknown;
}

// --- Quote Request Actions ---

export async function createQuoteRequest(input: {
  productId: string | null;
  productName: string;
  quantity: number;
  targetPrice: number;
  destinationCountry: string;
  description?: string;
  customization?: string;
  urgency?: string;
  attachments?: string[];
}): Promise<ActionResult> {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { success: false, error: await te("You must be logged in to submit a quote request.") };
  if (!(await rateLimit(`quote:${user.id}`, 20, 3600))) return { success: false, error: await te("Too many requests. Please wait a moment and try again.") };

  const { data: customer } = await supabase
    .from("customers")
    .select("id")
    .eq("user_id", user.id)
    .single();

  const { data, error } = await supabase
    .from("quote_requests")
    .insert({
      customer_id: customer?.id || null,
      user_id: user.id,
      product_id: input.productId,
      product_name: input.productName,
      quantity: input.quantity,
      target_price: input.targetPrice,
      destination_country: input.destinationCountry,
      description: input.description || null,
      customization: input.customization || null,
      urgency: input.urgency || "standard",
      attachments: input.attachments || [],
      status: "submitted",
    })
    .select()
    .single();

  if (error) return { success: false, error: error.message };

  revalidatePath("/dashboard/quotes");
  revalidatePath("/admin/quotes");
  return { success: true, data };
}

export async function updateQuoteStatus(quoteId: string, status: string): Promise<ActionResult> {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { success: false, error: await te("Unauthorized") };

  const { data, error } = await supabase
    .from("quote_requests")
    .update({ status })
    .eq("id", quoteId)
    .select()
    .single();

  if (error) return { success: false, error: error.message };

  revalidatePath("/admin/quotes");
  revalidatePath("/dashboard/quotes");
  return { success: true, data };
}

export async function respondToQuote(
  quoteId: string,
  quotedPrice: number,
  deliveryDays: number,
  staffResponse: string
): Promise<ActionResult> {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { success: false, error: await te("Unauthorized") };

  const { data, error } = await supabase
    .from("quote_requests")
    .update({
      status: "quoted",
      quoted_price: quotedPrice,
      quoted_delivery_days: deliveryDays,
      staff_response: staffResponse,
      assigned_agent_id: user.id,
    })
    .eq("id", quoteId)
    .select()
    .single();

  if (error) return { success: false, error: error.message };

  revalidatePath("/admin/quotes");
  revalidatePath("/dashboard/quotes");
  return { success: true, data };
}

// --- Message / Conversation Actions ---

export async function createConversation(input: {
  customerId: string;
  subject: string;
  priority?: string;
  tags?: string[];
}): Promise<ActionResult> {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { success: false, error: await te("You must be logged in to start a conversation.") };

  const { data, error } = await supabase
    .from("conversations")
    .insert({
      customer_id: input.customerId,
      user_id: user.id,
      subject: input.subject,
      priority: input.priority || "normal",
      tags: input.tags || [],
      status: "open",
    })
    .select()
    .single();

  if (error) return { success: false, error: error.message };

  revalidatePath("/dashboard/messages");
  revalidatePath("/admin/messages");
  return { success: true, data };
}

export async function sendMessage(input: {
  conversationId: string;
  content: string;
  attachments?: string[];
  isInternalNote?: boolean;
}): Promise<ActionResult> {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { success: false, error: await te("You must be logged in to send a message.") };
  if (!(await rateLimit(`msg:${user.id}`, 30, 60))) return { success: false, error: await te("Too many requests. Please wait a moment and try again.") };

  const { data: profile } = await supabase
    .from("profiles")
    .select("role")
    .eq("id", user.id)
    .single();

  const staffRoles = ["sales_rep", "support_agent", "warehouse_staff", "logistics_staff", "operations_manager", "admin", "super_admin"];
  const senderType = profile && staffRoles.includes(profile.role) ? "agent" : "customer";

  const { data, error } = await supabase
    .from("messages")
    .insert({
      conversation_id: input.conversationId,
      sender_type: senderType,
      sender_id: user.id,
      content: input.content,
      attachments: input.attachments || [],
      is_internal_note: input.isInternalNote || false,
    })
    .select()
    .single();

  if (error) return { success: false, error: error.message };

  await supabase
    .from("conversations")
    .update({ last_message_at: new Date().toISOString() })
    .eq("id", input.conversationId);

  // Email whoever is away from the site, after the reply has been sent back.
  if (!input.isInternalNote) {
    after(() =>
      sendChatMessageEmail({
        conversationId: input.conversationId,
        senderId: user.id,
        senderType,
        content: input.content,
        hasAttachments: (input.attachments?.length ?? 0) > 0,
      })
    );
  }

  // No revalidatePath: both inboxes are client pages kept live by realtime;
  // re-rendering them only re-ran the layout's auth/profile queries.
  return { success: true, data };
}

export async function markMessagesRead(conversationId: string): Promise<ActionResult> {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { success: false, error: await te("Unauthorized") };

  const { error } = await supabase
    .from("messages")
    .update({ read_at: new Date().toISOString() })
    .eq("conversation_id", conversationId)
    .is("read_at", null)
    .neq("sender_id", user.id);

  if (error) return { success: false, error: error.message };

  // No revalidatePath: both inboxes are client pages kept live by realtime;
  // re-rendering them only re-ran the layout's auth/profile queries.
  return { success: true };
}

export async function assignConversation(conversationId: string, agentId: string | null): Promise<ActionResult> {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { success: false, error: await te("Unauthorized") };

  const { data: profile } = await supabase
    .from("profiles")
    .select("role")
    .eq("id", user.id)
    .single();

  if (!profile || !["admin", "super_admin", "sales_rep", "support_agent", "operations_manager"].includes(profile.role)) {
    return { success: false, error: await te("Only staff can assign conversations.") };
  }

  const { data, error } = await supabase
    .from("conversations")
    .update({ assigned_agent_id: agentId })
    .eq("id", conversationId)
    .select()
    .single();

  if (error) return { success: false, error: error.message };

  revalidatePath("/admin/messages");
  revalidatePath("/dashboard/messages");
  return { success: true, data };
}

export async function updateConversationStatus(conversationId: string, status: string): Promise<ActionResult> {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { success: false, error: await te("Unauthorized") };

  const { data: profile } = await supabase
    .from("profiles")
    .select("role")
    .eq("id", user.id)
    .single();

  if (!profile || !["admin", "super_admin", "sales_rep", "support_agent", "operations_manager"].includes(profile.role)) {
    return { success: false, error: await te("Only staff can update conversation status.") };
  }

  const { data, error } = await supabase
    .from("conversations")
    .update({ status })
    .eq("id", conversationId)
    .select()
    .single();

  if (error) return { success: false, error: error.message };

  revalidatePath("/admin/messages");
  revalidatePath("/dashboard/messages");
  return { success: true, data };
}

export async function updateConversationPriority(conversationId: string, priority: string): Promise<ActionResult> {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { success: false, error: await te("Unauthorized") };

  const { data: profile } = await supabase
    .from("profiles")
    .select("role")
    .eq("id", user.id)
    .single();

  if (!profile || !["admin", "super_admin", "sales_rep", "support_agent", "operations_manager"].includes(profile.role)) {
    return { success: false, error: await te("Only staff can update conversation priority.") };
  }

  const { data, error } = await supabase
    .from("conversations")
    .update({ priority })
    .eq("id", conversationId)
    .select()
    .single();

  if (error) return { success: false, error: error.message };

  revalidatePath("/admin/messages");
  revalidatePath("/dashboard/messages");
  return { success: true, data };
}

// --- Product Actions (admin only) ---

export async function createProduct(input: {
  name: string;
  slug: string;
  description: string;
  category: string;
  categorySlug: string;
  categoryId?: string;
  subCategory?: string | null;
  subCategorySlug?: string | null;
  subCategoryId?: string | null;
  originCountry: string;
  images: string[];
  moq: number;
  priceTiers: Array<{ minQuantity: number; maxQuantity: number | null; price: number; currency: string }>;
  stockStatus: string;
  stockQuantity: number;
  badges: string[];
  specs: Array<{ label: string; value: string }>;
  videoUrl?: string | null;
  featured: boolean;
  shippingEstimate?: string;
  importTaxRate?: number;
  deliveryDaysMin?: number;
  deliveryDaysMax?: number;
  translations?: unknown;
}): Promise<ActionResult> {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { success: false, error: await te("Unauthorized") };

  const { data: profile } = await supabase
    .from("profiles")
    .select("role")
    .eq("id", user.id)
    .single();

  if (!profile || !["admin", "super_admin"].includes(profile.role)) {
    return { success: false, error: await te("Only admins can create products.") };
  }

  const slug = await uniqueProductSlug(supabase, input.slug || input.name);
  const { data, error } = await supabase
    .from("products")
    .insert({
      name: input.name,
      slug,
      description: input.description,
      category: input.category,
      category_slug: input.categorySlug,
      category_id: input.categoryId || null,
      sub_category: input.subCategory || null,
      sub_category_slug: input.subCategorySlug || null,
      sub_category_id: input.subCategoryId || null,
      origin_country: input.originCountry,
      images: input.images,
      moq: input.moq,
      price_tiers: input.priceTiers,
      stock_status: input.stockStatus,
      stock_quantity: input.stockQuantity,
      video_url: input.videoUrl || null,
      translations: cleanTranslations(input.translations),
      badges: input.badges,
      specs: input.specs,
      featured: input.featured,
      shipping_estimate: input.shippingEstimate || null,
      import_tax_rate: input.importTaxRate || 0,
      delivery_days_min: input.deliveryDaysMin || null,
      delivery_days_max: input.deliveryDaysMax || null,
      is_active: true,
    })
    .select()
    .single();

  if (error) return { success: false, error: error.message };

  revalidatePath("/admin/products");
  revalidatePath("/products");
  revalidateTag(CATALOG_TAG, { expire: 0 });
  return { success: true, data };
}

/**
 * Admin: creates products from a CSV import as drafts (hidden, no media).
 * Categories are checked again here; rows that fail are reported by line.
 */
export async function importProducts(
  rows: ImportRow[]
): Promise<ActionResult & { created?: number; failed?: { line: number; error: string }[] }> {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { success: false, error: await te("Unauthorized") };
  const { data: profile } = await supabase.from("profiles").select("role").eq("id", user.id).single();
  if (!profile || !["admin", "super_admin"].includes(profile.role)) {
    return { success: false, error: await te("Only admins can create products.") };
  }
  if (!Array.isArray(rows) || rows.length === 0 || rows.length > IMPORT_MAX_ROWS) {
    return { success: false, error: await te("The file must contain between 1 and 500 products.") };
  }

  const [{ data: cats }, { data: subs }] = await Promise.all([
    supabase.from("categories").select("id, name, slug"),
    supabase.from("sub_categories").select("id, name, slug, category_id"),
  ]);
  const catById = new Map((cats ?? []).map((c) => [c.id, c]));
  const subById = new Map((subs ?? []).map((s) => [s.id, s]));

  // Slugs: read the taken ones once (1000 per page, the API's limit),
  // instead of one query per row.
  const taken = new Set<string>();
  for (let from = 0; from < 100_000; from += 1000) {
    const { data: page, error: slugError } = await supabase.from("products").select("slug").order("slug").range(from, from + 999);
    if (slugError) return { success: false, error: slugError.message };
    for (const p of page ?? []) taken.add(p.slug as string);
    if (!page || page.length < 1000) break;
  }
  const nextSlug = (wanted: string) => {
    const base = slugify(wanted) || "product";
    let slug = base;
    for (let n = 2; taken.has(slug); n++) slug = `${base}-${n}`;
    taken.add(slug);
    return slug;
  };

  const failed: { line: number; error: string }[] = [];
  const ready: { line: number; record: Record<string, unknown> }[] = [];
  for (const row of rows) {
    const cat = catById.get(row.categoryId);
    const sub = row.subCategoryId ? subById.get(row.subCategoryId) : null;
    const name = String(row.name ?? "").trim().slice(0, 200);
    const tiers = Array.isArray(row.priceTiers) ? row.priceTiers.slice(0, 10) : [];
    if (!name || !cat || (row.subCategoryId && (!sub || sub.category_id !== cat.id)) || tiers.length === 0) {
      failed.push({ line: row.line, error: await te("Invalid category or price on this row.") });
      continue;
    }
    ready.push({ line: row.line, record: {
      name,
      slug: nextSlug(name),
      description: String(row.description ?? "").slice(0, 5000),
      category: cat.name,
      category_slug: cat.slug,
      category_id: cat.id,
      sub_category: sub?.name ?? null,
      sub_category_slug: sub?.slug ?? null,
      sub_category_id: sub?.id ?? null,
      origin_country: String(row.originCountry || "China").slice(0, 100),
      images: [],
      moq: Math.max(1, Math.floor(Number(row.moq) || 1)),
      price_tiers: tiers.map((t) => ({
        minQuantity: Math.max(1, Math.floor(Number(t.minQuantity) || 1)),
        maxQuantity: t.maxQuantity == null ? null : Math.floor(Number(t.maxQuantity)),
        price: Math.max(0, Number(t.price) || 0),
        currency: "USD",
      })),
      stock_status: ["In Stock", "Low Stock", "Out of Stock", "Pre-Order"].includes(row.stockStatus) ? row.stockStatus : "In Stock",
      stock_quantity: Math.max(0, Math.floor(Number(row.stockQuantity) || 0)),
      badges: [],
      specs: [],
      featured: row.featured === true,
      delivery_days_min: row.deliveryDaysMin || null,
      delivery_days_max: row.deliveryDaysMax || null,
      is_active: false, // published when the first photo is added
    } });
  }

  // Saved 100 rows per request (one write instead of 100). If a batch is
  // refused, its rows are retried one by one so each error keeps its line.
  let created = 0;
  for (let i = 0; i < ready.length; i += 100) {
    const chunk = ready.slice(i, i + 100);
    const { error } = await supabase.from("products").insert(chunk.map((c) => c.record));
    if (!error) {
      created += chunk.length;
      continue;
    }
    for (const c of chunk) {
      const { error: rowError } = await supabase.from("products").insert(c.record);
      if (rowError) failed.push({ line: c.line, error: rowError.message });
      else created++;
    }
  }

  revalidatePath("/admin/products");
  return { success: true, created, failed };
}

export async function updateProduct(productId: string, input: Record<string, unknown>): Promise<ActionResult> {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { success: false, error: await te("Unauthorized") };

  const { data: profile } = await supabase
    .from("profiles")
    .select("role")
    .eq("id", user.id)
    .single();

  if (!profile || !["admin", "super_admin"].includes(profile.role)) {
    return { success: false, error: await te("Only admins can update products.") };
  }

  // Map camelCase input keys to snake_case DB columns
  const updateData: Record<string, unknown> = {};
  if (input.name !== undefined) updateData.name = input.name;
  if (input.slug !== undefined) updateData.slug = await uniqueProductSlug(supabase, String(input.slug || input.name || ""), productId);
  if (input.description !== undefined) updateData.description = input.description;
  if (input.translations !== undefined) updateData.translations = cleanTranslations(input.translations);
  if (input.category !== undefined) updateData.category = input.category;
  if (input.categorySlug !== undefined) updateData.category_slug = input.categorySlug;
  if (input.categoryId !== undefined) updateData.category_id = input.categoryId;
  if (input.subCategory !== undefined) updateData.sub_category = input.subCategory;
  if (input.subCategorySlug !== undefined) updateData.sub_category_slug = input.subCategorySlug;
  if (input.subCategoryId !== undefined) updateData.sub_category_id = input.subCategoryId;
  if (input.originCountry !== undefined) updateData.origin_country = input.originCountry;
  if (input.images !== undefined) updateData.images = input.images;
  // An imported draft goes live as soon as it has a photo.
  if (Array.isArray(input.images) && input.images.length > 0 && input.publish === true) updateData.is_active = true;
  if (input.videoUrl !== undefined) updateData.video_url = input.videoUrl;
  if (input.moq !== undefined) updateData.moq = input.moq;
  if (input.priceTiers !== undefined) updateData.price_tiers = input.priceTiers;
  if (input.stockStatus !== undefined) updateData.stock_status = input.stockStatus;
  if (input.stockQuantity !== undefined) updateData.stock_quantity = input.stockQuantity;
  if (input.badges !== undefined) updateData.badges = input.badges;
  if (input.specs !== undefined) updateData.specs = input.specs;
  if (input.featured !== undefined) updateData.featured = input.featured;
  if (input.shippingEstimate !== undefined) updateData.shipping_estimate = input.shippingEstimate;
  if (input.importTaxRate !== undefined) updateData.import_tax_rate = input.importTaxRate;
  if (input.deliveryDaysMin !== undefined) updateData.delivery_days_min = input.deliveryDaysMin;
  if (input.deliveryDaysMax !== undefined) updateData.delivery_days_max = input.deliveryDaysMax;

  const { data, error } = await supabase
    .from("products")
    .update(updateData)
    .eq("id", productId)
    .select()
    .single();

  if (error) return { success: false, error: error.message };

  revalidatePath("/admin/products");
  revalidatePath("/products");
  revalidateTag(CATALOG_TAG, { expire: 0 });
  return { success: true, data };
}

export async function deleteProduct(productId: string): Promise<ActionResult> {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { success: false, error: await te("Unauthorized") };

  const { data: profile } = await supabase
    .from("profiles")
    .select("role")
    .eq("id", user.id)
    .single();

  if (!profile || !["admin", "super_admin"].includes(profile.role)) {
    return { success: false, error: await te("Only admins can delete products.") };
  }

  // A CSV draft (never published, no photos) is removed for good; published
  // products are only hidden so past orders keep their link.
  await supabase.from("products").delete().eq("id", productId).eq("is_active", false).eq("images", "[]");

  const { error } = await supabase
    .from("products")
    .update({ is_active: false })
    .eq("id", productId);

  if (error) return { success: false, error: error.message };

  revalidatePath("/admin/products");
  revalidatePath("/products");
  revalidateTag(CATALOG_TAG, { expire: 0 });
  return { success: true };
}

// --- Sub-Category Actions (admin only) ---

export async function createSubCategory(input: {
  name: string;
  slug: string;
  description?: string;
  icon?: string;
  image?: string;
  categoryId: string;
  categorySlug: string;
}): Promise<ActionResult> {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { success: false, error: await te("Unauthorized") };

  const { data: profile } = await supabase
    .from("profiles")
    .select("role")
    .eq("id", user.id)
    .single();

  if (!profile || !["admin", "super_admin"].includes(profile.role)) {
    return { success: false, error: await te("Only admins can create sub-categories.") };
  }

  const { data, error } = await supabase
    .from("sub_categories")
    .insert({
      name: input.name,
      slug: input.slug,
      description: input.description || null,
      icon: input.icon || null,
      image: input.image || null,
      category_id: input.categoryId,
      category_slug: input.categorySlug,
      is_active: true,
    })
    .select()
    .single();

  if (error) return { success: false, error: error.message };

  revalidatePath("/admin/products");
  revalidatePath("/products");
  revalidateTag(CATALOG_TAG, { expire: 0 });
  revalidatePath(`/categories/${input.categorySlug}`);
  return { success: true, data };
}

export async function updateSubCategory(subCategoryId: string, input: Record<string, unknown>): Promise<ActionResult> {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { success: false, error: await te("Unauthorized") };

  const { data: profile } = await supabase
    .from("profiles")
    .select("role")
    .eq("id", user.id)
    .single();

  if (!profile || !["admin", "super_admin"].includes(profile.role)) {
    return { success: false, error: await te("Only admins can update sub-categories.") };
  }

  const { data, error } = await supabase
    .from("sub_categories")
    .update(input)
    .eq("id", subCategoryId)
    .select()
    .single();

  if (error) return { success: false, error: error.message };

  revalidatePath("/admin/products");
  revalidatePath("/products");
  revalidateTag(CATALOG_TAG, { expire: 0 });
  return { success: true, data };
}

export async function deleteSubCategory(subCategoryId: string): Promise<ActionResult> {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { success: false, error: await te("Unauthorized") };

  const { data: profile } = await supabase
    .from("profiles")
    .select("role")
    .eq("id", user.id)
    .single();

  if (!profile || !["admin", "super_admin"].includes(profile.role)) {
    return { success: false, error: await te("Only admins can delete sub-categories.") };
  }

  const { error } = await supabase
    .from("sub_categories")
    .update({ is_active: false })
    .eq("id", subCategoryId);

  if (error) return { success: false, error: error.message };

  revalidatePath("/admin/products");
  revalidatePath("/products");
  revalidateTag(CATALOG_TAG, { expire: 0 });
  return { success: true };
}

// --- Order Actions (staff only) ---

export async function createOrder(input: {
  customerId: string;
  items: Array<{
    productId: string | null;
    productName: string;
    quantity: number;
    unitPrice: number;
    totalPrice: number;
    imageUrl?: string;
  }>;
  shippingAddress?: Record<string, string>;
  notes?: string;
  currency?: string;
}): Promise<ActionResult> {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { success: false, error: await te("Unauthorized") };

  const { data: profile } = await supabase
    .from("profiles")
    .select("role")
    .eq("id", user.id)
    .single();

  if (!profile) return { success: false, error: await te("Profile not found.") };

  const staffRoles = ["sales_rep", "support_agent", "warehouse_staff", "logistics_staff", "operations_manager", "admin", "super_admin"];
  if (!staffRoles.includes(profile.role)) {
    return { success: false, error: await te("Only staff can create orders.") };
  }

  const orderNumber = `AW-${new Date().getFullYear()}-${String(Math.floor(Math.random() * 100000)).padStart(5, "0")}`;
  const totalAmount = input.items.reduce((sum, item) => sum + item.totalPrice, 0);

  const { data: order, error: orderError } = await supabase
    .from("orders")
    .insert({
      order_number: orderNumber,
      customer_id: input.customerId,
      status: "pending",
      total_amount: totalAmount,
      currency: input.currency || "USD",
      payment_status: "pending",
      shipping_address: input.shippingAddress || null,
      notes: input.notes || null,
    })
    .select()
    .single();

  if (orderError || !order) {
    return { success: false, error: orderError?.message || "Failed to create order." };
  }

  const orderItems = input.items.map((item) => ({
    order_id: order.id,
    product_id: item.productId,
    product_name: item.productName,
    quantity: item.quantity,
    unit_price: item.unitPrice,
    total_price: item.totalPrice,
    image_url: item.imageUrl || null,
  }));

  const { error: itemsError } = await supabase
    .from("order_items")
    .insert(orderItems);

  if (itemsError) return { success: false, error: itemsError.message };

  revalidatePath("/admin/orders");
  revalidatePath("/dashboard/orders");
  return { success: true, data: order };
}

export async function updateOrderStatus(orderId: string, status: string): Promise<ActionResult> {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { success: false, error: await te("Unauthorized") };

  const { data: profile } = await supabase
    .from("profiles")
    .select("role")
    .eq("id", user.id)
    .single();

  if (!profile) return { success: false, error: await te("Profile not found.") };

  const staffRoles = ["sales_rep", "support_agent", "warehouse_staff", "logistics_staff", "operations_manager", "admin", "super_admin"];
  if (!staffRoles.includes(profile.role)) {
    return { success: false, error: await te("Only staff can update order status.") };
  }

  const { data, error } = await supabase
    .from("orders")
    .update({ status })
    .eq("id", orderId)
    .select()
    .single();

  if (error) return { success: false, error: error.message };

  revalidatePath("/admin/orders");
  revalidatePath("/dashboard/orders");
  return { success: true, data };
}

// --- Shipment Actions (staff only) ---

export async function createShipment(input: {
  orderId: string;
  customerId: string;
  carrier: string;
  trackingNumber?: string;
  destinationCountry: string;
  estimatedDelivery?: string;
}): Promise<ActionResult> {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { success: false, error: await te("Unauthorized") };

  const { data: profile } = await supabase
    .from("profiles")
    .select("role")
    .eq("id", user.id)
    .single();

  if (!profile) return { success: false, error: await te("Profile not found.") };

  const staffRoles = ["warehouse_staff", "logistics_staff", "operations_manager", "admin", "super_admin"];
  if (!staffRoles.includes(profile.role)) {
    return { success: false, error: await te("Only logistics staff can create shipments.") };
  }

  const shipmentNumber = `SHP-${new Date().getFullYear()}-${String(Math.floor(Math.random() * 100000)).padStart(5, "0")}`;

  const { data, error } = await supabase
    .from("shipments")
    .insert({
      shipment_number: shipmentNumber,
      order_id: input.orderId,
      customer_id: input.customerId,
      carrier: input.carrier,
      tracking_number: input.trackingNumber || null,
      status: "preparing",
      destination_country: input.destinationCountry,
      estimated_delivery: input.estimatedDelivery || null,
      milestones: [
        { status: "Sourced", timestamp: new Date().toISOString(), location: "Shenzhen, China", completed: true },
      ],
    })
    .select()
    .single();

  if (error) return { success: false, error: error.message };

  revalidatePath("/admin/shipments");
  revalidatePath("/dashboard/shipments");
  return { success: true, data };
}

export async function updateShipmentStatus(
  shipmentId: string,
  status: string,
  milestone?: { status: string; location: string; note?: string }
): Promise<ActionResult> {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { success: false, error: await te("Unauthorized") };

  const { data: profile } = await supabase
    .from("profiles")
    .select("role")
    .eq("id", user.id)
    .single();

  if (!profile) return { success: false, error: await te("Profile not found.") };

  const staffRoles = ["warehouse_staff", "logistics_staff", "operations_manager", "admin", "super_admin"];
  if (!staffRoles.includes(profile.role)) {
    return { success: false, error: await te("Only logistics staff can update shipments.") };
  }

  if (milestone) {
    const { data: shipment } = await supabase
      .from("shipments")
      .select("milestones")
      .eq("id", shipmentId)
      .single();

    const existingMilestones = shipment?.milestones || [];
    const newMilestone = {
      ...milestone,
      timestamp: new Date().toISOString(),
      completed: true,
    };

    const { data, error } = await supabase
      .from("shipments")
      .update({
        status,
        milestones: [...existingMilestones, newMilestone],
      })
      .eq("id", shipmentId)
      .select()
      .single();

    if (error) return { success: false, error: error.message };

    revalidatePath("/admin/shipments");
    revalidatePath("/dashboard/shipments");
    return { success: true, data };
  }

  const { data, error } = await supabase
    .from("shipments")
    .update({ status })
    .eq("id", shipmentId)
    .select()
    .single();

  if (error) return { success: false, error: error.message };

  revalidatePath("/admin/shipments");
  revalidatePath("/dashboard/shipments");
  return { success: true, data };
}

// --- Customer Actions ---

export async function updateCustomerProfile(
  customerId: string,
  input: {
    companyName?: string;
    contactName?: string;
    email?: string;
    phone?: string;
    country?: string;
    city?: string;
    address?: string;
  }
): Promise<ActionResult> {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { success: false, error: await te("Unauthorized") };

  const updateData: Record<string, unknown> = {};
  if (input.companyName !== undefined) updateData.company_name = input.companyName;
  if (input.contactName !== undefined) updateData.contact_name = input.contactName;
  if (input.email !== undefined) updateData.email = input.email;
  if (input.phone !== undefined) updateData.phone = input.phone;
  if (input.country !== undefined) updateData.country = input.country;
  if (input.city !== undefined) updateData.city = input.city;
  if (input.address !== undefined) updateData.address = input.address;

  const { data, error } = await supabase
    .from("customers")
    .update(updateData)
    .eq("id", customerId)
    .select()
    .single();

  if (error) return { success: false, error: error.message };

  revalidatePath("/dashboard/profile");
  revalidatePath("/admin/customers");
  return { success: true, data };
}

export async function updateCustomerVerification(customerId: string, status: string): Promise<ActionResult> {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { success: false, error: await te("Unauthorized") };

  const { data: profile } = await supabase
    .from("profiles")
    .select("role")
    .eq("id", user.id)
    .single();

  if (!profile || !["admin", "super_admin", "operations_manager"].includes(profile.role)) {
    return { success: false, error: await te("Only admins can update verification status.") };
  }

  const { data, error } = await supabase
    .from("customers")
    .update({ verification_status: status })
    .eq("id", customerId)
    .select()
    .single();

  if (error) return { success: false, error: error.message };

  revalidatePath("/admin/customers");
  return { success: true, data };
}

// --- Staff Actions (admin only) ---

export async function createStaffMember(input: {
  userId: string;
  employeeId?: string;
  department: string;
  position?: string;
  hireDate?: string;
  role?: string;
}): Promise<ActionResult> {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { success: false, error: await te("Unauthorized") };

  const { data: profile } = await supabase
    .from("profiles")
    .select("role")
    .eq("id", user.id)
    .single();

  if (!profile || profile.role !== "super_admin") {
    return { success: false, error: await te("Only super admins can add staff members.") };
  }

  const { data, error } = await supabase
    .from("staff")
    .insert({
      user_id: input.userId,
      employee_id: input.employeeId || null,
      department: input.department,
      position: input.position || null,
      hire_date: input.hireDate || new Date().toISOString().split("T")[0],
      is_active: true,
    })
    .select()
    .single();

  if (error) return { success: false, error: error.message };

  // If a role was provided, update the user's profile role
  if (input.role) {
    const validRoles = ["customer", "sales_rep", "support_agent", "warehouse_staff", "logistics_staff", "operations_manager", "admin", "super_admin"];
    if (!validRoles.includes(input.role)) {
      return { success: false, error: await te("Invalid role specified.") };
    }

    const { error: roleError } = await supabase
      .from("profiles")
      .update({ role: input.role })
      .eq("id", input.userId);

    if (roleError) {
      return { success: false, error: roleError.message };
    }
  }

  revalidatePath("/admin/staff");
  return { success: true, data };
}

export async function updateUserRole(userId: string, role: string): Promise<ActionResult> {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { success: false, error: await te("Unauthorized") };

  const { data: profile } = await supabase
    .from("profiles")
    .select("role")
    .eq("id", user.id)
    .single();

  if (!profile || !["admin", "super_admin"].includes(profile.role)) {
    return { success: false, error: await te("Only admins can change user roles.") };
  }

  // Prevent admin from changing their own role (self-lockout guard)
  if (user.id === userId) {
    return { success: false, error: await te("You cannot change your own role.") };
  }

  const validRoles = ["customer", "sales_rep", "support_agent", "warehouse_staff", "logistics_staff", "operations_manager", "admin", "super_admin"];
  if (!validRoles.includes(role)) {
    return { success: false, error: await te("Invalid role specified.") };
  }

  // Only a super admin grants or removes the super admin role (the database
  // enforces this too).
  if (profile.role !== "super_admin") {
    const { data: target } = await supabase.from("profiles").select("role").eq("id", userId).maybeSingle();
    if (role === "super_admin" || target?.role === "super_admin") {
      return { success: false, error: await te("Only a super admin can change super admin accounts.") };
    }
  }

  const { data, error } = await supabase
    .from("profiles")
    .update({ role })
    .eq("id", userId)
    .select()
    .single();

  if (error) return { success: false, error: error.message };

  revalidatePath("/admin/staff");
  revalidatePath("/admin/customers");
  return { success: true, data };
}

export async function updateStaffMember(
  staffId: string,
  input: { department?: string; position?: string; employeeId?: string; isActive?: boolean }
): Promise<ActionResult> {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { success: false, error: await te("Unauthorized") };

  const { data: profile } = await supabase
    .from("profiles")
    .select("role")
    .eq("id", user.id)
    .single();

  if (!profile || !["admin", "super_admin"].includes(profile.role)) {
    return { success: false, error: await te("Only admins can update staff members.") };
  }

  const updateData: Record<string, unknown> = {};
  if (input.department !== undefined) updateData.department = input.department;
  if (input.position !== undefined) updateData.position = input.position;
  if (input.employeeId !== undefined) updateData.employee_id = input.employeeId;
  if (input.isActive !== undefined) updateData.is_active = input.isActive;

  const { data, error } = await supabase
    .from("staff")
    .update(updateData)
    .eq("id", staffId)
    .select()
    .single();

  if (error) return { success: false, error: error.message };

  revalidatePath("/admin/staff");
  return { success: true, data };
}

export async function suspendUser(userId: string): Promise<ActionResult> {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { success: false, error: await te("Unauthorized") };

  const { data: profile } = await supabase
    .from("profiles")
    .select("role")
    .eq("id", user.id)
    .single();

  if (!profile || !["admin", "super_admin"].includes(profile.role)) {
    return { success: false, error: await te("Only admins can suspend users.") };
  }

  if (user.id === userId) {
    return { success: false, error: await te("You cannot suspend your own account.") };
  }

  const { data, error } = await supabase
    .from("profiles")
    .update({ is_active: false })
    .eq("id", userId)
    .select()
    .single();

  if (error) return { success: false, error: error.message };

  revalidatePath("/admin/staff");
  revalidatePath("/admin/customers");
  return { success: true, data };
}

export async function unsuspendUser(userId: string): Promise<ActionResult> {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { success: false, error: await te("Unauthorized") };

  const { data: profile } = await supabase
    .from("profiles")
    .select("role")
    .eq("id", user.id)
    .single();

  if (!profile || !["admin", "super_admin"].includes(profile.role)) {
    return { success: false, error: await te("Only admins can unsuspend users.") };
  }

  const { data, error } = await supabase
    .from("profiles")
    .update({ is_active: true })
    .eq("id", userId)
    .select()
    .single();

  if (error) return { success: false, error: error.message };

  revalidatePath("/admin/staff");
  revalidatePath("/admin/customers");
  return { success: true, data };
}

export async function deleteUser(userId: string): Promise<ActionResult> {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { success: false, error: await te("Unauthorized") };

  const { data: profile } = await supabase
    .from("profiles")
    .select("role")
    .eq("id", user.id)
    .single();

  if (!profile || !["admin", "super_admin"].includes(profile.role)) {
    return { success: false, error: await te("Only admins can delete users.") };
  }

  if (user.id === userId) {
    return { success: false, error: await te("You cannot delete your own account.") };
  }

  // Delete staff row if exists (staff references auth.users via ON DELETE CASCADE,
  // but we're deleting from profiles, not auth.users, so we clean up manually)
  await supabase
    .from("staff")
    .delete()
    .eq("user_id", userId);

  // Delete the profile (auth.users entry remains but user can't use the app without a profile)
  const { error } = await supabase
    .from("profiles")
    .delete()
    .eq("id", userId);

  if (error) return { success: false, error: error.message };

  revalidatePath("/admin/staff");
  revalidatePath("/admin/customers");
  return { success: true };
}

// --- Profile Actions ---

export async function updateProfile(input: {
  firstName?: string;
  lastName?: string;
  company?: string;
  phone?: string;
  country?: string;
  avatarUrl?: string;
}): Promise<ActionResult> {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { success: false, error: await te("Unauthorized") };

  const updateData: Record<string, unknown> = {};
  if (input.firstName !== undefined) updateData.first_name = input.firstName;
  if (input.lastName !== undefined) updateData.last_name = input.lastName;
  if (input.company !== undefined) updateData.company = input.company;
  if (input.phone !== undefined) updateData.phone = input.phone;
  if (input.country !== undefined) updateData.country = input.country;
  if (input.avatarUrl !== undefined) updateData.avatar_url = input.avatarUrl;

  const { data, error } = await supabase
    .from("profiles")
    .update(updateData)
    .eq("id", user.id)
    .select()
    .single();

  if (error) return { success: false, error: error.message };

  revalidatePath("/dashboard/profile");
  revalidatePath("/dashboard");
  return { success: true, data };
}

// --- Purchase Request Actions (staff only) ---

export async function createPurchaseRequest(input: {
  quoteRequestId?: string | null;
  productName: string;
  description?: string;
  quantity: number;
  targetUnitPrice?: number;
  factoryName?: string;
  factoryContact?: string;
  factoryQuotedPrice?: number;
  status?: string;
  notes?: string;
  adminNotes?: string;
  expectedDeliveryDate?: string;
}): Promise<ActionResult> {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { success: false, error: await te("Unauthorized") };

  const { data: profile } = await supabase
    .from("profiles")
    .select("role")
    .eq("id", user.id)
    .single();

  if (!profile) return { success: false, error: await te("Profile not found.") };

  const staffRoles = ["sales_rep", "support_agent", "warehouse_staff", "logistics_staff", "operations_manager", "admin", "super_admin"];
  if (!staffRoles.includes(profile.role)) {
    return { success: false, error: await te("Only staff can create purchase requests.") };
  }

  const prNumber = `PR-${new Date().getFullYear()}-${String(Math.floor(Math.random() * 100000)).padStart(5, "0")}`;

  const { data, error } = await supabase
    .from("purchase_requests")
    .insert({
      pr_number: prNumber,
      quote_request_id: input.quoteRequestId || null,
      product_name: input.productName,
      description: input.description || null,
      quantity: input.quantity,
      target_unit_price: input.targetUnitPrice || null,
      factory_name: input.factoryName || null,
      factory_contact: input.factoryContact || null,
      factory_quoted_price: input.factoryQuotedPrice || null,
      status: input.status || "draft",
      notes: input.notes || null,
      admin_notes: input.adminNotes || null,
      requested_by: user.id,
      expected_delivery_date: input.expectedDeliveryDate || null,
    })
    .select()
    .single();

  if (error) return { success: false, error: error.message };

  revalidatePath("/admin/purchase-requests");
  return { success: true, data };
}

export async function updatePurchaseRequest(
  prId: string,
  input: Record<string, unknown>
): Promise<ActionResult> {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { success: false, error: await te("Unauthorized") };

  const { data: profile } = await supabase
    .from("profiles")
    .select("role")
    .eq("id", user.id)
    .single();

  if (!profile) return { success: false, error: await te("Profile not found.") };

  const staffRoles = ["sales_rep", "support_agent", "warehouse_staff", "logistics_staff", "operations_manager", "admin", "super_admin"];
  if (!staffRoles.includes(profile.role)) {
    return { success: false, error: await te("Only staff can update purchase requests.") };
  }

  const { data, error } = await supabase
    .from("purchase_requests")
    .update(input)
    .eq("id", prId)
    .select()
    .single();

  if (error) return { success: false, error: error.message };

  revalidatePath("/admin/purchase-requests");
  return { success: true, data };
}

export async function deletePurchaseRequest(prId: string): Promise<ActionResult> {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { success: false, error: await te("Unauthorized") };

  const { data: profile } = await supabase
    .from("profiles")
    .select("role")
    .eq("id", user.id)
    .single();

  if (!profile) return { success: false, error: await te("Profile not found.") };

  const staffRoles = ["sales_rep", "support_agent", "warehouse_staff", "logistics_staff", "operations_manager", "admin", "super_admin"];
  if (!staffRoles.includes(profile.role)) {
    return { success: false, error: await te("Only staff can delete purchase requests.") };
  }

  const { error } = await supabase
    .from("purchase_requests")
    .delete()
    .eq("id", prId);

  if (error) return { success: false, error: error.message };

  revalidatePath("/admin/purchase-requests");
  return { success: true };
}

// --- File Upload Actions ---

export async function uploadProductVideo(file: File): Promise<ActionResult & { data?: { url: string } }> {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { success: false, error: await te("Unauthorized") };

  const { data: profile } = await supabase
    .from("profiles")
    .select("role")
    .eq("id", user.id)
    .single();

  if (!profile || !["admin", "super_admin"].includes(profile.role)) {
    return { success: false, error: await te("Only admins can upload product videos.") };
  }

  // Validate the real file type from its first bytes, not the declared MIME type.
  const video = await detectVideo(file);
  if (!video) {
    return { success: false, error: await te("File must be a video.") };
  }

  // Validate file size (max 100MB)
  if (file.size > 100 * 1024 * 1024) {
    return { success: false, error: await te("Video must be smaller than 100MB.") };
  }

  const fileName = `${Date.now()}-${Math.random().toString(36).slice(2)}.${video.ext}`;
  const filePath = `${user.id}/${fileName}`;

  const { data, error } = await supabase.storage
    .from("product-videos")
    .upload(filePath, file, {
      cacheControl: "3600",
      upsert: false,
      contentType: video.mime,
    });

  if (error) return { success: false, error: error.message };

  const { data: urlData } = supabase.storage
    .from("product-videos")
    .getPublicUrl(data.path);

  return { success: true, data: { url: urlData.publicUrl } };
}

export async function deleteProductVideo(filePath: string): Promise<ActionResult> {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { success: false, error: await te("Unauthorized") };

  const { data: profile } = await supabase
    .from("profiles")
    .select("role")
    .eq("id", user.id)
    .single();

  if (!profile || !["admin", "super_admin"].includes(profile.role)) {
    return { success: false, error: await te("Only admins can delete product videos.") };
  }

  const { error } = await supabase.storage
    .from("product-videos")
    .remove([filePath]);

  if (error) return { success: false, error: error.message };

  return { success: true };
}

export async function uploadProductImages(files: File[]): Promise<ActionResult & { data?: { urls: string[] } }> {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { success: false, error: await te("Unauthorized") };

  const { data: profile } = await supabase
    .from("profiles")
    .select("role")
    .eq("id", user.id)
    .single();

  if (!profile || !["admin", "super_admin"].includes(profile.role)) {
    return { success: false, error: await te("Only admins can upload product images.") };
  }

  const urls: string[] = [];
  const errors: string[] = [];

  for (const file of files) {
    // Validate the real file type from its first bytes (SVG and anything else is refused).
    const image = await detectImage(file);
    if (!image) {
      errors.push(`${file.name} is not an image`);
      continue;
    }

    // Validate file size (max 10MB)
    if (file.size > 10 * 1024 * 1024) {
      errors.push(`${file.name} exceeds 10MB limit`);
      continue;
    }

    // Generate unique file path
    const fileName = `${Date.now()}-${Math.random().toString(36).substring(2, 10)}.${image.ext}`;
    const filePath = `products/${fileName}`;

    const { data, error } = await supabase.storage
      .from("product-images")
      .upload(filePath, file, {
        cacheControl: "3600",
        upsert: false,
        contentType: image.mime,
      });

    if (error) {
      errors.push(`${file.name}: ${error.message}`);
      continue;
    }

    const { data: urlData } = supabase.storage
      .from("product-images")
      .getPublicUrl(data.path);

    urls.push(urlData.publicUrl);
  }

  if (urls.length === 0) {
    return { success: false, error: errors.join("; ") || "No images were uploaded" };
  }

  return { success: true, data: { urls }, error: errors.length > 0 ? errors.join("; ") : undefined };
}

export async function deleteProductImage(filePath: string): Promise<ActionResult> {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { success: false, error: await te("Unauthorized") };

  const { data: profile } = await supabase
    .from("profiles")
    .select("role")
    .eq("id", user.id)
    .single();

  if (!profile || !["admin", "super_admin"].includes(profile.role)) {
    return { success: false, error: await te("Only admins can delete product images.") };
  }

  const { error } = await supabase.storage
    .from("product-images")
    .remove([filePath]);

  if (error) return { success: false, error: error.message };

  return { success: true };
}

export type BulkProductAction =
  | { kind: "feature"; value: boolean }
  | { kind: "stock"; value: "In Stock" | "Low Stock" | "Out of Stock" | "Pre-Order" }
  | { kind: "category"; categoryId: string }
  | { kind: "hide" };

/** Admin: applies one action to many products at once. */
export async function bulkUpdateProducts(productIds: string[], action: BulkProductAction): Promise<ActionResult> {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { success: false, error: await te("Unauthorized") };

  const { data: profile } = await supabase.from("profiles").select("role").eq("id", user.id).single();
  if (!profile || !["admin", "super_admin"].includes(profile.role)) {
    return { success: false, error: await te("Only admins can update products.") };
  }

  const ids = [...new Set(productIds)].filter((id) => /^[0-9a-f-]{36}$/i.test(id)).slice(0, 500);
  if (ids.length === 0) return { success: true };

  let update: Record<string, unknown>;
  switch (action.kind) {
    case "feature":
      update = { featured: Boolean(action.value) };
      break;
    case "stock":
      if (!["In Stock", "Low Stock", "Out of Stock", "Pre-Order"].includes(action.value)) return { success: false, error: "Invalid stock status" };
      update = { stock_status: action.value };
      break;
    case "category": {
      const { data: cat } = await supabase.from("categories").select("id, name, slug").eq("id", action.categoryId).maybeSingle();
      if (!cat) return { success: false, error: "Unknown category" };
      // Sub-categories belong to the old category: cleared.
      update = { category_id: cat.id, category: cat.name, category_slug: cat.slug, sub_category: null, sub_category_slug: null, sub_category_id: null };
      break;
    }
    case "hide":
      update = { is_active: false };
      break;
    default:
      return { success: false, error: "Unknown action" };
  }

  const { error } = await supabase.from("products").update(update).in("id", ids);
  if (error) return { success: false, error: error.message };

  revalidatePath("/admin/products");
  revalidatePath("/products");
  revalidateTag(CATALOG_TAG, { expire: 0 });
  return { success: true };
}
