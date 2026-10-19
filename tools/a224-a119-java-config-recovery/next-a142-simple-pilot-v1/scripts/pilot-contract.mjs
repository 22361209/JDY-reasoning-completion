import policy from './pilot-contract.json' with {type:'json'};
export const own=(v,k)=>{const d=v&&typeof v==='object'?Object.getOwnPropertyDescriptor(v,k):null;return d&&Object.hasOwn(d,'value')?d.value:undefined;};
export const safeCheckpoint=value=>policy.checkpoints.includes(value)?value:'UNCLASSIFIED';
export const safeCode=value=>value==='ERR_ASSERTION'?'A142_ASSERTION_FAILED':policy.codes.includes(value)?value:'UNCLASSIFIED';
export function safeFailure(error,checkpoint='UNCLASSIFIED'){return {checkpoint:safeCheckpoint(checkpoint),code:safeCode(own(error,'code')??own(error,'message')),sqlState:null};}
