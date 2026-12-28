import type { MobileRights } from "./mobileModel";

type Routes = { routing?:(code:string)=>void; receive: (ticket: string) => void };
type Route = {
  matches: (text: string) => boolean;
  allowed: (rights: MobileRights) => boolean;
  denial: string;
  handle: (text: string, routes: Routes) => void;
};

// Only registered business payloads can invoke a handler. Never navigate to scanned URLs.
const routes: Route[] = [{
  matches: text => /^BLD-PT:1:[A-Za-z0-9_-]{43}$/.test(text),
  allowed: rights => rights.receive,
  denial: "您没有跨厂扫码签收权限，无法处理此跟车码",
  handle: (text, actions) => actions.receive(text)
}];

export function routeMobileQr(text: string, rights: MobileRights, actions: Routes) {
  const route = routes.find(entry => entry.matches(text));
  if (!route && actions.routing && /^(?:BLD-RP:1:)?[A-Za-z0-9][A-Za-z0-9._-]{0,79}$/.test(text)) {
    if (!rights.routing) return "您没有查看工艺路线权限"
    actions.routing(text.replace(/^BLD-RP:1:/,""))
    return ""
  }
  if (!route) return "未识别的业务二维码，请对准 ERP 单据或跟车码";
  if (!route.allowed(rights)) return route.denial;
  route.handle(text, actions);
  return "";
}
