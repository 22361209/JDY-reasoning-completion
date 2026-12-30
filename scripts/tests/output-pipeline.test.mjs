import assert from "node:assert/strict"
import test from "node:test"
import { createRequire, stripTypeScriptTypes } from "node:module"
import { mkdtempSync, readFileSync, rmSync } from "node:fs"
import { execFileSync } from "node:child_process"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { anchor, checkHistory, checkOutput, outputInventory } from "../output-contract.mjs"
import { outputFixture } from "./output-fixture.mjs"
import { formatOutputFilename, parseContentDispositionFilename, sanitizeOutputFilename } from "../../frontend/src/services/outputPipeline.ts"
import { bindAccountZone } from "../../frontend/src/shared/ui-constitution/dateFormat.ts"

test("全站输出零例外，下载、打印与文件名三项锁零",()=>{
  checkHistory()
  assert.deepEqual(outputInventory(),[])
})

test("基线只追踪目标路径，兼容从锚点或更早分叉的合并，不接受伪根、丢失父级或先升后降",()=>{
  const path="scripts/output-baseline.json"
  const root=readFileSync(new URL("../output-baseline.json",import.meta.url),"utf8")
  const first="bbc7d1f089ca9c5e7432ddcd588b47bf127cead7"
  const tree=first+"\nb "+first+"\nc "+first+"\nd b c"
  // A side branch without this path disappears after --simplify-merges.
  const fake=(lines=tree,patch={},shallow=false)=>(cmd,...args)=>{
    if (cmd==="rev-parse") return String(shallow)
    if (cmd==="merge-base") {
      assert.deepEqual(args.slice(0,2),["--is-ancestor",anchor])
      assert.ok([first,"HEAD"].includes(args[2]))
    }
    if (cmd==="rev-list") {
      assert.deepEqual(args,["--full-history","--simplify-merges","--reverse","--topo-order","--parents","HEAD","--",path])
      return lines
    }
    if (cmd==="show") {
      const commit=args[0].split(":")[0]
      assert.ok([first,"b","c","d","HEAD"].includes(commit),"不得读取无关提交")
      return patch[commit] ?? root
    }
  }
  checkHistory(fake())
  checkHistory(fake(first))
  assert.throws(()=>checkHistory(fake(tree,{},true)),/fetch-depth/)
  assert.throws(()=>checkHistory(fake("b")),/根提交/)
  assert.throws(()=>checkHistory(fake(tree,{[first]:root+" "})),/根快照/)
  assert.throws(()=>checkHistory(fake(tree.replace("d b c","d b unknown"))),/父提交/)
  for (const key of Object.keys(JSON.parse(root))) {
    const bad=JSON.stringify({...JSON.parse(root),[key]:1})
    assert.throws(()=>checkHistory(fake(tree,{c:bad})),/父提交/)
    assert.throws(()=>checkHistory(fake(),bad),/父提交/)
  }
  assert.throws(()=>checkHistory(fake(),"{}"))
})

test("真实 Git 路径历史会省略早于锚点、从锚点分叉的无关父级与后继普通提交",t=>{
  const dir=mkdtempSync(join(tmpdir(),"output-history-"))
  t.after(()=>rmSync(dir,{recursive:true,force:true}))
  const env=Object.fromEntries(Object.entries(process.env).filter(([key])=>!key.startsWith("GIT_")))
  const git=(args,input)=>execFileSync("git",args,{cwd:dir,env,input,encoding:"utf8"})
  git(["init","--quiet","--bare","--initial-branch=fixture"])
  const path="scripts/output-baseline.json"
  const root=readFileSync(new URL("../output-baseline.json",import.meta.url),"utf8")
  const commit=(branch,id,parent,merge,file="unrelated"+id,data="ok")=>[
    "commit refs/heads/"+branch,"mark :"+id,"committer Fixture <fixture@example.invalid> "+(1700000000+id)+" +0000",
    "data 1","x",...(parent?["from :"+parent]:[]),...(merge?["merge :"+merge]:[]),
    "M 100644 inline "+file,"data "+Buffer.byteLength(data),data,""
  ].join("\n")
  git(["fast-import","--quiet"],[
    commit("fixture",1),commit("fixture",2,1),commit("early",3,1),commit("side",4,2),
    commit("fixture",5,2,null,path,root),commit("fixture",6,5,3),commit("fixture",7,6,4),
    commit("fixture",8,7)
  ].join("\n"))
  const first="bbc7d1f089ca9c5e7432ddcd588b47bf127cead7"
  const [localAnchor,localFirst]=git(["rev-parse","HEAD~4","HEAD~3"]).trim().split("\n")
  const seen=[]
  checkHistory((...args)=>{
    if (args[0]==="show") seen.push(args[1].split(":")[0])
    return git(args.map(arg=>arg.replace(anchor,localAnchor).replace(first,localFirst))).replaceAll(localFirst,first)
  },root)
  assert.deepEqual(seen,[first,"HEAD"])
})

