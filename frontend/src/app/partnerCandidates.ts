import { shallowReactive, toRaw } from "vue";
import type { PriceCandidate } from "../services/partnerMaterialPriceApi";

export const pendingChoices = shallowReactive(new Map<object,PriceCandidate[]>());
export function chooseMapping(line:object, choices:PriceCandidate[], signal:AbortSignal) {
  const key=toRaw(line);
  return new Promise<PriceCandidate|undefined>(resolve=>{
    const cancel=()=>finish();
    function finish(choice?:PriceCandidate) {
      signal.removeEventListener("abort",cancel);
      pendingChoices.delete(key);
      responses.delete(key);
      resolve(choice);
    }
    responses.set(key,finish);
    signal.addEventListener("abort",cancel,{once:true});
    pendingChoices.set(key,choices);
  });
}
const responses=new WeakMap<object,(choice?:PriceCandidate)=>void>();
export function answerMapping(line:object, choice?:PriceCandidate) {
  responses.get(toRaw(line))?.(choice);
}
