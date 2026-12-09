import assert from "node:assert/strict";
import { test } from "node:test";
import { preparePostGiftSettlement as settle } from "../post-gift-settlement.mjs";

function fixture() {
  return {
    splitBasis: "net", liveMode: true,
    order: {id:"o1", postId:"p1", giftId:"lunacoral", buyerId:"buyer", creatorId:"creator",
      paymentIntentId:"pi_1", amountMinor:200, currency:"usd", liveMode:true},
    intent: {id:"pi_1", latest_charge:"ch_1", livemode:true, status:"succeeded",
      amount:200, amount_received:200, currency:"usd"},
    charge: {id:"ch_1", payment_intent:"pi_1", balance_transaction:"txn_1", livemode:true, status:"succeeded",
      paid:true, captured:true, refunded:false, disputed:false, amount_refunded:0, amount:200, amount_captured:200, currency:"usd"},
    transaction: {id:"txn_1", source:"ch_1", status:"available", amount:200, fee:35, net:165, currency:"usd"}
  };
}

test("net split uses provider fees, preserves every cent and does not mark funds paid out", () => {
  const x = fixture(), r = settle(x);
  assert.equal(r.creatorMinor, 82);
  assert.equal(r.platformMinor, 83);
  assert.equal(r.creatorMinor + r.platformMinor + r.feeMinor, 200);
  assert.equal(r.state, "pending_transfer");
  assert.equal(settle(x).settlementId, r.settlementId);
});

test("gross split leaves Stripe fees with Drex", () => {
  const r = settle({...fixture(), splitBasis:"gross"});
  assert.equal(r.creatorMinor, 100);
  assert.equal(r.platformMinor, 65);
});

test("a fully bound test payment stays in test mode", () => {
  const x = fixture();
  x.liveMode = x.order.liveMode = x.intent.livemode = x.charge.livemode = false;
  assert.equal(settle(x).liveMode, false);
});

for (const [name, change, code] of [
  ["requires selected policy", x=>delete x.splitBasis, "missing_settlement_policy"],
  ["rejects own post", x=>x.order.creatorId=x.order.buyerId, "invalid_order"],
  ["rejects test intent in live mode", x=>x.intent.livemode=false, "payment_not_bound"],
  ["rejects a mismatched charge", x=>x.intent.latest_charge="ch_other", "payment_not_bound"],
  ["rejects a mismatched fee record", x=>x.transaction.source="ch_other", "payment_not_bound"],
  ["rejects incomplete payment", x=>x.intent.status="processing", "payment_not_settleable"],
  ["rejects authorization that hasn't been captured", x=>x.charge.captured=false, "payment_not_settleable"],
  ["rejects partial refunds", x=>x.charge.amount_refunded=1, "payment_not_settleable"],
  ["rejects disputes", x=>x.charge.disputed=true, "payment_not_settleable"],
  ["waits for funds to become available", x=>x.transaction.status="pending", "payment_not_settleable"],
  ["rejects paid amount below the quote", x=>x.intent.amount_received=199, "amount_mismatch"],
  ["rejects foreign convertible currency", x=>x.transaction.currency="eur", "amount_mismatch"],
  ["rejects inconsistent fee math", x=>x.transaction.net=166, "amount_mismatch"],
  ["does not allow gross mode to create a deficit", x=>{x.splitBasis="gross";x.transaction.fee=110;x.transaction.net=90;}, "insufficient_proceeds"],
]) {
  test(name, () => {
    const x = fixture();
    change(x);
    assert.throws(() => settle(x), {code});
  });
}