test("词法隔离注释、预览与原附件，识别脚本和模板中的拼装下载",()=>{
  const scan=(code,file="page.ts")=>checkOutput(file,code).map(h=>h.rule)
  for (const expression of [
    'URL.createObjectURL(blob)','window.URL.createObjectURL(blob)','globalThis.URL["createObjectURL"](blob)',
    'const {createObjectURL:make}=URL;make(b)','a.download="x"','a["download"]=name',
    'a.setAttribute("download",x)','document.createElement("a").click()','const k="download";a[k]=name'
  ]) assert.ok(scan(expression).includes("raw-blob-download"),expression)
  for (const expression of [
    "window.print()", "globalThis.print()", "self.print()", "document.defaultView.print()", "print()",
    "const win=window; const fn=win.print;fn()", "const {print:p}=self;p()", "window?.['print']?.()",
    "const {defaultView:{print:go}}=document;go()", "const {print}=window;print.call(window)",
    'const f=window["pr"+"int"].bind(window); f()', "const w=frame.contentWindow;w.print()"
  ]) assert.ok(scan(expression).includes("raw-window-print"),expression)
  for (const expression of [
    'downloadBlob(blob,"BOM展开.csv")','saveAs(b,".xlsx")','exportRows("report-export.csv")',
    'const send=downloadBlob;send(blob,".pdf")','download(b,flag?"x.zip":name)',
    'const file="单据.xlsx"; downloadFile(file)', 'runOutputTransfer({filename:"a.csv"})'
  ]) assert.ok(scan(expression).includes("raw-export-filename"),expression)
  assert.deepEqual(scan('<template><a :download="file.name" @click="go()">保存</a></template><script setup>const go=window.print</script>',"x.vue"),
    ["raw-blob-download","raw-window-print"])
  assert.deepEqual(scan('// window.print()\nconst note="URL.createObjectURL(blob)"; /* print() */ const image=/* image-preview */ URL.createObjectURL(b);URL.revokeObjectURL(image)',"modules/mobile/qrScanner.ts"),[])
  assert.deepEqual(scan('downloadBlob(b,file.name);downloadBlob(b,formatOutputFilename(o));downloadBlob(b,parseContentDispositionFilename(h));api.print()'),[])
  assert.deepEqual(scan("window.print()","services/outputPipeline.ts"),[])
})

test("独立脚本和 Vue 模板均检查两段常量拼接的计算属性及嵌套窗口",()=>{
  for (const [setup,action,expected] of [
    ['const k="pr",s="int";','window[k+s]()',["raw-window-print"]],
    ['const k="down",s="load";','a[k+s]=name',["raw-blob-download"]],
    ['const k="fo",s="cus";','window[k+s]()',[]],
    ['const k="ti",s="tle";','a[k+s]=name',[]]
  ]) {
    assert.deepEqual(checkOutput("x.ts",setup+action).map(h=>h.rule),expected,action)
    const vue=`<script setup>${setup}</script><template><button @click="${action}"/></template>`
    assert.deepEqual(checkOutput("x.vue",vue).map(h=>h.rule),expected,vue)
  }
  assert.deepEqual(checkOutput("x.ts","window.frames[0].window.print()").map(h=>h.rule),["raw-window-print"])
  assert.deepEqual(checkOutput("x.ts","window.frames[0].window.focus()"),[])
})

