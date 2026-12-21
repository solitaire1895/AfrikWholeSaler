import "server-only";
import { createAdminClient } from "@/lib/supabase/admin";
import { getCheckoutSessionStatus, type SaspayWebhookEvent } from "@/lib/saspay";
import { sendPaymentReceivedEmail, sendStaffOrderConfirmedAlert } from "@/lib/email";

interface PaymentRow {
  id: string;
  order_id: string;
  checkout_session_id: string;
  status: string;
}

/**
 * Asks SasPay for the real state of a checkout session and mirrors it
 * onto the payments row and the order's payment_status.
 */
export async function syncPayment(payment: PaymentRow, event?: SaspayWebhookEvent) {
  const remote = await getCheckoutSessionStatus(payment.checkout_session_id);
  const status = remote.transaction_status ?? (remote.status === "PAID" ? "SUCCESS" : "PENDING");

  const supabase = createAdminClient();
  const fromEvent = event && event.data.id === remote.transaction_id ? event.data : null;

  const { error: updateError } = await supabase
    .from("payments")
    .update({
      status,
      transaction_id: remote.transaction_id,
      transaction_reference: remote.transaction_reference,
      ...(fromEvent && {
        charged: fromEvent.charged ?? null,
        net_amount: fromEvent.net_amount ?? null,
        network: fromEvent.network ?? null,
        raw_event: event,
      }),
      updated_at: new Date().toISOString(),
    })
    .eq("id", payment.id);
  // Throwing makes the webhook answer 500, so SasPay retries instead of
  // treating the payment as recorded.
  if (updateError) throw new Error(`Could not update payment ${payment.id}: ${updateError.message}`);

  if (status === "SUCCESS") {
    const paidNow = fromEvent?.amount && fromEvent.currency ? { amount: fromEvent.amount, currency: fromEvent.currency } : undefined;
    // Adds this payment to the order exactly once (deposit → 'partial', then 'paid').
    const { data: applied, error: applyError } = await supabase.rpc("apply_order_payment", { p_payment: payment.id });
    // Never fall back to marking the order paid: a deposit would count as the
    // full amount. Throw so the webhook fails and SasPay retries.
    if (applyError) throw new Error(`Could not apply payment ${payment.id}: ${applyError.message}`);
    const result = applied as { applied?: boolean; kind?: string; balance_due?: number } | null;
    // Receipt only when this sync applied the payment, so webhook retries and
    // the return-page check never send it twice.
    if (result?.applied) {
      const kind = result.kind === "deposit" ? "deposit" : "full";
      await sendPaymentReceivedEmail(payment.order_id, paidNow, { kind, balanceDue: Number(result.balance_due ?? 0) });
      await confirmPaidOrder(payment.order_id, { kind, paid: paidNow });
    }
  } else if (status === "FAILED") {
    // Only mark the order failed if no other attempt for it has succeeded.
    const { error: failError } = await supabase
      .from("orders")
      .update({ payment_status: "failed", updated_at: new Date().toISOString() })
      .eq("id", payment.order_id)
      .eq("payment_status", "pending");
    if (failError) throw new Error(`Could not mark order ${payment.order_id} failed: ${failError.message}`);
  }

  return status;
}

/**
 * A payment (full, or the 30% deposit) moves a pending order to "confirmed"
 * automatically, and the team is alerted by email and SMS. The conditional
 * update makes it happen once, even if the webhook is delivered again.
 */
export async function confirmPaidOrder(
  orderId: string,
  opts: { kind?: "full" | "deposit"; paid?: { amount: string | number; currency: string } } = {}
) {
  const { data: confirmed } = await createAdminClient()
    .from("orders")
    .update({ status: "confirmed", updated_at: new Date().toISOString() })
    .eq("id", orderId)
    .eq("status", "pending")
    .select("id");
  if (confirmed?.length) await sendStaffOrderConfirmedAlert(orderId, opts);
}

/**
 * The webhook payload carries no checkout-session id or metadata, so match it
 * to our pending payments: first by transaction id, otherwise by amount and
 * currency among recent pending sessions. Each candidate is re-verified with
 * SasPay, so a wrong guess never marks anything paid.
 */
export async function handleTransactionEvent(event: SaspayWebhookEvent) {
  const supabase = createAdminClient();
  const { id, amount, currency } = event.data;

  const { data: byTxn, error: txnError } = await supabase
    .from("payments")
    .select("id, order_id, checkout_session_id, status")
    .eq("transaction_id", id);
  if (txnError) throw new Error(`Payment lookup failed: ${txnError.message}`);

  let candidates = (byTxn ?? []) as PaymentRow[];

  if (candidates.length === 0) {
    const since = new Date(Date.now() - 2 * 24 * 60 * 60 * 1000).toISOString();
    let query = supabase
      .from("payments")
      .select("id, order_id, checkout_session_id, status")
      .eq("status", "PENDING")
      .gte("created_at", since);
    if (amount) query = query.eq("amount", amount);
    if (currency) query = query.eq("currency", currency);
    const { data, error } = await query.limit(20);
    if (error) throw new Error(`Payment lookup failed: ${error.message}`);
    candidates = (data ?? []) as PaymentRow[];
  }

  for (const payment of candidates) {
    await syncPayment(payment, event);
  }
}
