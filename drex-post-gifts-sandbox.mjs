/* Drex post gifts: deterministic sandbox. Never connect this module to a real wallet. */
const gifts=[
 ["chisporbita","Chispórbita",20],["lunacoral","Lunacoral",60],["cometaluz","Cometaluz",120],
 ["prismaleta","Prismaleta",240],["coronova","Coronova",500],["orbitabismo","Orbitabismo",1000]
];
export const DREX_POST_GIFT_CATALOG=Object.freeze(gifts.map(([id,name,coins])=>Object.freeze({id,name,coins})));
const catalog=new Map(DREX_POST_GIFT_CATALOG.map(g=>[g.id,g]));
const id=/^[A-Za-z0-9_-]{1,90}$/;
const requestKey=/^[A-Za-z0-9_-]{12,90}$/;
const validCoins=amount=>Number.isSafeInteger(amount)&&amount>=0;
const error=(code)=>Object.assign(new Error(code),{code});
export function createDrexPostGiftsSandbox({accounts=[],posts=[],mode}={}){
 if(mode!=="sandbox")throw error("sandbox_required");
 const users=new Map(), notes=new Map(),receipts=new Map(); let platform=0;
 for(const account of accounts){
  if(!id.test(account?.uid??"")||users.has(account.uid)||!validCoins(account.coins??0))throw error("invalid_sandbox_account");
  users.set(account.uid,{uid:account.uid,eligible:account.eligible===true,active:false,coins:account.coins??0,pending:0,count:0});
 }
 for(const post of posts){
  if(!id.test(post?.id??"")||notes.has(post.id)||!users.has(post.authorId))throw error("invalid_sandbox_post");
  notes.set(post.id,{id:post.id,authorId:post.authorId,public:post.public===true});
 }
 function verify(uid){const actor=users.get(uid);if(!actor)throw error("sign_in_required");return actor}
 function status(uid){
  const actor=verify(uid);
  return {uid:actor.uid,sandbox:true,state:actor.active?"active":actor.eligible?"eligible":"ineligible",
    reason:actor.eligible?undefined:"La cuenta no está habilitada en esta prueba.",
    earnings:{currency:"coins",estimatedMinor:actor.pending,pendingMinor:actor.pending,payableMinor:0,asOf:Date.now()}};
 }
 function activate(uid){
  const actor=verify(uid);if(!actor.eligible)throw error("not_eligible");
  actor.active=true;return status(uid);
 }
 function send(uid,{postId,giftId,requestId}={}){
  const actor=verify(uid);
  if(!id.test(postId??"")||!id.test(giftId??"")||!requestKey.test(requestId??""))throw error("invalid_request");
  const key=uid+"/"+requestId,previous=receipts.get(key);
  if(previous){
   if(previous.postId!==postId||previous.giftId!==giftId)throw error("request_conflict");
   return {...previous};
  }
  const post=notes.get(postId),gift=catalog.get(giftId);
  if(!post||!post.public)throw error("post_unavailable");
  if(!gift)throw error("gift_unavailable");
  if(post.authorId===uid)throw error("own_post");
  const creator=verify(post.authorId);
  if(!creator.eligible||!creator.active)throw error("creator_not_active");
  if(actor.coins<gift.coins)throw error("insufficient_balance");
  const half=gift.coins/2;
  if(!validCoins(half)||!validCoins(creator.pending+half)||!validCoins(platform+half))throw error("invalid_amount");
  const receipt=Object.freeze({ok:true,sandbox:true,postId,giftId,requestId,creatorId:creator.uid,
    chargedCoins:gift.coins,creatorCoins:half,platformCoins:half,balance:actor.coins-gift.coins,createdAt:Date.now()});
  // Single synchronous state transition; a thrown validation leaves all ledgers unchanged.
  actor.coins=receipt.balance;creator.pending+=half;creator.count++;platform+=half;
  receipts.set(key,receipt);
  return {...receipt};
 }
 function options(uid,postId){
  const actor=verify(uid),post=notes.get(postId),creator=post&&users.get(post.authorId);
  return {sandbox:true,balance:actor.coins,canSend:!!(post?.public&&post.authorId!==uid&&creator?.active&&creator.eligible)};
 }
 return Object.freeze({status,activate,send,options,platformTotal:()=>platform});
}
