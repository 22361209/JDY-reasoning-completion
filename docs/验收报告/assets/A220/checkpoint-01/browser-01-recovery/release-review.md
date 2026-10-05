# A220 failed-suite release 独立静态终审

**结论：当前冻结版未发现 P1/P2，静态 PASS。** 仅支持在真实 final commit 验收通过、final controller 正常退出后，由 root 执行该独立 release。当前审查不能替代尚待完成的 final rollback/commit，也不证明 release 已执行。原角色页面 FAIL 保持。

审查源：`/tmp/a220-release-recovered-suite.mjs` SHA256 `23f352ab6124cc64e4e028d8cd9fa4de37474b4ad402964b538b1e3213a0fd6f`，直接依赖冻结 final checker `bca922d70777b8e5ad4cfc6ff48f36d7d117f0cf37b60059e1f7f6bb2bd1ee14`、controller `9bafb97fea3634f948fe5340f8638c05d94c26091706916185351f50913ceaed`，并窄读原 artifact/ledger/lock helpers。全程只读源码和明确授权的证据文件，没有运行 DB、API、Docker、恢复、服务、测试或 Git，没有修改仓库；仅写本报告。

## 授权与运行顺序

- Release 第41–58行拒绝 Node 注入环境，固定自身/checker SHA，创建新私有输出目录。`loadFinalAuthorization` 核新 quarantine proof、同 run/business/final 来源和7 targets；要求 final controller 已退出。实际 final commit 的 kind/phase/run、allRemoved、externalUnchanged、final authorization/checker SHA、snapshot binding 及精确 role/table集合全部相交，不凭口头状态前进。
- 第55–58行在原 owner/baseline/ledger上下文上取得新的、活跃 holder/fingerprint/最高 epoch recovery claim，再核辅助身份全消失、suite 自有 tombstone 原投影及当前 fence active0。直接接口已核：`loadFinalAuthorization().proof` 保留 quarantine，`originalContext` 返回原6+admin3共7 targets，release 无旧的6数量硬编码。
- 阶段顺序固定为 proof/claim及DB复核 → preserve → artifact恢复与purge → DB/身份/执行基线再核 → 精确ledger移除 → 原helper迁走canonical lock → recovery-only receipt。没有角色/用户/业务行删除SQL，没有开启session、OPEN fence或创建新角色。唯一请求动作仍是既有CLOSE_AND_DRAIN。

## 原失败18份证据与生成物

- 第59–61行固定 `/tmp/a220-first-browser-failure-retained/manifest.json` SHA `49b74f57e29299fff8a681f13a3787b95d79050f3d63792741f949bd2a3f5c31` 和18项数量，逐项核相对路径、真实路径仍处于保留目录、常规单链接文件/所有者和完整SHA，再落 failure-preservation.json。**本次只读实际核对18个路径唯一、18份文件SHA全部匹配。** 含原角色结果/页面证据、owned生命周期、父intent/恢复摘要、原review及原脚本，不重写其结论。
- 第62–63行在任何workspace恢复/删除前，再把实际 final commit/auth/inspection、identity closure、business commit/auth/inspection按SHA复制到新私有输出，wx写入后读回。原 `/tmp` quarantine、失败和恢复目录不在artifact删除范围，仍保留。
- 第64–67行使用原 owner.artifactBaseline 的持久引用，并枚举当前verification快照。所有非基线原SHA的常规文件，必须按原路径或相同内容SHA找到已经保留的18项副本；任何未保留变化文件均在restore/purge之前拒绝。相同内容但不同路径仍由artifact-restore-intent保存当前路径映射，不能把未知字节当已保留。原helper拒绝symlink/硬链接/非普通项；服务追加日志verification/logs按既有artifact合同明确排除，本结论不扩称其字节恢复。
- 第68行先调用 `restoreRegressionArtifactBaselineBackup`，第69行才 `purgeChangedRegressionArtifacts`，顺序正确。直接helper `regression-artifact-safety.mjs:214–238` 核根目录device/inode/owner和私有备份SHA/size，恢复原文件字节；`:457–485` 拒绝删除仍属于baseline的变化项，只清理安全、ignored verification 新项，并要求最终cleanupErrors/residueFiles都空。`:528–532` 对缺失baseline项也报残留，不会因文件被删而漏报。缺失原空目录如无法恢复会安全拒绝，不能假称成功。
- 第69–71行只有purge residueFree且无错误才记录artifact-restored，再次复核身份/fence、完整DB安全状态和原execution baseline rootDigest。失败时停止在当前阶段，不删除ledger或迁走lock；已经恢复/清除的文件由其intent与私有保留副本可追溯，不作虚假的自动回滚保证。

