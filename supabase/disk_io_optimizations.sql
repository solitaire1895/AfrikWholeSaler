-- ============================================================================
-- Disk IO optimizations — 2026-12-19
-- ============================================================================
-- Adds indexes and makes row-level security cheaper. Changes no data and
-- no app behaviour: every policy keeps exactly the same rule, only the way
-- Postgres evaluates it changes.
--
-- HOW TO RUN (Supabase SQL editor):
--   * Sections 1–3 can be run together.
--   * Section 4 (storage policies) may need to be run separately; if it
--     fails with "must be owner", skip it — it's a small extra.
--   * Section 5: CREATE INDEX CONCURRENTLY cannot run inside a transaction,
--     and the SQL editor wraps a multi-statement run in one. Run each
--     CREATE INDEX line ON ITS OWN (select the line, then Run).
--
-- Everything is idempotent (safe to re-run).
-- ============================================================================


-- ----------------------------------------------------------------------------
-- 1. Role helpers: STABLE
-- ----------------------------------------------------------------------------
-- They were VOLATILE (the default), so Postgres re-ran their profiles lookup
-- for every row a policy checked. STABLE + the "(select ...)" wrapping in
-- section 3 makes it run once per query.

ALTER FUNCTION public.is_staff() STABLE;
ALTER FUNCTION public.is_admin() STABLE;
ALTER FUNCTION public.is_super_admin() STABLE;


-- ----------------------------------------------------------------------------
-- 2. can_access_conversation: use the primary key
-- ----------------------------------------------------------------------------
-- "id::TEXT = p_conversation" cast every conversation id to text, so the
-- primary key index could not be used (a full scan per chat attachment
-- checked). Same result: a value that is not a UUID still matches nothing.

CREATE OR REPLACE FUNCTION public.can_access_conversation(p_conversation text)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $$
  SELECT (SELECT is_staff()) OR EXISTS (
    SELECT 1 FROM conversations
    WHERE id = CASE
                 WHEN p_conversation ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
                 THEN p_conversation::uuid
               END
      AND user_id = (SELECT auth.uid())
  );
$$;


-- ----------------------------------------------------------------------------
-- 3. Policies (public schema): evaluate auth.uid() / is_staff() once per query
-- ----------------------------------------------------------------------------
-- Generated from the live pg_policies definitions. Only change:
--   auth.uid()  ->  (select auth.uid())
--   is_staff()  ->  (select is_staff())   (same for is_admin / is_super_admin)
-- See https://supabase.com/docs/guides/database/postgres/row-level-security#call-functions-with-select

ALTER POLICY "Affiliate clicks: own or staff" ON public.affiliate_clicks
  USING (((affiliate_user_id = (select auth.uid())) OR (select is_staff())));

ALTER POLICY "Affiliate commissions: own or staff" ON public.affiliate_commissions
  USING (((affiliate_user_id = (select auth.uid())) OR (select is_staff())));

ALTER POLICY "Affiliate ledger: own or staff" ON public.affiliate_ledger
  USING (((user_id = (select auth.uid())) OR (select is_staff())));

ALTER POLICY "Affiliate withdrawals: own or staff" ON public.affiliate_withdrawals
  USING (((user_id = (select auth.uid())) OR (select is_staff())));

ALTER POLICY "Affiliates: own or staff" ON public.affiliates
  USING (((user_id = (select auth.uid())) OR (select is_staff())));

ALTER POLICY "Cart: owner deletes" ON public.cart_items
  USING ((user_id = (select auth.uid())));

ALTER POLICY "Cart: owner inserts" ON public.cart_items
  WITH CHECK ((user_id = (select auth.uid())));

ALTER POLICY "Cart: owner reads" ON public.cart_items
  USING ((user_id = (select auth.uid())));

ALTER POLICY "Cart: owner updates" ON public.cart_items
  USING ((user_id = (select auth.uid())))
  WITH CHECK ((user_id = (select auth.uid())));

ALTER POLICY "Categories: admin write" ON public.categories
  USING ((select is_admin()))
  WITH CHECK ((select is_admin()));

