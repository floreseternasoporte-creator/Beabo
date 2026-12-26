import { preparePostGiftSettlement } from "./post-gift-settlement.mjs";

// For a dedicated DynamoDB table accessible only to the payments service.
// No balance is presented as withdrawable and no transfer is scheduled here.
export function buildPostGiftLedgerWrite({ table, order, ...payment }) {
  if (typeof table !== "string" || !/^[A-Za-z0-9_.-]{3,255}$/.test(table))
    throw new Error("dedicated_post_gift_table_required");
  const receipt = preparePostGiftSettlement({ order, ...payment });
  const { orderId, paymentIntentId, chargeId, creatorId, liveMode } = receipt;
  const prefix = liveMode ? "live" : "test";
  const orderKey = { pk: prefix + "#order#" + orderId, sk: "order" };
  const receiptKey = { pk: prefix + "#creator#" + creatorId, sk: "receipt#" + orderId };
  const paymentKey = { pk: prefix + "#intent#" + paymentIntentId, sk: "binding" };
  const names = { "#state": "state" };
  const values = { ":expected": "awaiting_funds", ":complete": receipt.state, ":charge": chargeId };
  const bindFields = {
    paymentIntentId, creatorId, buyerId: receipt.buyerId, postId: receipt.postId,
    giftId: receipt.giftId, amountMinor: receipt.inputMinor, currency: receipt.currency, liveMode,
  };
  const equals = [];
  for (const [key, value] of Object.entries(bindFields)) {
    names["#" + key] = key;
    values[":" + key] = value;
    equals.push("#" + key + " = :" + key);
  }
  return {
    receipt,
    receiptKey,
    input: {
      TransactItems: [
        { Update: {
          TableName: table, Key: orderKey,
          UpdateExpression: "SET #state = :complete, chargeId = :charge",
          ConditionExpression: ["#state = :expected", ...equals].join(" AND "),
          ExpressionAttributeNames: names, ExpressionAttributeValues: values,
        }},
        { Put: {
          TableName: table, Item: { ...paymentKey, orderId, chargeId },
          ConditionExpression: "attribute_not_exists(pk)",
        }},
        { Put: {
          TableName: table, Item: { ...receiptKey, ...receipt },
          ConditionExpression: "attribute_not_exists(pk)",
        }},
      ],
    },
  };
}