## 数据库、容器与资源边界

- 第25、29、38行对原runtime证据列出的每个容器检查完整ID、name、status、startedAt、image和mounts。**只读实际核runtime证据SHA为 `b920d62e6b891071f3c284af2ab7fd91255a192f18319ae946540a52e783998b`，恰为8个唯一container ID，所需字段均存在。** 这是原8容器身份/挂载不变核验，不是声称执行了全宿主Docker拓扑盘点。
- 第26行全部DB查询通过BEGIN READ ONLY、statement_timeout执行；没有SQL写入。第29–38行核public表集合完整等于final snapshot且105张，六个精确role/permission、唯一account的UUID/schema/code和owned schema全部不存在；原protected业务/共享roles/permissions/catalog、public logs、完整账户清单、database启动/OID、共享admin及关联权限摘要保持。
- 全105 public行摘要在final inspect时排除即将清理的六role/permissions和唯一account；release确认这些目标已经不存在后，用全部105表计算摘要，等价于此前排目标摘要，未错误地继续排除未知行。第36行明确原otherTenants基线为空，不假称保护了另一个真实业务tenant。
- 第58行与第70行各做真实DB和8容器复核，中间release只修改artifact/私有恢复文件；最终资源不变仍以root将来实际运行回执为准。

## Signed ledger 与 canonical lock

- 第72–75行在移除前再次核原owner CAS和当前holder claim、private目录唯一条目。重新通过签名reader读取原001.fixtures.jsonl，完整reference（含run、公钥、device/inode）和entries必须等于原上下文；先写ledger-removal-intent记录byteLength/contentDigest/reference及实际辅助身份已消失，再调用唯一原 `removeRegressionFixtureLedger`，要求private目录为空。
- 原helper `regression-fixture-ledger.mjs:544–551` 会再读验签、核reference边界及实际device/inode，才unlink该一个文件。这里显式requireSealed=false，依据是已独立证明三个actor实际不存在，不能伪装该失败run原ledger已有正常CLOSED/seal记录；代码没有追加伪造ledger状态。
- 第76–79行移除后再次核同claim和owner，再仅调用原 `relocateRecoveredRegressionSuiteLock`。原helper `regression-suite-lock.mjs:289–296` 核owner与最新claim一致后rename原lock目录；不递归删除，不手造rename目标。exact返回路径含claim token，只保存在0600私有文件；stdout和公开receipt无该路径。迁移后验证canonical路径不存在，并保留recovered目录原内容。
- 第80–83行成功只写 `A220-failed-suite-recovered`、originalRunStatus=FAIL、parentSummaryPublished=false；不写PASS父结果，不改owner历史诊断，也不回填原回归通过。失败回执保留stage及lockRelocated，包含“迁移已发生但后续证据写入失败”的可区分状态，仍须root读回处理，不能盲重试。

## 执行前提与证据边界

目前仅独立完成静态审查和18副本/原runtime文件的只读hash核对。Root报告final root-02已closed3actors并进入inspect；本报告不预认尚未取得的rollback、commit或release结果。应由root验收实际final commit、停止final controller后再启动此release；任何阶段失败保持原FAIL和私有证据，不扩展删除范围、不发布全套PASS。


## 后续实际阻断：root-02 inspect 尚未恢复完

Root 在本审查期间报告：final root-02 PID72132 / epoch6 的三个actor实际闭合，identity-closure SHA `79741f91da8db5b81c50a6699878258c25135d0354c42ae9a013fa0504b2f064`；随后只读inspect因 account registry/dependency drift 失败，controller exit1，尚未执行final删除SQL。**release当前不可执行；不能沿用上方早期“已进入inspect”的状态。**

已只读核 `/tmp/a220-final-inspect-diagnosis-02/diagnosis.json` SHA `709092b756e9ac3449727df61042181a6600e7868b5b55e6a41edbdf0585f47b`，现场摘要中的registry/FK与期望相同，safety/eventTriggers为0，其他依赖均0，唯一account grant剩余1行。该行UUID `b5cd40d2-518a-4df2-950f-59abab5aab48` 与固定SHA的001-owned记录对应行完整相等，account精确属于本run新建账套；001-owned原grant共3行。这不是共享admin已有业务授权漂移，而是本run创建账套时生成且应随账套恢复的精确授权。没有输出该用户完整行。

