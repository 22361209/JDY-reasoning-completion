# A220-R6 suite 文件终态独立窄审

结论：**suite文件、artifact和敏感产物收尾的窄终态复核通过，无剩余阻断。** 本结论不替代另两代理负责的业务/数据库终态，也不把RECOVERED记为A220门禁或主包验收通过。

复核时间：2026-10-06T02:19:33.164425+00:00。

## 实际核对

- 最终receipt SHA256为 `0be62860004ced383a948457b400065aad3c4fe9354149d8f14e9ca39cbaa17b`，与指定值相同；ok=true/status=RECOVERED，本父run正确，原exit130保留。receipt绑定的program/review/business receipt/drop receipt四个SHA均与当前对应文件实际字节相同。
- 本代理新鲜只读文件系统后读：真实canonical不存在（含无悬空symlink）；recovered目录是非symlink、当前用户所有、0700，dev/inode与final-intent的原canonical完全相同；recovered路径SHA与receipt一致。完整私有路径/claim token未输出。
- recovered中owner原字节SHA仍 `51379fb23e2f2a22138c247f86195982d0b3eaf398f64180da38d04705fc8334`，未改成正常PASS状态；private目录非symlink、0700且实际0项，原007 ledger和ACK均不存在。只计算owner原字节SHA，不公开内容。
- root的independent-filesystem-safe.json（SHA `3e3c8dd709267e3206544ce7458ef0d2a846b3fb666b58c0774a1b8be819c637`）与本次独立后读一致；未采用controller stop的硬编码canonicalRetained:true作为现场事实。最终receipt的claimControllerAlive=true是02:17:34Z的回执时点，root随后stop/exit0不与该历史记录矛盾。
- ledger-removed回执属于本父，removed=true、被删除原ledger SHA为 `f17d240e1076bb1d6469b54c7fdf07a5c8b08c616785604d7b949d4e6a0d0dc2`；ack-removed同父且removed=true。实际private空为两件去除提供独立后读；没有把两件文件去除代称为业务恢复。
- artifact-intent绑定原baseline SHA `252b66a83aa3004533b4c28f85e5ca5b2552a9399e9c4426c23e7e3b5658f023`，原29保全+新delta12。purge-private回执SHA `172fd0dc48fc27cde0d65835f5ef9d486301bfb62952a60a5ce3e420a17539a2`，purged15、cleanupErrors0、residueFree=true/residueFiles0；集合核对证明12件delta文件全包含，额外3件均为这些文件的父目录。
- secret-safe回执SHA `faec21698642336ce668fa6142b0329df5160fa989005d0b48bbb4da0bea6872`，ok/residueFree=true、scannedChangedFiles0，exposed/remediated/classification/cleanup/residue均空。证明口径仍为restore+purge后的零变更verification产物及generic/可取得exact secret扫描；不冒称重新扫描已销毁原密码，也不声称本代理重跑了artifact helper。

## 范围限制

只读指定receipt、去除/产物安全回执、delta索引以及recovered路径指针/metadata/owner哈希；未输出claim token、原owner内容或私有恢复凭证。未执行DB/Docker/API、信号、门禁或任何恢复helper，未重新运行suite，未修改仓库。仅写 `/tmp/a220-r6-suite-final-review.md`。

原24租约及8容器/11卷安全事实由已存在回执承接，未在本次重复现场Docker查询；业务/DB零残留的独立责任仍由其专门终态review完成。原A153/A196 FAIL、父130、A200缺结果保持；主必要35/97及4新PASS承接仍待主包逐项判断。