ALTER POLICY "Conversations: customer inserts own" ON public.conversations
  WITH CHECK (((user_id = (select auth.uid())) OR (select is_staff())));

ALTER POLICY "Conversations: read own or staff reads all" ON public.conversations
  USING (((user_id = (select auth.uid())) OR (select is_staff())));

ALTER POLICY "Conversations: staff updates" ON public.conversations
  USING ((select is_staff()));

ALTER POLICY "Countries: admin write" ON public.countries
  USING ((select is_admin()))
  WITH CHECK ((select is_admin()));

ALTER POLICY "Currencies: admin write" ON public.currencies
  USING ((select is_admin()))
  WITH CHECK ((select is_admin()));

ALTER POLICY "Customers: insert own" ON public.customers
  WITH CHECK (((user_id = (select auth.uid())) OR (select is_staff())));

ALTER POLICY "Customers: read own or staff reads all" ON public.customers
  USING (((user_id = (select auth.uid())) OR (select is_staff())));

ALTER POLICY "Customers: update own or staff updates" ON public.customers
  USING (((user_id = (select auth.uid())) OR (select is_staff())))
  WITH CHECK (((user_id = (select auth.uid())) OR (select is_staff())));

ALTER POLICY "Messages: customer or staff inserts" ON public.messages
  WITH CHECK (((select is_staff()) OR ((conversation_id IN ( SELECT conversations.id
   FROM conversations
  WHERE (conversations.user_id = (select auth.uid())))) AND (sender_type = 'customer'::message_sender_type) AND (sender_id = (select auth.uid())) AND (is_internal_note = false))));

ALTER POLICY "Messages: read own non-internal or staff reads all" ON public.messages
  USING ((((is_internal_note = false) AND (conversation_id IN ( SELECT conversations.id
   FROM conversations
  WHERE (conversations.user_id = (select auth.uid()))))) OR (select is_staff())));

ALTER POLICY "Notifications: owner deletes" ON public.notifications
  USING ((user_id = (select auth.uid())));

ALTER POLICY "Notifications: owner reads" ON public.notifications
  USING ((user_id = (select auth.uid())));

ALTER POLICY "Notifications: owner updates" ON public.notifications
  USING ((user_id = (select auth.uid())))
  WITH CHECK ((user_id = (select auth.uid())));

ALTER POLICY "Order items: read via orders" ON public.order_items
  USING (((order_id IN ( SELECT o.id
   FROM (orders o
     JOIN customers c ON ((o.customer_id = c.id)))
  WHERE (c.user_id = (select auth.uid())))) OR (select is_staff())));

ALTER POLICY "Order items: staff inserts" ON public.order_items
  WITH CHECK ((select is_staff()));

ALTER POLICY "Tracking: customer reads own public events, staff reads all" ON public.order_tracking_events
  USING (((select is_staff()) OR (is_public AND (order_id IN ( SELECT o.id
   FROM (orders o
     JOIN customers c ON ((c.id = o.customer_id)))
  WHERE (c.user_id = (select auth.uid())))))));

ALTER POLICY "Tracking: staff write" ON public.order_tracking_events
  USING ((select is_staff()))
  WITH CHECK ((select is_staff()));

ALTER POLICY "Orders: read own or staff reads all" ON public.orders
  USING (((customer_id IN ( SELECT customers.id
   FROM customers
  WHERE (customers.user_id = (select auth.uid())))) OR (select is_staff())));

ALTER POLICY "Orders: staff inserts" ON public.orders
  WITH CHECK ((select is_staff()));

ALTER POLICY "Orders: staff updates" ON public.orders
  USING ((select is_staff()));

ALTER POLICY "Payments: read own or staff reads all" ON public.payments
  USING (((order_id IN ( SELECT o.id
   FROM (orders o
     JOIN customers c ON ((c.id = o.customer_id)))
  WHERE (c.user_id = (select auth.uid())))) OR (select is_staff())));