test("仅静态普通导航可豁免，服务端导出、附件和动态路径均拦截",()=>{
  const scan=href=>checkOutput("x.ts",`const a=document.createElement("a");a.href=${href};a.click()`).map(h=>h.rule)
  for (const href of [
    '"/api/orders/export.csv"','`/api/${id}/print.pdf`','"https://cdn.example.com/report.xlsx"',
    '"/api/orders"','"/files/export"','"/reports/print?x"','"/files/order-download#x"','"/file.PDF?q"',
    '"//cdn.example.com/help"','`/help/${id}`','"/"+"help"'
  ]) assert.deepEqual(scan(href),["raw-blob-download"],href)
  for (const href of ['"/help"','`/help`','"https://example.com/help"']) assert.deepEqual(scan(href),[],href)
})

test("静态导航检查完整路径、查询参数名和值及片段",()=>{
  const scan=href=>checkOutput("x.ts",`const a=document.createElement("a");a.href=${JSON.stringify(href)};a.click()`).map(h=>h.rule)
  for (const href of [
    "https://example.com/api/orders","/reports?action=export","/files?download=1",
    "/v1/api/orders","/files?q=ok&q=report.xlsx","/files?file.pdf=1","/files?op=%70rint",
    "/help#print","/help#docs/order.pdf","/report.csv/view","https://["
  ]) assert.deepEqual(scan(href),["raw-blob-download"],href)
  for (const href of ["/help","/help?q=printer#manual"]) assert.deepEqual(scan(href),[],href)
})

test("仅九个文件的十三处预览可豁免，普通导航不计下载",()=>{
  const preview="/* image-preview */ URL.createObjectURL(b);"
  const scan=(src,file="x.ts")=>checkOutput(file,src).map(x=>x.rule)
  assert.deepEqual(scan('const k="pr"; window[k+"int"]()'),["raw-window-print"])
  assert.deepEqual(scan('const k="down"; a[k+"load"]=name'),["raw-blob-download"])
  assert.deepEqual(scan('const a=document.createElement("a");a.href="/help";a.click()'),[])
  assert.deepEqual(scan('const k="pr";window[`${k}int`]()'),["raw-window-print"])
  assert.deepEqual(scan('<script setup>const k="pr"</script><template><button @click="window[k+\'int\']()"/></template>',"x.vue"),["raw-window-print"])
  assert.deepEqual(scan("self.window.globalThis.print()"),["raw-window-print"])
  assert.deepEqual(scan('Object.assign(document.createElement("a"),{href:url}).click()'),["raw-blob-download"])
  assert.deepEqual(scan('Object.assign(a,ok ? (show && {download}) : {})'),["raw-blob-download"])
  assert.deepEqual(scan(preview),["raw-blob-download"])
  assert.deepEqual(scan(preview.repeat(2),"modules/mobile/qrScanner.ts"),["raw-blob-download"])
  assert.deepEqual(scan("<script>"+preview.repeat(3)+"</script>","modules/production/welding-sop-core/WeldingDesk.vue"),["raw-blob-download"])
  for(const creator of ['document.createElement("a")','document.createElementNS(ns,"a")',
    'document.createElement.call(document,"a")','document.createElement.apply(document,["a"])']) {
    const setup="const a="+creator+";a.href=url;"
    assert.deepEqual(scan(setup+"document.body.append(a)"),[])
    assert.ok(scan(setup+"a.click()").includes("raw-blob-download"),creator)
  }
  for(const expr of ['const k="down"+"load";a[k]=file','Object.assign(a,{download})',
    'const attrs={download:file};Object.assign(a,attrs)','a.setAttribute.call(a,"download","x")',
    'a.setAttribute.apply(a,["download","x"])']) assert.ok(scan(expr).includes("raw-blob-download"),expr)
  for(const expr of ['const k="pr"+"int";window[k]()','window.frames[0].print()','top.print()','parent.print()'])
    assert.ok(scan(expr).includes("raw-window-print"),expr)
  for(const handler of ["window.print","go"]) assert.deepEqual(scan(
    '<script setup>const go=window.print</script><template><button @click="'+handler+'"/></template>',"x.vue"),["raw-window-print"])
  for(const expr of ['downloadBlob(b,"openapi.json")','exportRows("20261230.csv")','saveAs(b,"x.htm")',
    'runOutputTransfer({filename:"x.html"})','runOutputTransfer({originalName:"x.json"})','const opts={title:"x.csv"};runOutputTransfer(opts)'])
    assert.ok(scan(expr).includes("raw-export-filename"),expr)
  assert.deepEqual(scan('<template><a v-bind="{download: \'report.csv\',href:url}"/></template>',"x.vue"),["raw-blob-download"])
  assert.deepEqual(scan('<script setup>const file="report.csv"</script><template><a @click="exportRows(file)"/></template>',"x.vue"),["raw-export-filename"])
  assert.deepEqual(scan('<template><a v-bind="{href:url}" @click="router.print"/></template>',"x.vue"),[])
  assert.deepEqual(scan('Object.assign(a,{href});a.setAttribute.call(a,"title","download");runOutputTransfer({url:"/openapi.json",title:"文档",ext:"json"})'),[])
})