**P2，final Python原零授权假设导致必然停止。** `/tmp/a220-recover-owned-final-state.py:109,112` 要求剩余grant为空；`:101,121` 又把本account grant数量及锁内完整grant设为0。既有 `regression-owned-account-set-fixture.mjs:433–434` 明确接受初始grant去除已清理actor后的精确剩余，`:480–494` 锁内核完整集合后删除账套自有grant，`:500` 删除后才要求shared admin完整摘要回原。因此旧final Python静态PASS没有覆盖这一真实初始授权内容，现已纠正；这是final依赖实现阻断，不是本release本身新增的删除能力。

最小必要修正建议（仅建议，未写恢复代码）：

1. 从固定001-owned和本次诊断绑定唯一批准UUID的完整grant行，要求剩余集合只能精确为该1行；其他初始grant按已完成的parent/creator清理证据解释，不能简单以当前空集或宽泛user/account筛选替换基线。保留共享admin本人、原roles、scopes及其他grant不变。
2. 对这条完整grant做事务锁内CAS，在删除account前显式按精确UUID+account删除并断言1行；未知grant/其他依赖继续拒绝。不要只把依赖计数1默许后交给account FK级联删除。
3. 连带修改`:105` public105外部摘要，仅额外排除这一个批准grant；`:111` pre-adminDigest用“排该精确grant”的投影与创建前baseline比较，同时保留实际完整pre-state作CAS。Commit后必须以完整admin摘要回原，且`:131`期望把grant、对应dependency归0；rollback仍完整恢复包含该grant的原before。Role/schema/OID、其余public和原账户保护均保留。
4. 三actor已实际闭合，当前controller的启动观测要求quarantine.after仍含原admin/reader，不能直接重跑该启动/identities路径。新的窄resume入口应固定已closed3的真实proof/授权来源，重新实时核actor均不存在和suite unchanged，取得新7-target claim，再生成新source绑定的final授权及snapshot，直接进入inspect。不得重建actor、伪造ledger CLOSED或略过新claim。
5. 新final Python/checker/授权链冻结后做窄复核，再取得实际inspect、rollback、commit；final controller退出后才具备执行release前提。即使release源不变，其输入仍必须通过新的实际receipt/source绑定。


## Release V2窄差分终审

新 `/tmp/a220-release-recovered-suite-v2.mjs` SHA `1f581aa89574b812711e72c672c039d1c6b2cadd18bcc941ae45a0c70263a25a`，旧23f352ab字节保留。**相对已审旧release，本轮差分未发现P1/P2，静态PASS。** 运行前提仍是实际V2 commit验收且resume controller退出；本报告没有执行release。

- 改为导入独立resume checker，由其完整读取新授权/V2源pin及原root02已closed3 proof；原7 targets及owner/最高epoch claim保持。
- 增加精确GRANT UUID。Final receipt与inspection的grantIds都必须恰为该1项；inspection.state.grants必须完整等于SHA固定001-owned对应行，且该行account UUID匹配。Live数据库前后显式要求该grant UUID数量为0；shared admin完整摘要回baseline，全部public105摘要保持。新snapshot的outside摘要仅排过这一已删除grant，因此release用完整105表计算仍等价；没有把整个admin或其授权排除。
- 在原7个私有恢复副本之外，新增root02 authorization、prior identity closure、quarantine proof以及4份固定quarantine子证据。共14个私有输出文件，**identity closure在新/旧证明名称下重复保存，不称14份互相独立的证据**。旧auth SHA591dfe49固定，closure/quarantine path和SHA与新auth逐个相等；quarantine子证据名集合精确4项。所有副本均在artifact恢复/purge前按源SHA读取、wx/0600写入和读回hash后才前进。
- 私有failure.json新增message：先替换实际当前claim token，再遮蔽独立32位hex片段；公开stderr仍只有run/stage/安全码/lockRelocated，不输出message或recovered路径。原FAIL、parentSummaryPublished=false、recoveryOnly保持。
- 原18失败副本校验、changed artifact全覆盖→restore→purge→DB/身份/执行基线再核→精确ledger removal→原helper relocate顺序均未改；本轮不重复运行或扩大历史审查。

最新执行状态：root报告单行needle修复后inspect和rollback已经真实PASS；本审查已只读核3bd670 inspection和413ca2fc rollback receipt，绑定新Python8e63268c/checker30e7237d/新auth86baf，allRestored/externalUnchanged为true。前次8640 needle失败和root02零授权假设失败均保留；当前尚不预认commit或release成功。Needle审查覆盖遗漏与修复证据已追加到 `/tmp/a220-final-resume-independent-review.md`。
