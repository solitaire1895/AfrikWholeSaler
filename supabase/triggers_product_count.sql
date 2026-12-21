-- Fixed: this file now matches the live trigger (only the categories of the
-- changed product are recounted), like supabase/fix_product_count_trigger.sql.

-- ============================================================================
-- AfrikWholesaler — Product Count Triggers
-- Auto-updates categories.product_count and sub_categories.product_count
-- when products are inserted, updated, or deleted.
-- Run this AFTER schema.sql.
-- ============================================================================

-- Recounts only the categories and sub-categories the changed product was in
-- (matches the live database). SECURITY DEFINER so RLS does not hide
-- products from the count.
CREATE OR REPLACE FUNCTION update_category_product_count()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_categories UUID[] := ARRAY[]::UUID[];
  v_sub_categories UUID[] := ARRAY[]::UUID[];
BEGIN
  IF TG_OP IN ('INSERT', 'UPDATE') THEN
    v_categories := v_categories || NEW.category_id;
    v_sub_categories := v_sub_categories || NEW.sub_category_id;
  END IF;
  IF TG_OP IN ('UPDATE', 'DELETE') THEN
    v_categories := v_categories || OLD.category_id;
    v_sub_categories := v_sub_categories || OLD.sub_category_id;
  END IF;

  UPDATE categories c
     SET product_count = (SELECT count(*) FROM products p WHERE p.category_id = c.id AND p.is_active = true)
   WHERE c.id = ANY (v_categories);

  UPDATE sub_categories s
     SET product_count = (SELECT count(*) FROM products p WHERE p.sub_category_id = s.id AND p.is_active = true)
   WHERE s.id = ANY (v_sub_categories);

  RETURN NULL;   -- AFTER trigger: the return value is ignored
END;
$$;

-- Drop existing triggers if they exist
DROP TRIGGER IF EXISTS trg_product_count_insert ON products;
DROP TRIGGER IF EXISTS trg_product_count_update ON products;
DROP TRIGGER IF EXISTS trg_product_count_delete ON products;

-- Create triggers for INSERT, UPDATE, DELETE
CREATE TRIGGER trg_product_count_insert
  AFTER INSERT ON products
  FOR EACH ROW EXECUTE FUNCTION update_category_product_count();

CREATE TRIGGER trg_product_count_update
  AFTER UPDATE OF category_id, sub_category_id, is_active ON products
  FOR EACH ROW EXECUTE FUNCTION update_category_product_count();

CREATE TRIGGER trg_product_count_delete
  AFTER DELETE ON products
  FOR EACH ROW EXECUTE FUNCTION update_category_product_count();

-- Run once to update existing counts (a trigger function can't be called
-- directly, so recount here).
UPDATE categories c
   SET product_count = (SELECT count(*) FROM products p WHERE p.category_id = c.id AND p.is_active = true);
UPDATE sub_categories s
   SET product_count = (SELECT count(*) FROM products p WHERE p.sub_category_id = s.id AND p.is_active = true);