test("扩展名优先、错误转义回退、路径和控制字符过滤、账套跨日与原名",()=>{
  const parse=parseContentDispositionFilename
  assert.equal(parse("attachment; filename=a.csv; FILENAME*=utf-8'zh'%E6%B8%85%E5%8D%95.csv"),"清单.csv")
  assert.equal(parse('inline; filename="a;b.pdf"; filename*=UTF-8\'\'%GG'),"a;b.pdf")
  assert.equal(parse('attachment; name="a;filename=bad"; filename=plain.pdf'),"plain.pdf")
  assert.equal(parse(null),"")
  const safe=sanitizeOutputFilename('  ../..\\test:\x00\r\n*?"<>|.pdf.  ')
  assert.doesNotMatch(safe,/\.\.|[\\/:*?"<>|\x00-\x1f]|[. ]$/)
  const reserved=sanitizeOutputFilename("CONCERT."+"x".repeat(196))
  assert.equal(reserved,"_CO."+"x".repeat(196))
  assert.equal(sanitizeOutputFilename("NUL.pdf"),"_NUL.pdf")
  assert.equal(sanitizeOutputFilename("Invoice_Acme_Co., Ltd..pdf"),"Invoice_Acme_Co., Ltd.pdf")
  assert.equal(sanitizeOutputFilename("报价单..xlsx"),"报价单.xlsx")
  const now=new Date("2026-12-29T16:30:00Z")
  const base={now,ext:"csv",title:"采购订单执行跟踪"}
  assert.equal(formatOutputFilename({...base,disposition:"attachment; filename=po-export.csv"}),"采购订单执行跟踪_20261230-0030.csv")
  assert.equal(formatOutputFilename({...base,title:"销售订单",billNo:"SO001",ext:"pdf"}),"销售订单_SO001_20261230.pdf")
  assert.equal(formatOutputFilename({...base,disposition:'attachment; filename="客户清单.csv"'}),"客户清单.csv")
  assert.equal(formatOutputFilename({...base,originalName:"原始 文件.png"}),"原始 文件.png")
  const billNo="SO"+"9".repeat(64)
  const long=formatOutputFilename({...base,title:"订单😀".repeat(50),billNo})
  assert.ok(long.endsWith("_"+billNo+"_20261230.csv"))
  assert.ok(Buffer.byteLength(long)<=200 && Buffer.byteLength(long)>196)
  assert.equal(sanitizeOutputFilename(long),long)
  assert.equal(sanitizeOutputFilename("订单😀".repeat(50)+"_"+billNo+"_20261230.csv"),long)
  bindAccountZone(()=>"America/New_York")
  try { assert.equal(formatOutputFilename(base),"采购订单执行跟踪_20261229-1130.csv") }
  finally { bindAccountZone(()=>"Asia/Shanghai") }
})

test("下载保留原始 Blob，点击后延迟 60 秒回收，失败也回收",()=>{
  for (const fail of [true,false]) {
    let release,removed=0
    const urls=[]
    const link={click(){if(fail)throw Error()},remove(){removed++}}
    const fixture=outputFixture({document:{body:{appendChild(){}},createElement:()=>link},URL:{createObjectURL:()=>"blob:fixture"}})
    assert.equal(fixture.downloadBlob(new Blob(),"附件:原件.png",{schedule:(fn,ms)=>{assert.equal(ms,60000);release=fn},revoke:url=>urls.push(url)}),!fail)
    assert.equal(removed,1)
    assert.equal(link.download,"附件_原件.png")
    assert.equal(urls.length,0)
    release()
    assert.deepEqual(urls,["blob:fixture"])
    assert.match(fixture.notices[0],fail?/下载启动失败/:/^已开始下载：附件_原件.png$/)
  }
})

const base={title:"清单",ext:"csv",url:"/api/test",mode:"blob"}
test("账套和身份在请求前后检查，支持防重、字节顺序标记和打印次数",async()=>{
  const session={accountSetId:{value:"A"},masterDataSessionKey:{value:"U"}}
  const calls=[]
  const fixture=outputFixture({useSessionStore:()=>session,fetch:async(url,init)=>{
    calls.push([url,init])
    return new Response("\ufeff数据",{headers:{"X-Print-Count":"3"}})
  }})
  await fixture.runOutputTransfer({...base,account:"B"})
  assert.equal(calls.length,0)
  const result=await fixture.runOutputTransfer({...base,csvBom:true,requestId:"x"})
  assert.equal(result.printCount,3)
  assert.equal(calls[0][0],"/api/test?requestId=x")
  assert.equal(calls[0][1].headers.get("X-Account-Set-Id"),"A")
  assert.deepEqual(Buffer.from(await result.blob.arrayBuffer()),Buffer.from("\ufeff数据"))
  const pending=fixture.runOutputTransfer(base)
  session.masterDataSessionKey.value="other"
  assert.equal((await pending).blob,null)
  session.masterDataSessionKey.value=""
  await fixture.runOutputTransfer(base)
  assert.equal(calls.length,2)
  assert.match(fixture.notices.at(-1),/登录已失效/)
})

test("403 刷新权限，业务冲突、繁忙、网络和取消互不混淆",async()=>{
  for (const [status,pattern] of [[401,/登录已失效/],[403,/无权执行/],[409,/已结案/],[429,/繁忙/],[503,/暂时不可用/],[0,/网络异常/]]) {
    const window=new EventTarget()
    let refresh=0
    window.addEventListener("partner-permission-refresh",()=>refresh++)
    const fixture=outputFixture({window,fetch:async()=>{
      if (!status) throw TypeError()
      return Response.json({message:"已结案"},{status})
    }})
    await fixture.runOutputTransfer(base)
    assert.match(fixture.notices[0],pattern)
    assert.equal(refresh,Number(status===403))
  }
  const aborted=outputFixture({fetch:()=>Promise.reject(new DOMException("","AbortError"))})
  await aborted.runOutputTransfer(base)
  assert.deepEqual(aborted.notices,[])
  const blocked=outputFixture({window:{open:()=>null},fetch:assert.fail})
  await blocked.runOutputTransfer({...base,mode:"openInTab"})
  assert.match(blocked.notices[0],/拦截/)
})

test("仅允许白名单预览，取消、类型不匹配或传输失败仍保留本单打印次数",async()=>{
  for (const mime of ["text/html","image/svg+xml","application/pdf;fake=true","image/png","application/pdf","image/jpeg","image/webp",""]) {
    for (const expectedMime of [undefined,"application/pdf"]) {
      let closed=0,opened=0
      const fixture=outputFixture({
        window:{open:()=>({close(){closed++},location:{replace(){opened++}}})},
        fetch:async()=>new Response("test",{headers:{"Content-Type":mime,"X-Print-Count":"9"}})
      })
      const result=await fixture.runOutputTransfer({...base,mode:"openInTab",expectedMime})
      const allowed=["image/png","application/pdf","image/jpeg","image/webp"].includes(mime) && (!expectedMime || mime===expectedMime)
      assert.equal(result.ok,allowed)
      assert.equal(closed,Number(!allowed))
      assert.equal(opened,Number(allowed))
      assert.equal(result.printCount,9)
      if (!allowed) assert.match(fixture.notices[0],/类型不一致/)
    }
  }
  for(const state of ["closed","failed","stale"]) {
    let current=true
    const fixture=outputFixture({
      window:{open:()=>({closed:state==="closed",close(){}})},
      fetch:async()=>({ok:true,headers:new Headers({"X-Print-Count":"8"}),blob:async()=>{
        if (state==="failed") throw Error()
        current=state!=="stale"
        return new Blob(["pdf"],{type:"application/pdf"})
      }})
    })
    const result=await fixture.runOutputTransfer({...base,current:()=>current,mode:"openInTab"})
    assert.equal(result.ok,false)
    assert.equal(result.printCount,state==="stale"?undefined:8)
  }
})

test("切账尚未更改 ID 时同步取消，切换失败恢复后旧结果仍不得交付",async()=>{
  const calls=[]
  let closed=0
  const fixture=outputFixture({
    window:{open:()=>({close(){closed++}})},
    fetch:async(_,init)=>{
      const pending=Promise.withResolvers()
      calls.push({signal:init.signal,...pending})
      return pending.promise
    }
  })
  const switching=fixture.fixtureSession.workspaceSwitching
  const task=fixture.useOutputTask()
  const pending=task.run("test",signal=>fixture.runOutputTransfer({...base,mode:"download",signal}))
  const preview=fixture.runOutputTransfer({...base,mode:"openInTab"})
  switching.value=true
  assert.equal(closed,1)
  assert.equal(task.busy.value,false)
  assert.ok(calls.every(call=>call.signal.aborted))
  await task.run("test",assert.fail)
  assert.equal(await fixture.triggerBrowserPrint({title:"切账",current:()=>true}),false)
  assert.equal((await fixture.runOutputTransfer(base)).ok,false)
  assert.equal(calls.length,2)
  switching.value=false
  for (const call of calls) call.resolve(new Response("ok",{headers:{"X-Print-Count":"4"}}))
  assert.equal(await pending,undefined)
  assert.equal((await preview).printCount,undefined)
  assert.deepEqual(fixture.notices,[])
})

test("同页签切单、失权或库存上下文更新立即释放任务键并取消旧请求",async()=>{
  const {watch,ref,reactive}=createRequire(new URL("../../frontend/package.json",import.meta.url))("vue")
  const source=readFileSync("frontend/src/modules/documents/useDocumentModule.ts","utf8")
  const line=source.split("\n").find(l=>l.includes("watch([canOutput,"))
  const canOutput=ref(true), form=reactive({billNo:"A",documentId:"1"}), revision=ref(0)
  const output=outputFixture().useOutputTask()
  const stop=Function("watch","canOutput","form","stockCountContextRevision","output","return "+line.trim())(watch,canOutput,form,revision,output)
  try {
    for (const change of [()=>form.billNo="B",()=>form.documentId="2",()=>revision.value++,()=>canOutput.value=false]) {
      const done=Promise.withResolvers()
      let signal
      const pending=output.run("pdf",s=>{signal=s;return done.promise})
      change()
      assert.ok(signal.aborted)
      assert.equal(output.isBusy("pdf"),false)
      done.resolve(1)
      assert.equal(await pending,undefined)
    }
  } finally { stop() }
})

test("429 仅采用正整数秒，附件登出提示靠右且不触发下载",async()=>{
  for (const delay of ["15","0","-3","1.1","Wed, 21 Oct 2015 07:28:00 GMT"]) {
    const fixture=outputFixture({fetch:async()=>new Response("",{status:429,headers:{"Retry-After":delay}})})
    await fixture.runOutputTransfer(base)
    assert.match(fixture.notices[0],delay==="15"?/15 秒后重试/:/稍后再试/)
  }
  const source=readFileSync("frontend/src/modules/master-data/MasterDataRecordPage.vue","utf8")
  const code=source.slice(source.indexOf("function downloadAttachment("),source.indexOf("function setAttachmentViews("))
  const messages=[]
  const run=Function("captureOutputSession","appFeedback",stripTypeScriptTypes(code)+";return downloadAttachment")
  run(()=>({current:()=>false,identity:""}),{error:(...args)=>messages.push(args)})({})
  assert.match(messages[0][0],/登录已失效/)
  assert.deepEqual(messages[0][1],{position:"right"})
})
