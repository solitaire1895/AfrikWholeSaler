-- Applied to the live database on 2026-12-19. Safe to re-run.
-- Order status follows payment automatically.
-- When an order's payment goes through (paid in full, or the 30% deposit),
-- an order still at "pending" moves to "confirmed". Works for every payment
-- path: SasPay webhook, return-page check, wallet, and an admin marking it
-- paid. Orders already further along (or cancelled) are left alone. The
-- existing triggers then add the "Confirmed" tracking step and tell the
-- customer.
CREATE OR REPLACE FUNCTION public.order_status_on_payment() RETURNS trigger
LANGUAGE plpgsql SET search_path = public AS $$
BEGIN
  IF NEW.payment_status IN ('paid', 'partial')
     AND OLD.payment_status NOT IN ('paid', 'partial')
     AND NEW.status = 'pending' THEN
    NEW.status := 'confirmed';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_order_status_on_payment ON public.orders;
CREATE TRIGGER trg_order_status_on_payment BEFORE UPDATE OF payment_status ON public.orders
  FOR EACH ROW EXECUTE FUNCTION public.order_status_on_payment();

REVOKE EXECUTE ON FUNCTION public.order_status_on_payment() FROM PUBLIC, anon, authenticated;