ALTER POLICY "Products: admin write" ON public.products
  USING ((select is_admin()))
  WITH CHECK ((select is_admin()));

ALTER POLICY "Products: public read active" ON public.products
  USING (((is_active = true) OR (select is_staff())));

ALTER POLICY "Profiles: admin deletes" ON public.profiles
  USING ((select is_admin()));

ALTER POLICY "Profiles: admin inserts" ON public.profiles
  WITH CHECK ((select is_admin()));

ALTER POLICY "Profiles: admin updates all" ON public.profiles
  USING ((select is_admin()))
  WITH CHECK ((select is_admin()));

ALTER POLICY "Profiles: read own or staff reads all" ON public.profiles
  USING (((id = (select auth.uid())) OR (select is_staff())));

ALTER POLICY "Profiles: update own" ON public.profiles
  USING ((id = (select auth.uid())))
  WITH CHECK ((id = (select auth.uid())));

ALTER POLICY "Purchase requests: staff deletes" ON public.purchase_requests
  USING ((select is_staff()));

ALTER POLICY "Purchase requests: staff inserts" ON public.purchase_requests
  WITH CHECK ((select is_staff()));

ALTER POLICY "Purchase requests: staff reads all" ON public.purchase_requests
  USING ((select is_staff()));

ALTER POLICY "Purchase requests: staff updates" ON public.purchase_requests
  USING ((select is_staff()));

ALTER POLICY "Quote requests: customer inserts own" ON public.quote_requests
  WITH CHECK (((user_id = (select auth.uid())) OR (select is_staff())));

ALTER POLICY "Quote requests: read own or staff reads all" ON public.quote_requests
  USING (((user_id = (select auth.uid())) OR (select is_staff())));

ALTER POLICY "Quote requests: staff updates" ON public.quote_requests
  USING ((select is_staff()));

ALTER POLICY "Search queries: staff read" ON public.search_queries
  USING ((select is_staff()));

ALTER POLICY "Shipments: read own or staff reads all" ON public.shipments
  USING (((customer_id IN ( SELECT customers.id
   FROM customers
  WHERE (customers.user_id = (select auth.uid())))) OR (select is_staff())));

ALTER POLICY "Shipments: staff write" ON public.shipments
  USING ((select is_staff()))
  WITH CHECK ((select is_staff()));

ALTER POLICY "Staff: admin write" ON public.staff
  USING ((select is_admin()))
  WITH CHECK ((select is_admin()));

ALTER POLICY "Staff: read own or admin reads all" ON public.staff
  USING (((user_id = (select auth.uid())) OR (select is_admin())));

ALTER POLICY "Sub-categories: admin write" ON public.sub_categories
  USING ((select is_admin()))
  WITH CHECK ((select is_admin()));

ALTER POLICY "Sub-categories: public read" ON public.sub_categories
  USING (((is_active = true) OR (select is_staff())));


-- ----------------------------------------------------------------------------
-- 4. Policies (storage.objects): same rewrite
-- ----------------------------------------------------------------------------
-- storage.objects belongs to Supabase's storage role; if these fail with
-- "must be owner of table objects", skip this section.

ALTER POLICY "Chat attachments: auth read" ON storage.objects
  USING (((bucket_id = 'chat-attachments'::text) AND ((select auth.uid()) IS NOT NULL)));

ALTER POLICY "Chat attachments: auth upload" ON storage.objects
  WITH CHECK (((bucket_id = 'chat-attachments'::text) AND ((select auth.uid()) IS NOT NULL)));

ALTER POLICY "Chat attachments: owner delete" ON storage.objects
  USING (((bucket_id = 'chat-attachments'::text) AND ((select auth.uid()) IS NOT NULL)));

ALTER POLICY "Product images: admin delete" ON storage.objects
  USING (((bucket_id = 'product-images'::text) AND (select is_admin())));

ALTER POLICY "Product images: admin update" ON storage.objects
  USING (((bucket_id = 'product-images'::text) AND (select is_admin())));

