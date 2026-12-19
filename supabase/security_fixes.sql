-- Security fixes from the code review (2026-12-19). Applied to the live
-- database the same day. Safe to re-run.
--
-- 1. push_notification, support_staff_ids, log_search: server/trigger use only
-- 2. Chat attachments: drop the broad "any logged-in user" storage rules
-- 3. is_staff / is_admin / is_super_admin also require is_active
-- 4. Only a super admin can create, change, suspend or delete a super admin
-- 5. Order money (payment status, totals, amounts paid) changes limited to
--    admin, super_admin and operations_manager; sales reps may still set the
--    price of an unpaid "price on request" order
-- 6. Customers can only create pending quotes without a price, and only
--    quotes and chats for their own company
-- 7. Duplicate payments: the extra amount is recorded on the order
--    (overpaid_amount) and admins are notified to refund it

-- ---------------------------------------------------------------------------
-- 1. Functions that must not be callable through the API
-- ---------------------------------------------------------------------------
REVOKE EXECUTE ON FUNCTION public.push_notification(uuid, text, text, text, text, jsonb) FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.support_staff_ids() FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.log_search(text, integer) FROM PUBLIC, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 2. Chat attachments: the "participants read/upload" policies stay
-- ---------------------------------------------------------------------------
DROP POLICY IF EXISTS "Chat attachments: auth read" ON storage.objects;
DROP POLICY IF EXISTS "Chat attachments: auth upload" ON storage.objects;
DROP POLICY IF EXISTS "Chat attachments: owner delete" ON storage.objects;

-- ---------------------------------------------------------------------------
-- 3. Suspended accounts lose staff powers
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.is_staff() RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT EXISTS (
    SELECT 1 FROM profiles
    WHERE id = auth.uid()
      AND is_active IS TRUE
      AND role IN ('sales_rep', 'support_agent', 'warehouse_staff', 'logistics_staff', 'operations_manager', 'admin', 'super_admin')
  );
$$;

CREATE OR REPLACE FUNCTION public.is_admin() RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT EXISTS (
    SELECT 1 FROM profiles
    WHERE id = auth.uid() AND is_active IS TRUE AND role IN ('admin', 'super_admin')
  );
$$;

CREATE OR REPLACE FUNCTION public.is_super_admin() RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT EXISTS (
    SELECT 1 FROM profiles
    WHERE id = auth.uid() AND is_active IS TRUE AND role = 'super_admin'
  );
$$;

-- ---------------------------------------------------------------------------
-- 4. Super admin accounts
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.protect_profile_columns() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF auth.uid() IS NULL OR is_super_admin() THEN
    RETURN NEW;
  END IF;
  -- Nobody but a super admin touches another super admin, or grants the role.
  IF (OLD.role = 'super_admin' AND OLD.id <> auth.uid())
     OR (NEW.role = 'super_admin' AND OLD.role IS DISTINCT FROM 'super_admin') THEN
    RAISE EXCEPTION 'Only a super admin can change super admin accounts.' USING ERRCODE = '42501';
  END IF;
  IF is_admin() THEN
    RETURN NEW;
  END IF;
  IF NEW.role IS DISTINCT FROM OLD.role THEN
    RAISE EXCEPTION 'Only admins can change user roles.' USING ERRCODE = '42501';
  END IF;
  IF NEW.is_active IS DISTINCT FROM OLD.is_active THEN
    RAISE EXCEPTION 'Only admins can suspend users.' USING ERRCODE = '42501';
  END IF;
  IF NEW.id IS DISTINCT FROM OLD.id OR NEW.email IS DISTINCT FROM OLD.email THEN
    RAISE EXCEPTION 'Unauthorized' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.protect_profile_insert() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF auth.uid() IS NULL OR is_super_admin() THEN
    RETURN NEW;
  END IF;
  IF NEW.role = 'super_admin' THEN
    RAISE EXCEPTION 'Only a super admin can create super admin accounts.' USING ERRCODE = '42501';
  END IF;
  IF NOT is_admin() AND NEW.role IS DISTINCT FROM 'customer' THEN
    RAISE EXCEPTION 'Only admins can change user roles.' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.protect_profile_delete() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF auth.uid() IS NOT NULL AND OLD.role = 'super_admin' AND NOT is_super_admin() THEN
    RAISE EXCEPTION 'Only a super admin can delete super admin accounts.' USING ERRCODE = '42501';
  END IF;
  RETURN OLD;
END;
$$;

DROP TRIGGER IF EXISTS trg_protect_profile_delete ON public.profiles;
CREATE TRIGGER trg_protect_profile_delete BEFORE DELETE ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.protect_profile_delete();

