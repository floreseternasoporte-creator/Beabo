// Server only. Not called by the current production checkout or demo.
// All inputs must come from a server-stored order and Stripe API retrieval
// under the platform account, not from HTTP request bodies or webhook metadata.
const fail = (code) => { throw Object.assign(new Error(code), { code }); };
const cents = (v) => Number.isSafeInteger(v) && v >= 0;
const id = (v) => typeof v === "string" && /^[a-zA-Z0-9_-]{1,100}$/.test(v);

export function preparePostGiftSettlement({ order, intent, charge, transaction, splitBasis, liveMode }) {
  if (typeof liveMode !== "boolean" || !["net", "gross"].includes(splitBasis)) fail("missing_settlement_policy");
  if (!order || !["id", "postId", "giftId", "buyerId", "creatorId", "paymentIntentId"].every((key) => id(order[key])) ||
      order.creatorId === order.buyerId || !cents(order.amountMinor) || !order.amountMinor ||
      order.currency !== "usd" || order.liveMode !== liveMode) fail("invalid_order");
  if (!intent || !charge || !transaction || intent.livemode !== liveMode || charge.livemode !== liveMode ||
      intent.id !== order.paymentIntentId || charge.payment_intent !== intent.id ||
      !id(charge.id) || intent.latest_charge !== charge.id ||
      !id(transaction.id) || charge.balance_transaction !== transaction.id || transaction.source !== charge.id) {
    fail("payment_not_bound");
  }
  if (intent.status !== "succeeded" || charge.status !== "succeeded" || charge.paid !== true ||
      charge.captured !== true || charge.refunded !== false || charge.disputed !== false ||
      charge.amount_refunded !== 0 || transaction.status !== "available") fail("payment_not_settleable");

  const amount = order.amountMinor;
  if ([intent.currency, charge.currency, transaction.currency].some((currency) => currency !== order.currency) ||
      [intent.amount, intent.amount_received, charge.amount, charge.amount_captured, transaction.amount].some((v) => v !== amount) ||
      !cents(transaction.fee) || !cents(transaction.net) || transaction.net !== amount - transaction.fee) fail("amount_mismatch");

  const basis = splitBasis === "net" ? transaction.net : amount;
  // Any indivisible cent stays with Drex. In gross mode Drex bears Stripe fees.
  const creatorMinor = Math.floor(basis / 2);
  if (!creatorMinor || creatorMinor > transaction.net) fail("insufficient_proceeds");
  return Object.freeze({
    orderId: order.id, paymentIntentId: intent.id, chargeId: charge.id, balanceTransactionId: transaction.id,
    postId: order.postId, giftId: order.giftId, buyerId: order.buyerId, creatorId: order.creatorId,
    inputMinor: amount, feeMinor: transaction.fee, creatorMinor, platformMinor: transaction.net - creatorMinor,
    currency: order.currency, splitBasis, liveMode,
    // Use the ID as a conditional-write key, not just as a label.
    settlementId: 'post-gift:' + intent.id,
    state: "pending_transfer",
  });
}
