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
const wechat = "https://u.wechat.com/xxx";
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
  assert.equal(decodeQr(pixels(wechat,42)),wechat); // above the old 1280² limit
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
      wechat, "https://example.org/"+ticket, "javascript:alert(1)"]) {
    assert.equal(route(invalid), "未识别的业务二维码，请对准 ERP 单据或跟车码");
  }
  assert.deepEqual(calls,[ticket]);
});

function globals(t) {
  const descriptors = new Map();
  function override(key, value) {
    if (!descriptors.has(key)) descriptors.set(key,Object.getOwnPropertyDescriptor(globalThis,key));
    Object.defineProperty(globalThis,key,{value, configurable:true});
  }
  t.after(() => {
    for (const [key,descriptor] of descriptors) {
      if (descriptor) Object.defineProperty(globalThis,key,descriptor);
      else delete globalThis[key];
    }
  });
  return override;
}

test("closing during camera permission stops every late track without attaching video", async t => {
  const override = globals(t);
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

const vue = createRequire(new URL("../../frontend/package.json", import.meta.url))("vue");

function scanButton(t, overrides = {}) {
  const scope = vue.effectScope(), events = [];
  const source = read("frontend/src/modules/mobile/MobileScanButton.vue");
  const script = source.split('<script setup lang="ts">')[1].split("</script>")[0].replace(/^import .*$/gm,"");
  const props = vue.reactive({disabled:false});
  let dispose;
  const env = {
    ref:vue.ref, shallowRef:vue.shallowRef, computed:vue.computed, watch:vue.watch, nextTick:vue.nextTick,
    defineProps:()=>props, defineEmits:()=> (...event)=>events.push(event), onBeforeUnmount(fn){ dispose=fn; },
    onMounted:fn=>fn(), sessionStorage:{getItem:()=>null,setItem(){},removeItem(){}},
    document:new EventTarget(), window:new EventTarget(), isDeliveryEntryAccessible:()=>true,
    useSessionStore:()=>({masterDataSessionKey:vue.ref("S"),accountSetId:vue.ref("A"),hasPermission:()=>true}),
    mobileRights, routeMobileQr, mobileScope:(user,account,rights)=>JSON.stringify([user,account,rights]), dialogDismiss:()=>({}), canStream:()=>true,
    showLayer(){throw Error("showModal failed")},
    ...overrides
  };
  t.after(()=>{ dispose(); scope.stop(); });
  const d=scope.run(()=>Function(...Object.keys(env),stripTypeScriptTypes(script)+
    ";return {open,dialog,preview,camera,owner,photograph,selected,processing,cancel}")(...Object.values(env)));
  d.preview.value={};
  scope.run(()=>vue.watch(d.owner, owner=>{ d.dialog.value=owner ? {} : undefined; }));
  return { d, env, events, source, props };
}

test("scan dialog failure aborts before live capture and same-name photographs can be reselected", async t => {
  let live = 0, clicks = 0;
  const photos = [];
  const {d,events,source,props} = scanButton(t, {
    createScanner:()=>({live:async()=>live++,photo:async file=>{photos.push(file.name); return ticket;}})
  });
  d.open();
  const signal = d.owner.value.signal;
  await vue.nextTick();
  assert.ok(signal.aborted && !d.owner.value);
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
    assert.deepEqual(events.at(-1),disabled ? ["notice","当前无法签收，请稍后重新扫码"] : ["receive",ticket]);
  }
  assert.equal(clicks,3);
  assert.deepEqual(photos,["image.jpg","image.jpg","image.jpg"]);
});

test("Android camera return and background scope changes preserve the file and pending decode", async t => {
  const photo = Promise.withResolvers(), calls = [];
  const receive = vue.ref(true);
  const {d,env,events,source} = scanButton(t, {
    useSessionStore:()=>({masterDataSessionKey:{value:"S"},accountSetId:{value:"A"},hasPermission:()=>receive.value}),
    canStream:()=>false, showLayer:()=>()=>{},
    createScanner:signal=>({photo(file){ calls.push([signal,file.name]); return photo.promise; }})
  });
  const input = d.camera.value = {click(){}, onchange:d.selected, files:[{name:"android.jpg"}]};
  const hide = () => {
    env.document.hidden=true;
    env.window.dispatchEvent(new Event("pagehide"));
    env.document.dispatchEvent(new Event("visibilitychange"));
  };
  d.open();
  hide();
  const pending = input.onchange();
  await vue.nextTick();
  assert.equal(d.processing.value,true);
  assert.match(source,/v-if="processing" role="status">正在识别二维码…/);
  hide();
  receive.value=false;
  assert.equal(calls.length,1);
  assert.equal(calls[0][1],"android.jpg");
  assert.equal(calls[0][0].aborted,false);
  photo.resolve(wechat);
  await pending;
  assert.deepEqual(events.at(-1),["notice","未识别的业务二维码，请对准 ERP 单据或跟车码"]);
  assert.equal(d.processing.value,false);
});

test("only live capture stops on hide, stale photo completion cannot dispatch a ticket", async t => {
  const photo = Promise.withResolvers();
  const {d,env,events} = scanButton(t, {
    showLayer:()=>()=>{}, createScanner:()=>({live:async()=>{},photo:()=>photo.promise})
  });
  for (const cause of ["visibilitychange","pagehide"]) {
    d.open();
    await vue.nextTick();
    const signal = d.owner.value.signal;
    env.document.hidden=true;
    (cause==="pagehide" ? env.window : env.document).dispatchEvent(new Event(cause));
    assert.ok(signal.aborted);
  }
  d.camera.value={click(){},files:[{}]};
  d.photograph();
  const pending=d.selected();
  d.cancel();
  photo.resolve(ticket);
  await pending;
  assert.deepEqual(events.at(-1),["notice","已取消扫码"]);
  assert.ok(!events.some(([key])=>key==="receive"));
});

test("a blurry image and a decoder exception each produce a visible Chinese notice", async t => {
  const {d,events} = scanButton(t, {
    showLayer:()=>()=>{}, createScanner:()=>({photo:async file=>{if(file.fail) throw Error("internal"); return null;}})
  });
  for (const fail of [false,true]) {
    d.camera.value={click(){}, files:[{fail}]};
    d.photograph();
    await d.selected();
    assert.deepEqual(events.at(-1),["notice",fail ? "二维码识别出错，请重新拍照或更换浏览器重试" :
      "未在照片中识别到清晰二维码，请靠近对焦后重拍"]);
  }
});

test("12 MP photo uses three full frames and centered crops, then re-reads transferred pixels on worker failure", async t => {
  const override=globals(t), frames=[], stops=[], closes=[];
  override("window",{setTimeout});
  override("createImageBitmap",async()=>({width:4000,height:3000,close:()=>closes.push(1)}));
  override("document",{createElement:()=>({getContext:()=>({
    drawImage(_, ...args){
      frames.push(args);
      if (args[6]===600) {
        assert.equal(this.imageSmoothingEnabled,true);
        assert.equal(this.imageSmoothingQuality,"high");
      }
    },
    getImageData(){return pixels(wechat,5);}
  })})});
  override("Worker",class {
    postMessage(image, transfer) {
      structuredClone(image,{transfer});
      if (frames.length<5) this.onmessage({data:null});
      else this.onerror(new Error("worker failed"));
    }
    terminate(){stops.push(1);}
  });
  const controller=new AbortController();
  try {
    assert.equal(await createScanner(controller.signal).photo({}),wechat);
    assert.deepEqual(frames,[
      [0,0,4000,3000,0,0,1600,1200], [0,0,4000,3000,0,0,960,720],
      [0,0,4000,3000,0,0,600,450], [700,525,2600,1950,0,0,1280,960], [1200,900,1600,1200,0,0,1280,960]
    ]);
  } finally { controller.abort(); }
  assert.equal(stops.length,1);
  assert.equal(closes.length,1);
});

test("worker timeout or blocked constructor falls back to main thread and releases object URLs", async t => {
  const override=globals(t), urls=[], revoked=[];
  override("createImageBitmap",undefined);
  override("URL",class extends URL {
    static createObjectURL(){const url="blob:"+urls.length; urls.push(url); return url;}
    static revokeObjectURL(url){revoked.push(url);}
  });
  override("Image",class { naturalWidth=800; naturalHeight=600; async decode(){} removeAttribute(){} });
  let stalled=false;
  override("window",{setTimeout:(fn,ms)=>setTimeout(fn,stalled && ms===5000 ? 0 : ms)});
  override("document",{createElement:()=>({getContext:()=>({drawImage(){},getImageData:()=>pixels(ticket,4)})})});
  let terminated=0;
  for (const blocked of [false,true]) {
    override("Worker",class {
      constructor(){if (blocked) throw Error("blocked");}
      postMessage(){stalled=true;}
      terminate(){stalled=false; terminated++;}
    });
    const controller=new AbortController();
    try { assert.equal(await createScanner(controller.signal).photo({}),ticket); }
    finally { controller.abort(); }
  }
  assert.equal(terminated,1);
  assert.equal(urls.length,2);
  assert.deepEqual(revoked,urls);
});

test("a bitmap arriving after cancellation is closed exactly once",async t=>{
  const override=globals(t), pending=Promise.withResolvers();
  override("window",{setTimeout});
  override("document",{createElement:()=>({getContext:()=>({})})});
  override("createImageBitmap",()=>pending.promise);
  const controller=new AbortController();
  const job=createScanner(controller.signal).photo({});
  await Promise.resolve();
  controller.abort();
  await assert.rejects(job,{name:"AbortError"});
  let closed=0;
  pending.resolve({close:()=>closed++});
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(closed,1);
});

test("reload during camera capture reports a retry once and stores no photo or ticket", t=>{
  const storage=new Map();
  const sessionStorage={setItem:(key,value)=>storage.set(key,value), getItem:key=>storage.get(key),
    removeItem:key=>storage.delete(key)};
  const {d}=scanButton(t,{sessionStorage});
  d.camera.value={click(){}};
  d.photograph();
  assert.equal(storage.size,1);
  assert.match([...storage.values()][0],/^\d+$/);
  assert.deepEqual(scanButton(t,{sessionStorage}).events,[["notice","拍照期间页面已重新加载，请重新点击扫一扫拍照"]]);
  assert.equal(storage.size,0);
});

test("mobile result survives a scope refresh and only expires after returning to the foreground", t=>{
  const workspace=read("frontend/src/modules/mobile/MobileWorkspace.vue");
  const src=workspace.slice(workspace.indexOf("const scanNotice"),workspace.indexOf("const entries"));
  const scope=vue.effectScope(), document=new EventTarget();
  t.mock.timers.enable({apis:["setTimeout"]});
  const env={ref:vue.ref,watch:vue.watch,onBeforeUnmount:vue.onScopeDispose,
    window:{setTimeout,clearTimeout}, document, page:vue.ref("home"),scope:vue.ref("before"),locked:vue.ref(false)};
  const d=scope.run(()=>Function(...Object.keys(env),stripTypeScriptTypes(src)+
    ";return {scanNotice,showScanNotice,initialTicket}")(...Object.values(env)));
  t.after(()=>scope.stop());
  d.initialTicket.value=ticket;
  document.hidden=true;
  d.showScanNotice("识别结果");
  env.scope.value="after";
  assert.equal(d.initialTicket.value,"");
  t.mock.timers.tick(15000);
  assert.equal(d.scanNotice.value,"识别结果");
  document.hidden=false;
  document.dispatchEvent(new Event("visibilitychange"));
  t.mock.timers.tick(6500);
  assert.equal(d.scanNotice.value,"");
  const styles=read("frontend/src/modules/mobile/mobile.css");
  assert.match(styles,/\.mw-scan-notice \{[^}]*position:fixed;[^}]*z-index:950;/);
  assert.match(styles,/\.mw \.mw-shop \.handheld \{[^}]*z-index:auto;/);
  assert.match(workspace,/@scan-notice="showScanNotice"/);
  assert.match(workspace,/<ModalClose inline @close="showScanNotice/);
  assert.match(read("frontend/src/modules/inventory/plant-transfer-core/ReceiveDesk.vue"),/@scan-notice="emit\('scanNotice'/);
  assert.match(read("frontend/src/modules/inventory/plant-transfer-core/MobileTransferReceiveView.vue"),/@notice="scanNotice"/);
});

test("iOS accepts camera images and falls back on bitmap throw or rejection without leaking URLs",async t=>{
  assert.match(read("frontend/src/modules/mobile/MobileScanButton.vue"),/accept="image\/\*" capture="environment"/);
  const override=globals(t), revoked=[], drawn=[];
  override("window",{setTimeout});
  override("Worker",undefined);
  override("URL",class extends URL {
    static createObjectURL(file){return "blob:"+file.name;}
    static revokeObjectURL(url){revoked.push(url);}
  });
  override("Image",class {
    naturalWidth=4000; naturalHeight=3000;
    async decode(){ if(this.src==="blob:bad") throw Error("invalid photo"); }
    removeAttribute(){}
  });
  override("document",{createElement:()=>({getContext:()=>({
    drawImage(img){drawn.push(img.src);},getImageData:()=>pixels(wechat,4)
  })})});
  override("createImageBitmap",file=>{
    if (file.name==="sync") throw Error("unsupported");
    return Promise.reject(Error("unsupported format"));
  });
  for (const name of ["sync","async","bad"]) {
    const controller=new AbortController();
    try {
      const result=createScanner(controller.signal).photo({name});
      if (name==="bad") await assert.rejects(result,/invalid photo/);
      else assert.equal(await result,wechat);
    } finally { controller.abort(); }
  }
  assert.deepEqual(drawn,["blob:sync","blob:async"]);
  assert.deepEqual(revoked,[...drawn,"blob:bad"]);
});

test("receive notice clears the scan form and reserves the safe-area return bar", () => {
  const css = read("frontend/src/modules/mobile/mobile.css");
  assert.match(css, /\.mw-scan-notice\s*\{[^}]*top:\s*calc\(var\(--mw-bar-height\) \+ 10px\)/);
  assert.match(css, /\.mw\[data-page="receive"\] \.mw-scan-notice\s*\{\s*top:\s*auto;\s*bottom:\s*calc\(57px \+ var\(--mw-bottom\) \+ 10px\)/);
});

test("deactivating a retained receive tab invalidates the picker and pending decode across reactivation", async t => {
  const storage = new Map(), pending = Promise.withResolvers();
  let decodes = 0;
  const {d,props,events,source} = scanButton(t, {
    canStream:()=>false, showLayer:()=>()=>{},
    sessionStorage:{getItem:key=>storage.get(key),setItem:(key,value)=>storage.set(key,value),removeItem:key=>storage.delete(key)},
    createScanner:()=>({photo(){ decodes++; return pending.promise; }})
  });
  assert.match(source,/active:\s*\{\s*type:\s*Boolean,\s*default:\s*true/);
  assert.match(read("frontend/src/modules/inventory/plant-transfer-core/MobileTransferReceiveView.vue"),
    /<MobileScanButton\b[^>]*:active="props.active"/);
  props.active=true;
  d.camera.value={click(){},files:[{}]};
  d.open();
  const messages=events.length;
  assert.equal(storage.size,1);
  props.active=false;
  assert.equal(storage.size,0);
  d.open();
  d.cancel();
  props.active=true;
  await d.selected();
  assert.equal(decodes,0);
  assert.equal(events.length,messages);

  const oldInput=d.camera.value;
  d.camera.value={click(){},files:[{}]};
  d.open();
  await d.selected({currentTarget:oldInput});
  assert.equal(decodes,0);
  const decoding=d.selected();
  const signal=d.owner.value.signal, count=events.length;
  await vue.nextTick();
  props.active=false;
  assert.ok(signal.aborted && !d.owner.value && !d.processing.value);
  props.active=true;
  pending.resolve(ticket);
  await decoding;
  assert.equal(events.length,count);
  assert.equal(decodes,1);
});

test("disabling or leaving the receive view closes the fallback and blocks taking a photo", async t => {
  let clicks=0;
  const {d,props,source} = scanButton(t,{
    showLayer:()=>()=>{}, createScanner:()=>({live:async(_target,_found,fail)=>fail()})
  });
  assert.match(source,/<button\b[^>]*:disabled="props.disabled"[^>]*>拍照识码<\/button>/);
  d.camera.value={click(){clicks++;}};
  for (const state of [{disabled:true},{active:false}]) {
    props.active=true;
    props.disabled=false;
    d.open();
    await vue.nextTick();
    assert.ok(d.owner.value?.signal.aborted);
    Object.assign(props,state);
    assert.equal(d.owner.value,undefined);
    d.photograph();
    assert.equal(clicks,0);
  }
});

test("WebView without AbortSignal.reason rejects a pending play deadline with AbortError", async t => {
  const override=globals(t), signal=new EventTarget(), playing=Promise.withResolvers();
  override("window",{setTimeout});
  override("document",{createElement:()=>({getContext:()=>({})})});
  override("navigator",{mediaDevices:{getUserMedia:async()=>({getVideoTracks:()=>[],getTracks:()=>[]})}});
  const target={play(){playing.resolve();return new Promise(()=>{});}};
  const job=createScanner(signal).live(target,assert.fail,assert.fail);
  await playing.promise;
  signal.aborted=true;
  signal.dispatchEvent(new Event("abort"));
  await assert.rejects(job,{name:"AbortError",message:"已取消扫码"});
  assert.equal(target.srcObject,null);
});
