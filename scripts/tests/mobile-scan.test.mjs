import { createRequire, stripTypeScriptTypes } from "node:module";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { qrMatrix } from "../../frontend/src/modules/print/printQr.ts";
import { decodeQr } from "../../frontend/src/modules/mobile/qrDecoderCore.ts";
import { mobileRights } from "../../frontend/src/modules/mobile/mobileModel.ts";
import { routeMobileQr } from "../../frontend/src/modules/mobile/mobileQrRouter.ts";
import { createScanner } from "../../frontend/src/modules/mobile/qrScanner.ts";

const read = path => readFileSync(new URL("../../"+path, import.meta.url), "utf8");
const ticket = "BLD-PT:1:" + "Ab9-_".repeat(8) + "xYz";

function pixels(text, scale, invert = false) {
  const matrix = qrMatrix(text);
  const width = (matrix.length + 8) * scale;
  const data = new Uint8ClampedArray(width * width * 4).fill(255);
  // Turn the print grid by 90 degrees and add the actual four-module quiet zone.
  for (let y=0; y<width; y++) for (let x=0; x<width; x++) {
    const black = !!matrix[Math.floor(x/scale)-4]?.[Math.floor((width-1-y)/scale)-4];
    const at = (y*width+x)*4;
    if (black !== invert) data.fill(0, at, at+3);
  }
  return { data, width, height:width };
}

test("printQr pixels round-trip opaque transfer tickets with rotation and inversion", () => {
  for (const text of [ticket, "BLD-PT:1:" + "0".repeat(43), "BLD-PT:1:" + "_".repeat(43)]) {
    for (const scale of [2, 5, 9]) assert.equal(decodeQr(pixels(text,scale)), text);
    assert.equal(decodeQr(pixels(text,8,true)), text);
  }
  const external = "https://example.org/?a=1";
  assert.equal(decodeQr(pixels(external,6)),external);
  const blank = pixels(ticket,4);
  blank.data.fill(255);
  assert.equal(decodeQr(blank),null);
});

test("mobile QR dispatch uses current rights and never dispatches URLs or malformed tickets", () => {
  const calls = [];
  const actions = {receive: text => calls.push(text)};
  const permissions = new Set(["inventory.transfer.receive"]);
  const route = (text, visible=true) => routeMobileQr(text, mobileRights(p => permissions.has(p), () => visible), actions);
  assert.equal(route(ticket), "");
  assert.equal(route(ticket,false), "您没有跨厂扫码签收权限，无法处理此跟车码");
  permissions.clear();
  assert.equal(route(ticket), "您没有跨厂扫码签收权限，无法处理此跟车码");
  permissions.add("inventory.transfer.receive");
  for (const invalid of ["", "123456", ticket+"\n", ticket.slice(0,-1), ticket+"?", ticket.replace(":1:",":2:"),
      "https://example.org/"+ticket, "javascript:alert(1)"]) {
    assert.equal(route(invalid), "未识别的业务二维码，请对准 ERP 单据或跟车码");
  }
  assert.deepEqual(calls,[ticket]);
});

test("closing during camera permission stops every late track without attaching video", async t => {
  const descriptors = new Map();
  function override(key, value) {
    descriptors.set(key,Object.getOwnPropertyDescriptor(globalThis,key));
    Object.defineProperty(globalThis,key,{value, configurable:true});
  }
  t.after(() => {
    for (const [key,descriptor] of descriptors) {
      if (descriptor) Object.defineProperty(globalThis,key,descriptor);
      else delete globalThis[key];
    }
  });
  const request = Promise.withResolvers();
  const canvas = {getContext: () => ({}), width:640, height:480};
  override("document",{createElement: () => canvas});
  override("navigator",{mediaDevices:{getUserMedia: () => request.promise}});
  const controller = new AbortController(), target = {};
  const pending = createScanner(controller.signal).live(target, assert.fail, assert.fail);
  controller.abort();
  const stopped = [];
  request.resolve({getTracks: () => [1,2].map(id => ({stop: () => stopped.push(id)}))});
  await pending;
  assert.deepEqual(stopped,[1,2]);
  assert.equal(target.srcObject,undefined);
  assert.equal(canvas.width+canvas.height,0);
});

test("nginx compresses static assets and keeps collaboration and inquiry streams unbuffered", () => {
  const config = read("infra/nginx.prod.conf");
  const server = config.slice(config.indexOf("server {"),config.indexOf("location "));
  for (const line of ["gzip on;", "gzip_vary on;", "gzip_min_length 1024;", "gzip_comp_level 6;", "gzip_proxied any;"])
    assert.ok(server.includes(line), line);
  const types = server.match(/gzip_types\s+([^;]+);/)[1].split(/\s+/);
  for (const type of ["text/plain","text/css","application/json","application/javascript","text/javascript","image/svg+xml","application/wasm"])
    assert.ok(types.includes(type),type);
  for (const route of ["= /api/collaboration/stream", "~ ^/api/sales/inquiries/(preview|check_preview|export-receipt|export-drawings)$"]) {
    const block = config.split("location "+route+" {")[1].split("\n    }")[0];
    assert.match(block,/gzip off;/);
    assert.match(block,/proxy_buffering off;/);
    if (route.startsWith("~")) assert.match(block,/proxy_request_buffering off;/);
  }
});

