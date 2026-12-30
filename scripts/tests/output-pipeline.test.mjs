import assert from "node:assert/strict"
import test from "node:test"
import { readFileSync } from "node:fs"
import { anchor, checkHistory, checkOutput, outputInventory } from "../output-contract.mjs"
import { outputFixture } from "./output-fixture.mjs"
import { formatOutputFilename, parseContentDispositionFilename, sanitizeOutputFilename } from "../../frontend/src/services/outputPipeline.ts"
import { bindAccountZone } from "../../frontend/src/shared/ui-constitution/dateFormat.ts"

test("全站输出零例外，下载、打印与文件名三项锁零",()=>{
  checkHistory()
  assert.deepEqual(outputInventory(),[])
})

test("基线逐提交核对两个父提交，拒绝浅克隆、缺失父级和先升后降",()=>{
  const root=readFileSync(new URL("../output-baseline.json",import.meta.url),"utf8")
  const tree="a "+anchor+"\nb a\nc a\nd b c"
  const fake=(lines=tree,patch={},shallow=false)=>(cmd,arg)=>{
    if (cmd==="rev-parse") return arg==="HEAD"?"d":String(shallow)
    if (cmd==="rev-list") return lines
    if (cmd==="show") return patch[arg.split(":")[0]] ?? root
  }
  checkHistory(fake())
  assert.throws(()=>checkHistory(fake(tree,{},true)),/fetch-depth/)
  assert.throws(()=>checkHistory(fake(tree.replace("d b c","d b unknown"))),/父提交/)
  for (const key of Object.keys(JSON.parse(root))) {
    const bad=JSON.stringify({...JSON.parse(root),[key]:1})
    assert.throws(()=>checkHistory(fake(tree,{c:bad})),/父提交/)
    assert.throws(()=>checkHistory(fake(),bad),/父提交/)
  }
  assert.throws(()=>checkHistory(fake(),"{}"))
})

test("词法隔离注释、预览与原附件，识别脚本和模板中的拼装下载",()=>{
  const scan=(code,file="page.ts")=>checkOutput(file,code).map(h=>h.rule)
  for (const expression of [
    'URL.createObjectURL(blob)','window.URL.createObjectURL(blob)','globalThis.URL["createObjectURL"](blob)',
    'const {createObjectURL:make}=URL;make(b)','a.download="x"','a["download"]=name',
    'a.setAttribute("download",x)','document.createElement("a")','const k="download";a[k]=name'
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
  assert.deepEqual(scan('// window.print()\nconst note="URL.createObjectURL(blob)"; /* print() */ const image=/* image-preview */ URL.createObjectURL(b);URL.revokeObjectURL(image)'),[])
  assert.deepEqual(scan('downloadBlob(b,file.name);downloadBlob(b,formatOutputFilename(o));downloadBlob(b,parseContentDispositionFilename(h));api.print()'),[])
  assert.deepEqual(scan("window.print()","services/outputPipeline.ts"),[])
})

test("扩展名优先、错误转义回退、路径和控制字符过滤、账套跨日与原名",()=>{
  const parse=parseContentDispositionFilename
  assert.equal(parse("attachment; filename=a.csv; FILENAME*=utf-8'zh'%E6%B8%85%E5%8D%95.csv"),"清单.csv")
  assert.equal(parse('inline; filename="a;b.pdf"; filename*=UTF-8\'\'%GG'),"a;b.pdf")
  assert.equal(parse('attachment; name="a;filename=bad"; filename=plain.pdf'),"plain.pdf")
  assert.equal(parse(null),"")
  const safe=sanitizeOutputFilename('  ../..\\test:\x00\r\n*?"<>|.pdf.  ')
  assert.doesNotMatch(safe,/\.\.|[\\/:*?"<>|\x00-\x1f]|[. ]$/)
  assert.equal(sanitizeOutputFilename("NUL.pdf"),"_NUL.pdf")
  const now=new Date("2026-12-29T16:30:00Z")
  const base={now,ext:"csv",title:"采购订单执行跟踪"}
  assert.equal(formatOutputFilename({...base,disposition:"attachment; filename=po-export.csv"}),"采购订单执行跟踪_20261230-0030.csv")
  assert.equal(formatOutputFilename({...base,title:"销售订单",billNo:"SO001",ext:"pdf"}),"销售订单_SO001_20261230.pdf")
  assert.equal(formatOutputFilename({...base,disposition:'attachment; filename="客户清单.csv"'}),"客户清单.csv")
  assert.equal(formatOutputFilename({...base,originalName:"原始 文件.png"}),"原始 文件.png")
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
