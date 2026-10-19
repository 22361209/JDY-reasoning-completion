import assert from 'node:assert/strict';

const uuid=/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
const sha=/^[a-f0-9]{64}$/;
const fields=['runId','actorId','accountSetId','productId','productCode','balanceId','warehouseId','customerId','productRowSha256','balanceRowSha256','metadataSha256'];
const value=(object,key)=>{
 assert(object&&typeof object==='object'&&!Array.isArray(object),'A142_FIXTURE_DATA_OBJECT');
 const d=Object.getOwnPropertyDescriptor(object,key);assert(d&&Object.hasOwn(d,'value'),'A142_FIXTURE_ACCESSOR_REFUSED');return d.value;
};
// This binds a host-verified, already durable receipt. It performs no setup,
// accepts no CP-001 fallback and never supplies a runtime authority by itself.
export function createA142FixtureBinding(){
 let bound=null;
 return Object.freeze({
  bind({runId,actorId,route}){
   assert(!bound,'A142_FIXTURE_BIND_ONCE');
   assert(typeof runId==='string'&&typeof actorId==='string'&&/^[a-f0-9]{32}$/.test(runId)&&uuid.test(actorId),'A142_FIXTURE_BIND_OWNER');
   assert(value(route,'financeBaselineVerified')===true&&value(route,'stockAvailableAfterPreparation')===4,'A142_FINANCE_BASELINE_NOT_VERIFIED');const financeBaselineSha256=value(route,'financeBaselineSha256');assert(sha.test(financeBaselineSha256),'A142_FINANCE_BASELINE_DIGEST');const original=value(route,'fixtureReceipt');
   const r=Object.fromEntries([...fields,'verified','terminal','kind','closure','stockPostings'].map(k=>[k,value(original,k)]));
   for(const k of fields)assert(typeof r[k]==='string','A142_FIXTURE_STRING_FIELD');
   const quantities=value(original,'quantities');
   assert(Object.keys(quantities).sort().join(',')==='available,onHand,reserved','A142_FIXTURE_ZERO_BALANCE');
   r.quantities=Object.fromEntries(['onHand','reserved','available'].map(k=>[k,value(quantities,k)]));
   route=Object.fromEntries(['receiptPersisted','productId','productCode','balanceId','warehouseId','customerId'].map(k=>[k,value(route,k)]));
   assert(route?.receiptPersisted===true&&r?.verified===true&&r.terminal==='COMMIT'
    &&r.kind==='NON_BUSINESS_TEST_FIXTURE'&&r.runId===runId&&r.actorId===actorId,'A142_FIXTURE_DURABLE_RECEIPT_REQUIRED');
   assert(r.closure==='PRESERVE_IN_A142_BASELINE_UNTIL_VERIFIED_SUBSTRATE_REMOVAL'
    &&r.stockPostings===0&&r.accountSetId==='00000000-0000-0000-0000-000000000001','A142_FIXTURE_BIND_SCOPE');
   assert(r.quantities&&Object.keys(r.quantities).sort().join(',')==='available,onHand,reserved'
    &&['onHand','reserved','available'].every(k=>r.quantities[k]===0),'A142_FIXTURE_ZERO_BALANCE');
   for(const k of ['productId','balanceId','warehouseId','customerId'])assert(uuid.test(r[k])&&route[k]===r[k],'A142_FIXTURE_ROUTE_ID');
   assert(r.productId!==r.balanceId&&r.productCode==='A142-SALE-'+runId.toUpperCase()&&route.productCode===r.productCode,'A142_FIXTURE_ROUTE_CODE');
   for(const k of ['productRowSha256','balanceRowSha256','metadataSha256'])assert(sha.test(r[k]),'A142_FIXTURE_ROW_PROOF');
   bound=Object.freeze({...Object.fromEntries(fields.map(k=>[k,r[k]])),financeBaselineSha256});
   return bound;
  },
  require(runId){assert(bound&&bound.runId===runId,'A142_FIXTURE_NOT_BOUND');return bound;}
 });
}
const binding=createA142FixtureBinding();
export const bindA142OwnedFixture=input=>binding.bind(input);
export const requireA142OwnedFixture=runId=>binding.require(runId);
