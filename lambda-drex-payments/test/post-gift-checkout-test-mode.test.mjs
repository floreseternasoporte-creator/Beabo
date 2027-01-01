import assert from "node:assert/strict";
import { test } from "node:test";
import { buildTestGiftCheckout as build, inspectTestGiftPayment as inspect } from "../post-gift-checkout-test-mode.mjs";

const checkout = () => ({
  testOrderId:"o1", buyerId:"buyer", post:{id:"p1", authorId:"creator", visibility:"public", fixture:true},
  creator:{id:"creator", mode:"test", testTransfersEnabled:true}, returnOrigin:"https://example.test",
});
function fixture() {
  const { order } = build(checkout());
  return {
    table:"drex-gift-test",
    order:{...order,checkoutSessionId:"cs_test_123",paymentIntentId:"pi_gift",state:"awaiting_funds"},
    session:{id:"cs_test_123",mode:"payment",livemode:false,status:"complete",payment_status:"paid",amount_total:199,
      currency:"usd",client_reference_id:"o1",payment_intent:"pi_gift"},
    intent:{id:"pi_gift",latest_charge:"ch_gift",livemode:false,status:"succeeded",amount:199,amount_received:199,currency:"usd"},
    charge:{id:"ch_gift",payment_intent:"pi_gift",balance_transaction:"txn_gift",livemode:false,status:"succeeded",
      paid:true,captured:true,refunded:false,disputed:false,amount_refunded:0,amount:199,amount_captured:199,currency:"usd"},
    transaction:{id:"txn_gift",source:"ch_gift",status:"pending",amount:199,fee:36,net:163,currency:"usd"},
  };
}
test("server prices the sandbox gift and gives Checkout a stable creation key",()=>{
  const spec=build({...checkout(),amountMinor:1});
  assert.equal(spec.order.amountMinor,199);
  assert.equal(spec.stripeParams.line_items[0].price_data.unit_amount,199);
  assert.equal(spec.stripeParams.client_reference_id,"o1");
  assert.equal(spec.stripeOptions.idempotencyKey,build(checkout()).stripeOptions.idempotencyKey);
  assert.match(spec.stripeParams.success_url,/^https:\/\/example\.test\/post-gifts\/test-return\?/);
});
test("only a test creator on another user's public test post can receive this checkout",()=>{
  const x=checkout();
  assert.throws(()=>build({...x,buyerId:"creator"}),{code:"test_post_not_eligible"});
  assert.throws(()=>build({...x,post:{...x.post,fixture:false}}),{code:"test_post_not_eligible"});
  assert.throws(()=>build({...x,creator:{...x.creator,mode:"live"}}),{code:"test_creator_not_eligible"});
  assert.throws(()=>build({...x,returnOrigin:"https://example.test/odd"}),{code:"invalid_test_return_origin"});
});
test("successful Checkout is bound durably before settlement can be planned",()=>{
  const x=fixture();
  delete x.order.paymentIntentId;
  x.order.state="awaiting_payment";
  assert.deepEqual(inspect(x),{state:"bind_paid_order",paymentIntentId:"pi_gift"});
});
test("unpaid sessions cannot settle; a refund or dispute requires review before credit",()=>{
  const x=fixture();x.session.payment_status="unpaid";
  assert.deepEqual(inspect(x),{state:"awaiting_payment"});
  x.session.payment_status="paid";x.charge.amount_refunded=1;
  assert.deepEqual(inspect(x),{state:"review_required"});
});
test("funds can be seen as pending on one check and credited exactly once when available",()=>{
  const x=fixture();
  assert.deepEqual(inspect(x),{state:"awaiting_funds",retry:true});
  x.transaction.status="available";
  const a=inspect(x);
  assert.equal(a.state,"ready_to_record");
  assert.equal(a.receipt.creatorMinor,81);
  assert.equal(a.receipt.platformMinor,82);
  assert.equal(a.receipt.state,"pending_transfer");
  assert.equal(a.input.TransactItems[1].Put.ConditionExpression,"attribute_not_exists(pk)");
  assert.deepEqual(inspect(x),a);
  x.order.state="pending_transfer";
  assert.throws(()=>inspect(x),{code:"order_already_processed"});
});
test("rejects unrelated, live, and wrong-amount Stripe sessions or intents",()=>{
  const x=fixture();
  assert.throws(()=>inspect({...x,session:{...x.session,livemode:true}}),{code:"checkout_not_bound"});
  assert.throws(()=>inspect({...x,session:{...x.session,amount_total:123}}),{code:"checkout_not_bound"});
  assert.throws(()=>inspect({...x,session:{...x.session,id:"cs_test_unrelated"}}),{code:"checkout_not_bound"});
  assert.throws(()=>inspect({...x,session:{...x.session,payment_intent:"pi_wrong"}}),{code:"checkout_intent_conflict"});
});
