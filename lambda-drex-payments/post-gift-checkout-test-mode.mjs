// Server-side Stripe sandbox pilot, intentionally not wired to any public route.
// Order, post, creator and return origin must be derived by the server.
import { buildPostGiftLedgerWrite } from "./post-gift-ledger.mjs";

const gift = Object.freeze({ id: "lunacoral", name: "Lunacoral", amountMinor: 199, currency: "usd" });
const validId = (s) => typeof s === "string" && /^[a-zA-Z0-9_-]{1,80}$/.test(s);
const fail = (code) => { throw Object.assign(new Error(code), { code }); };

export function buildTestGiftCheckout({ testOrderId, buyerId, post, creator, returnOrigin }) {
  if (![testOrderId, buyerId, post?.id, post?.authorId].every(validId)) fail("invalid_checkout_input");
  if (post.visibility !== "public" || post.fixture !== true || buyerId === post.authorId) fail("test_post_not_eligible");
  if (creator?.id !== post.authorId || creator?.mode !== "test" || creator?.testTransfersEnabled !== true) fail("test_creator_not_eligible");
  let root;
  try { root = new URL(returnOrigin); } catch { fail("invalid_test_return_origin"); }
  if (root.protocol !== "https:" || root.username || root.password ||
      root.pathname !== "/" || root.search || root.hash) fail("invalid_test_return_origin");

  const order = Object.freeze({
    id: testOrderId, buyerId, creatorId: post.authorId, postId: post.id, giftId: gift.id,
    amountMinor: gift.amountMinor, currency: gift.currency, liveMode: false,
    state: "checkout_prepared",
  });
  const metadata = Object.freeze({ drex_test_gift_order: order.id });
  const returnUrl = new URL("/post-gifts/test-return", root).href;
  return {
    order,
    // The caller must first persist the order and use a sandbox-only Stripe key.
    stripeOptions: { idempotencyKey: "drex-test-post-gift-" + order.id },
    stripeParams: {
      mode: "payment", payment_method_types: ["card"],
      client_reference_id: order.id, metadata, payment_intent_data: { metadata },
      success_url: returnUrl + "?result=success&session_id={CHECKOUT_SESSION_ID}",
      cancel_url: returnUrl + "?result=cancelled",
      line_items: [{ quantity: 1, price_data: {
        unit_amount: gift.amountMinor, currency: gift.currency, product_data: { name: gift.name + " (test)" },
      }}],
    },
  };
}

// Only read provider objects retrieved on the test Stripe account. Do not take
// payment state/amount from a browser redirect or a raw event body.
export function inspectTestGiftPayment({ order, session, intent, charge, transaction, table }) {
  if (!order || order.liveMode !== false || order.giftId !== gift.id ||
      order.amountMinor !== gift.amountMinor || order.currency !== gift.currency) fail("invalid_test_order");
  if (!session || session.livemode !== false || session.id !== order.checkoutSessionId ||
      typeof session.id !== "string" || !session.id.startsWith("cs_test_") ||
      session.mode !== "payment" || session.client_reference_id !== order.id ||
      session.amount_total !== order.amountMinor || session.currency !== order.currency) fail("checkout_not_bound");
  if (session.status === "expired") return { state: "expired" };
  if (session.status !== "complete" || session.payment_status !== "paid") return { state: "awaiting_payment" };
  if (typeof session.payment_intent !== "string" || !session.payment_intent.startsWith("pi_")) fail("missing_payment_intent");
  if (order.paymentIntentId && order.paymentIntentId !== session.payment_intent) fail("checkout_intent_conflict");
  if (!order.paymentIntentId || order.state === "awaiting_payment")
    return { state: "bind_paid_order", paymentIntentId: session.payment_intent };
  if (order.state !== "awaiting_funds") fail("order_already_processed");
  if (!intent || intent.id !== order.paymentIntentId || intent.livemode !== false) fail("payment_not_bound");
  if (intent.status !== "succeeded") return { state: "awaiting_payment" };
  if (!charge || charge.livemode !== false || charge.id !== intent.latest_charge ||
      charge.payment_intent !== intent.id) fail("payment_not_bound");
  if (charge.refunded || charge.disputed || charge.amount_refunded > 0) return { state: "review_required" };
  if (!transaction) return { state: "awaiting_funds", retry: true };
  if (transaction.id !== charge.balance_transaction || transaction.source !== charge.id) fail("payment_not_bound");
  if (transaction.status === "pending") return { state: "awaiting_funds", retry: true };
  return { state: "ready_to_record", ...buildPostGiftLedgerWrite({ table, order, intent, charge, transaction, liveMode: false }) };
}