-- ---------------------------------------------------------------------------
-- 5. Order money
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.protect_order_money() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_role TEXT;
BEGIN
  -- Server (service role), cron, and updates made by other triggers pass.
  IF auth.uid() IS NULL OR pg_trigger_depth() > 1 THEN
    RETURN NEW;
  END IF;

  SELECT role::TEXT INTO v_role FROM profiles WHERE id = auth.uid() AND is_active IS TRUE;
  IF v_role IN ('admin', 'super_admin', 'operations_manager') THEN
    RETURN NEW;
  END IF;

  IF TG_OP = 'INSERT' THEN
    IF NEW.payment_status IS DISTINCT FROM 'pending'
       OR coalesce(NEW.amount_paid, 0) <> 0
       OR coalesce(NEW.wallet_applied, 0) <> 0 THEN
      RAISE EXCEPTION 'Only admins can record payments on an order.' USING ERRCODE = '42501';
    END IF;
    RETURN NEW;
  END IF;

  IF NEW.payment_status IS DISTINCT FROM OLD.payment_status
     OR NEW.amount_paid IS DISTINCT FROM OLD.amount_paid
     OR NEW.wallet_applied IS DISTINCT FROM OLD.wallet_applied
     OR NEW.currency IS DISTINCT FROM OLD.currency THEN
    RAISE EXCEPTION 'Only admins can change payments on an order.' USING ERRCODE = '42501';
  END IF;

  IF NEW.total_amount IS DISTINCT FROM OLD.total_amount THEN
    -- Sales reps set the price of a "price on request" order before any payment.
    IF NOT (v_role = 'sales_rep' AND OLD.awaiting_price IS TRUE AND coalesce(OLD.amount_paid, 0) = 0) THEN
      RAISE EXCEPTION 'Only admins can change an order total.' USING ERRCODE = '42501';
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_protect_order_money ON public.orders;
CREATE TRIGGER trg_protect_order_money BEFORE INSERT OR UPDATE ON public.orders
  FOR EACH ROW EXECUTE FUNCTION public.protect_order_money();

-- ---------------------------------------------------------------------------
-- 6. Customer-created quotes and chats
-- ---------------------------------------------------------------------------
ALTER POLICY "Quote requests: customer inserts own" ON public.quote_requests
  WITH CHECK (
    (SELECT is_staff())
    OR (
      user_id = (SELECT auth.uid())
      AND status IN ('draft', 'submitted')
      AND quoted_price IS NULL
      AND quoted_delivery_days IS NULL
      AND staff_response IS NULL
      AND assigned_agent_id IS NULL
      AND (customer_id IS NULL OR customer_id IN (SELECT id FROM customers WHERE user_id = (SELECT auth.uid())))
    )
  );

ALTER POLICY "Conversations: customer inserts own" ON public.conversations
  WITH CHECK (
    (SELECT is_staff())
    OR (
      user_id = (SELECT auth.uid())
      AND assigned_agent_id IS NULL
      AND (customer_id IS NULL OR customer_id IN (SELECT id FROM customers WHERE user_id = (SELECT auth.uid())))
    )
  );

-- ---------------------------------------------------------------------------
-- 7. Duplicate payments
-- ---------------------------------------------------------------------------
ALTER TABLE public.orders ADD COLUMN IF NOT EXISTS overpaid_amount NUMERIC NOT NULL DEFAULT 0;

CREATE OR REPLACE FUNCTION public.apply_order_payment(p_payment uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  p payments%ROWTYPE;
  o orders%ROWTYPE;
  v_due NUMERIC;
  v_amount NUMERIC;
  v_paid NUMERIC;
  v_extra NUMERIC;
  v_status TEXT;
  v_admin UUID;
BEGIN
  SELECT * INTO p FROM payments WHERE id = p_payment FOR UPDATE;
  IF NOT FOUND OR p.status <> 'SUCCESS' THEN RETURN jsonb_build_object('applied', false); END IF;
  IF p.applied_at IS NOT NULL THEN
    RETURN jsonb_build_object('applied', false, 'kind', p.kind);
  END IF;

  SELECT * INTO o FROM orders WHERE id = p.order_id FOR UPDATE;
  v_due := GREATEST(o.total_amount - o.wallet_applied, 0);
  -- Older payments (before deposits.sql) have no order_amount: they covered the rest.
  v_amount := coalesce(p.order_amount, GREATEST(v_due - o.amount_paid, 0));
  v_paid := LEAST(v_due, o.amount_paid + v_amount);
  v_extra := GREATEST(o.amount_paid + v_amount - v_due, 0);
  v_status := CASE WHEN v_paid >= v_due - 0.01 THEN 'paid' ELSE 'partial' END;

  UPDATE payments SET applied_at = now() WHERE id = p.id;
  UPDATE orders
     SET amount_paid = v_paid,
         payment_status = v_status::payment_status,
         overpaid_amount = overpaid_amount + CASE WHEN v_extra > 0.01 THEN v_extra ELSE 0 END,
         updated_at = now()
   WHERE id = o.id;

  -- Paid twice (e.g. two tabs): tell admins so they refund the extra by hand.
  IF v_extra > 0.01 THEN
    FOR v_admin IN
      SELECT id FROM profiles WHERE is_active IS TRUE AND role IN ('admin', 'super_admin', 'operations_manager')
    LOOP
      PERFORM push_notification(v_admin, 'payment',
        'Overpayment to refund — ' || o.order_number,
        'The customer paid ' || to_char(v_extra, 'FM999999990.00') || ' ' || o.currency
          || ' more than the order total. Please refund it.',
        '/admin/orders/' || o.id,
        jsonb_build_object('order_id', o.id, 'payment_id', p.id, 'kind', 'overpayment', 'amount', v_extra));
    END LOOP;
  END IF;

  RETURN jsonb_build_object(
    'applied', true,
    'kind', p.kind,
    'order_amount', v_amount,
    'order_status', v_status,
    'balance_due', GREATEST(v_due - v_paid, 0),
    'overpaid', v_extra
  );
END;
$$;

REVOKE EXECUTE ON FUNCTION public.apply_order_payment(uuid) FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.protect_order_money() FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.protect_profile_delete() FROM PUBLIC, anon, authenticated;