ALTER POLICY "Product images: admin upload" ON storage.objects
  WITH CHECK (((bucket_id = 'product-images'::text) AND (select is_admin())));

ALTER POLICY "Product videos: admin delete" ON storage.objects
  USING (((bucket_id = 'product-videos'::text) AND (select is_admin())));

ALTER POLICY "Product videos: admin update" ON storage.objects
  USING (((bucket_id = 'product-videos'::text) AND (select is_admin())));

ALTER POLICY "Product videos: admin upload" ON storage.objects
  WITH CHECK (((bucket_id = 'product-videos'::text) AND (select is_admin())));


-- ----------------------------------------------------------------------------
-- 5. Indexes — run EACH line on its own (see "HOW TO RUN")
-- ----------------------------------------------------------------------------

-- Product count trigger: counts products per category/sub-category on every
-- product insert/update/delete. Without these it scans the whole products
-- table twice per product written (bulk imports!).
CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_products_category_id ON public.products (category_id);
CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_products_sub_category_id ON public.products (sub_category_id);

-- RLS columns of conversations/messages/storage (user_id = auth.uid()).
CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_conversations_user_id ON public.conversations (user_id, last_message_at DESC);
CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_quote_requests_user_id ON public.quote_requests (user_id);

-- Chat: thread loads (conversation, ordered by time) and unread counts.
CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_messages_conversation_created ON public.messages (conversation_id, created_at);
CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_messages_conversation_unread ON public.messages (conversation_id) WHERE read_at IS NULL;

-- Order lists (customer dashboard, admin) ordered by date.
CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_orders_customer_created ON public.orders (customer_id, created_at DESC);
CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_orders_created_at ON public.orders (created_at DESC);

-- Payment webhook fallback match (status = 'PENDING' AND created_at >= ...).
CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_payments_pending_created ON public.payments (created_at) WHERE status = 'PENDING';

-- Foreign keys looked up by triggers / cascades.
CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_tracking_events_shipment ON public.order_tracking_events (shipment_id);
CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_affiliate_ledger_order ON public.affiliate_ledger (order_id, type);
CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_cart_items_product ON public.cart_items (product_id);


-- ----------------------------------------------------------------------------
-- 6. Refresh planner statistics
-- ----------------------------------------------------------------------------
ANALYZE public.products;
ANALYZE public.categories;
ANALYZE public.sub_categories;
ANALYZE public.conversations;
ANALYZE public.messages;
ANALYZE public.orders;


-- ============================================================================
-- NOT APPLIED — needs your explicit OK (kept here for reference)
-- ============================================================================
-- a) Redundant indexes (each duplicates a UNIQUE constraint or a wider
--    index; every product/storage write maintains them for nothing):
--      DROP INDEX CONCURRENTLY IF EXISTS public.idx_products_slug;          -- = products_slug_key
--      DROP INDEX CONCURRENTLY IF EXISTS public.idx_sub_categories_slug;    -- = sub_categories_slug_key
--      DROP INDEX CONCURRENTLY IF EXISTS public.idx_orders_order_number;    -- = orders_order_number_key
--      DROP INDEX CONCURRENTLY IF EXISTS public.idx_customers_user_id;      -- = customers_user_id_unique
--      DROP INDEX CONCURRENTLY IF EXISTS public.idx_cart_items_user_id;     -- = cart_items_user_id_product_id_key
--      DROP INDEX CONCURRENTLY IF EXISTS public.idx_messages_conversation_id;  -- after idx_messages_conversation_created exists
--      DROP INDEX CONCURRENTLY IF EXISTS public.idx_orders_customer_id;        -- after idx_orders_customer_created exists
-- b) Looks unused: idx_search_queries_trgm, idx_customers_email,
--    idx_shipments_tracking_number, idx_products_is_active, idx_products_stock_status.
-- c) Realtime publication: orders, quote_requests, shipments and
--    conversations are published but nothing in the app subscribes to them.
-- d) Cleanup jobs (delete old rows): rate_limits, notifications,
--    affiliate_clicks, search_queries, abandoned PENDING payments.