test("brand slash edges share the letter shear, constant gaps and direct ink selectors", () => {
  const svg = read("frontend/public/bld-wordmark.svg");
  for (const selector of ["path:first-of-type","path:last-of-type","g"]) assert.ok(svg.includes("#ink:target > "+selector));
  const paths = svg.match(/<\/style>\s*<path [^>]+\/>\s*<path [^>]+\/>\s*<g /)[0];
  const [shear,x,y] = svg.match(/matrix\(1 0 ([^ ]+) 1 ([^ ]+) ([^)]+)\)/).slice(1).map(Number);
  assert.equal(shear,-.205);
  const gaps = [...paths.matchAll(/d="M([\d.]+) (\d+)h([\d.]+)L([\d.]+) (\d+)H(\d+)z"/g)].map(match => {
    const [left,top,width,right,bottom,end] = match.slice(1).map(Number);
    assert.equal(top,y);
    assert.equal(bottom-top,24);
    assert.ok(Math.abs((end-left)/(bottom-top)-shear)<1e-10);
    assert.ok(Math.abs((right-left-width)/(bottom-top)-shear)<1e-10);
    return [left,left+width,end,right];
  });
  assert.equal(gaps.length,2);
  for (const gap of [gaps[1][0]-gaps[0][1],gaps[1][2]-gaps[0][3],x-gaps[1][1],x+24*shear-gaps[1][3]])
    assert.ok(Math.abs(gap-4)<1e-10);
  assert.match(read("frontend/public/favicon.svg"),/<g transform="matrix\(1 0 -.205 1 [^)]+\)">\s*(?:<path [^>]+\/>\s*){3}<\/g>/);
});

test("the login shell loads only the selected workspace after authentication", () => {
  const main = read("frontend/src/main.ts"), shell = read("frontend/src/app/LoginShell.vue");
  assert.match(main,/from "\.\/app\/LoginShell.vue"/);
  assert.doesNotMatch(main+shell,/from "[^"]*\/(?:App|MobileWorkspace)\.vue"/);
  assert.match(shell,/import\("\.\/App.vue"\)/);
  assert.match(shell,/import\("\.\.\/modules\/mobile\/MobileWorkspace.vue"\)/);
  assert.match(shell,/!shell\.isAuthenticated\.value[\s\S]*<Workspace v-if="desktopVisited"/);
  assert.match(shell,/desktopVisited\.value = !mobile\.value/);
});

test("scan dialog failure aborts before live capture and same-name photographs can be reselected", async t => {
  const vue = createRequire(new URL("../../frontend/package.json", import.meta.url))("vue");
  const scope = vue.effectScope(), events = [], signals = [], photos = [];
  const source = read("frontend/src/modules/mobile/MobileScanButton.vue");
  const script = source.split('<script setup lang="ts">')[1].split("</script>")[0].replace(/^import .*$/gm,"");
  const props = vue.reactive({disabled:false});
  let live = 0, clicks = 0;
  const env = {
    ref:vue.ref, shallowRef:vue.shallowRef, computed:vue.computed, watch:vue.watch, nextTick:vue.nextTick,
    defineProps:()=>props, defineEmits:()=> (...event)=>events.push(event), onBeforeUnmount(){},
    document:new EventTarget(), window:new EventTarget(), isDeliveryEntryAccessible:()=>true,
    useSessionStore:()=>({masterDataSessionKey:vue.ref("S"),accountSetId:vue.ref("A"),hasPermission:()=>true}),
    mobileRights, mobileScope:()=>"scope", dialogDismiss:()=>({}), canStream:()=>true,
    showLayer(){throw Error("showModal failed")},
    createScanner(signal){
      signals.push(signal);
      return {live:async()=>live++,photo:async file=>{ photos.push(file.name); return null; }};
    }
  };
  t.after(()=>scope.stop());
  const d=scope.run(()=>Function(...Object.keys(env),stripTypeScriptTypes(script)+
    ";return {open,dialog,preview,camera,owner,photograph,selected}")(...Object.values(env)));
  d.preview.value={};
  scope.run(()=>vue.watch(d.owner, owner=>{ d.dialog.value=owner ? {} : undefined; }));
  d.open();
  await vue.nextTick();
  assert.ok(signals[0].aborted && !d.owner.value);
  assert.equal(live,0);
  assert.deepEqual(events.at(-1),["notice","无法打开扫码窗口，请重试"]);
  assert.match(source,/@pointerdown\.capture="dismiss.pointerdown"/);
  const input = d.camera.value = {value:"image.jpg",files:[{name:"image.jpg"}],click(){ assert.equal(this.value,""); clicks++; }};
  for (const disabled of [false,true,false]) {
    props.disabled=false;
    d.photograph();
    input.value="image.jpg";
    props.disabled=disabled;
    await d.selected();
    assert.equal(input.value,"");
  }
  assert.equal(clicks,3);
  assert.deepEqual(photos,["image.jpg","image.jpg"]);
});
