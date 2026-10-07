# A220-R18 native 目录选择器窄增量审查

最终增量结论：**0 项阻断，接受 close03 具体选择器与补充 assessment 的静态实现。**

`A220_R18_CLOSURE_SELECTOR_STATIC_ACCEPTED`

最终候选 `/tmp/a220-r18-close-selected-03.py` SHA：`a577b4358c13493156c43a55664ceb95e248d9e1a3412f1a1b97f49fb7314f5e`。原 close02 SHA `604c9e7fa4875054633c5e70287237e09a1f723a9fb0fb8054ecfee89edb76f9` 保持。已核实的历史目录缺陷属于此次临时收尾实现；不是业务失败。root明确报告原02实际未执行，不会故意执行已知错误版本制造失败记录。父和业务目前尚未终结；03只能在实际父Popen终态、原completion/runtime等回执齐备后唯一执行一次。此接受不是实际closure PASS，也不授权业务重跑。

## 直接事实与来源

- 原已冻结 `/tmp/a220-r18-close-selected-02.py` 当前 SHA 仍为 `604c9e7fa4875054633c5e70287237e09a1f723a9fb0fb8054ecfee89edb76f9`，未改。
- 历史 `verification/a212/pdf-preview-probe/result.json` 实际 SHA 为 `26cf0954cba6ce0bf93d97313be7c7612f9299ca38e37ed66576a13768731583`；JSON 顶层是含2项的 list，目录名 `pdf-preview-probe` 不匹配 `[0-9a-f]{16}`。只检查其结构和摘要，未输出探针正文。
- close02 第58行的 `glob('*/result.json')` 会选到它；第59行在目录或类型判断之前执行 `child.get(...)`。Python list 无 get，因此该路径会触发 AttributeError；第62行的 token/目录校验来得过晚。此结论来自实际文件及静态控制流，没有执行 close 或构造测试。
- 前一份启动审查 `/tmp/a220-r18-final10-readiness-review.md` SHA `86df0eb02dcec06cc880bbac458572526a19a18d365391273d979ec3dfb57d29` 未覆盖这个历史目录形状，原报告保持。本补充明确记录遗漏，不能回改成当时已检查或已修正。

## 最小选择修正

1. 对每个 glob 返回路径，先取 `fp.parent.name`；只有 `re.fullmatch(r'[0-9a-f]{16}', name)` 成立才读取并解析。非token目录直接排除，因此历史探针原文件无需删除、迁移或改写。
2. 对真正16hex目录，读取一次 raw bytes，再 JSON解析，显式要求顶层 dict、token恰等目录名、run恰等 `tag.upper() + '-' + token`。不得以广泛 try/except 或“不是dict就continue”吞掉真实token目录中的畸形JSON、错run/token或缺失结构。遇到这些情况应保留明确 assessment 拒绝。
3. 使用入口实际公开字段：A211—A213 是 startedAt/generatedAt；A214—A219 是 startedAt/endedAt。要求可解析的带时区时间及开始不晚于结束，再按正式entry窗口选取。只在完整结构有效、但时间窗属于其他历史run时排除。最终必须且只能有一个匹配的native，不能取最新mtime、第一项、旧canonical或缩短窗口。
4. 本轮选择成功后继续保留原 footer、正式entry sealed/run/script、source、全部清理及文件校验。A211—A213仍为原始完整JSON末4000；A214/215的真实summary含durableResultPath，A216—A219不含该字段。不能因选择器修正放宽任何一项。
5. 来源字段按真实格式处理：A215—A219有sourcePins及sourcePinsUnchanged，实际path/hash必须对应冻结plan；A211—A214不能凭空要求或补造不存在的sourcePins。后者来源由本父冻结plan、源码pins、sealed invocation、本轮native的唯一目录/时间/footer共同绑定。所有原生source或cleanup字段缺失/矛盾都拒绝，不用旧run补值。

这是收尾读取器的目录域选择错误；修正无需改任何回归入口、业务/helper/auth/runner/manifest，也不需要重跑业务、重新登录、清理夹具或增加full配额。补充实现仍应独立绑定其源码SHA及本报告，不能冒用原close SHA通过原readiness校验。

## 原字节保全与补充 assessment

在父进程真实终态之前，不运行该补充，也不修改当前运行验证所依赖的 close02。父终态后先保存／验证原terminal、runner-completion、actual latest-after及父原字节；新补充只读这些已经结束的证据，绑定原plan/readiness/run/close SHA和实际父SHA，再写唯一新的 assessment 文件，不覆盖 `closure-review.json`、父结果或原启动review。

如果原close确实已执行并因本缺陷失败，保留它的实际异常/拒绝记录以及原null/false；补充结论作为独立新证据引用。若原close尚未执行，不能把静态推导写成实际失败回执，也没有必要为了制造失败记录而重放它。无论哪种情况，都不能把“读取器修正”表述为业务重跑或新的标准full。

可能存在的父/child副本采用字节一致的幂等保全规则：

- 文件不存在时，以独占创建方式保存已经绑定的原始raw bytes；记录来源路径、实际bytes和SHA。
- 若原close此前已复制 A211 或其他 child，先要求既存副本 bytes 和SHA完全等于本轮唯一native原字节，才复用并在补充记录“已存在且精确一致”。
- 若路径冲突、字节不同或来源不能绑定，立即拒绝补充；不得覆盖、删除、重编码JSON或悄悄换用另一个run。
- 同路径资产只在完整pin一致时去重。保留已修的 artifacts/samples/downloads、严格token目录、实际bytes/size、DOM摘要全部检查。不能因A212探针是list而跳过真正token目录中的异常或丢失资产。

为便于审计，补充应明确自身assessment身份、所替代的仅是目录选择这一读取缺陷、原close实际状态（执行失败或未执行应如实区分）、复用副本列表、父与各native的原SHA；写入新文件也应独占创建。结果仍依赖正式父终态及各原生业务/清理事实，父十项不能代替未知失败child闭合。


## close03 最终具体增量核对

对比两个实际文件的完整 diff，修改限于：新补充readiness/执行器保全、自身与原冻结来源绑定、先筛16hex目录＋严格dict，以及独立输出文件名。其余原父十项、完整来源、时间/footer、前9定义清理和文件hash、最后role的28/46/70与actor/账套闭合断言保持原字节。

具体选择顺序现在先 `re.fullmatch('[0-9a-f]{16}', fp.parent.name)`，不匹配即排除，再 json.loads，接着 assert isinstance(child, dict)。历史probe不再进入解析；真正16hex目录的畸形JSON和非dict会直接拒绝并进入失败assessment，没有 try/except-continue。有效dict仍按原真实 startedAt 与 generatedAt/endedAt 时间窗口选取；匹配数量必须恰1，选中的native继续严格token/目录/run、时间/footer/源与全部清理字段绑定。上节“对所有历史16hex对象预先要求每个字段”是更严格的设计建议；本候选保持原时间候选过滤，只对真正本轮候选严格全字段，不因此将任何缺字段对象接受成本轮证据，未新增或放宽业务合同。

新 `selected-closure-readiness-03.json` 必须 ok、independentConcreteReviewAccepted，绑定当前assessment自身SHA、taskId=A220-R18、originalCloseWrapperNotExecuted=true；在assessment内再绑定 baseHead、原planSha256、原frozenReadinessSha256。原close02实际字节必须等于旧readiness.closeWrapperSha256且等于supp.originalCloseWrapperSha256，原plan/evidence/review pins继续复核，并额外核supp.reviewPins。原run/readiness没有被替换为新启动版本；新文件只增加已知选择缺口的收尾评估。

执行时以xb独占保存 `executed-closure-assessment-03.py` 和 `frozen-closure-readiness-03.json`；原actual latest-after再以xb保存parent-result，之后进行父及子断言。输出仅为 `closure-review-03.json`，原 `closure-review.json` 不创建假失败或被覆盖。summary明确originalCloseWrapperExecuted=false、原closeSHA、新assessmentSHA、supplementalReadiness路径/hash。原始 terminal/latest 私有保全仍由既有run承担，本补充不修改它们。

原02未执行这一明确事实意味着当前03继续采用原有parent/child副本的独占创建方式是适当的；这不是自动重跑或“有文件就覆盖”。若实际发现已有parent/child副本，当前03会拒绝；下节精确同字节复用仅是这种异常状态下的另行审查方案，未被本次候选暗中启用。

剩余执行前提：root在真实父终态后形成准确supplemental readiness，将本最终报告及原冻结来源精确copy/pin，再执行当前03一次。不得在运行期改原close02或verification输入，不得因补充评估拒绝自动重启父／child／清理。实际PASS/FAIL须由未来正式父与原生结果决定，本审查没有读取或预测它们。

## 当前边界

本次只读了指定历史探针、冻结close源码和相关入口的公开结果格式；未读取仍在运行的selected-02结果、private、DB/API或运行态，也未执行Git/测试/close。未修改前一启动审查或原wrapper；本选择器报告仅追加本次具体候选增量结论。当前不能宣称本轮10项PASS、实际closurePASS、角色28组合/46图完成或主A220验收。原四full/R18第一批FAIL、主11/11/full4/4和18包12/18保持；不得由本补充产生第五full、主12或自动retry。
