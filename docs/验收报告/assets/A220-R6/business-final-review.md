# A220-R6：A200 实际业务恢复终态复核

结论：A200 本 run 的 **12表13行业务已精确清理，独立读回支持 BUSINESS_RECOVERED**。仅确认本步骤；父/子原失败不改记PASS，不据此预记最终suite释放或A196步骤完成。

只读核对 `/tmp/a220-r6-business-{rollback,commit}-01/{intent,receipt,after-private}.json`、03初始snapshot/query及bind02/已审程序；未执行DB/API/Docker、恢复、测试或进程操作，未改tracked。

| 证据 | SHA256 |
| --- | --- |
| rollback receipt | `9fd3a6d98f503ab37491ff9f14d3e69413ec672382aedc68bb323a8f1292717d` |
| rollback after-private | `cb3c82fc8552ec1f8e326f37e25bf0575c250c6bbc92066856e8c9391e2180ea` |
| commit receipt | `ac70e396b315a13adbdf5deabe08c777dbe6f4111e093235883fd071ef426fe6` |
| commit after-private | `93c11fb24220895f68d354b99d4f8cc03f3da5f8015d63de77e21950c120832f` |
| 初始snapshot | `3e03065cf051125d9bd8dd01f39f2bb482571ebda09494ec310700cc604d0d86` |

实际文件SHA与回执afterSha全部一致。两回执均绑定父 `554e500eaa3b48348f084105176db0b7`、同bind02、已审report、程序 `f6513daab44db8b5707634b644fc20097d4267eb6e3d456abda8a9d1d15c6f0e`、同snapshot/query；针脚与各实际文件字节相符。intent仍为controller90606/claim epoch1，与binding一致。报告未重新运行活进程检查。

- **rollback：** 回执02:16:39.603Z、ok=true。after.snapshot与03初始snapshot所有字段/集合深度相等，PGcanonical与bind02相同；不仅是13行计数相同。105表非owned整行摘要和count、7序列及全部metadata均恢复原值。
- **commit：** intent02:16:54.055Z晚于成功rollback，最终回执02:16:55.874Z、ok=true。after中business的13个原键（12业务表加locks）保持且所有数组为空；references的105个原键保持且全部为空。原13行清零、原锁0仍0。metadata、105表非owned摘要/count、7序列逐项与初始snapshot完全相等，没有通过遗漏键制造一致。
- 两次回执都记录deletedRows=13、independentReadbackMatches=true；实际SQL字节分别118910/118906，与intent相符，均小于原122880。程序退出0由root实际执行结果提供；本复核独立确认文件闭环与真实after数据，不以exit0替代内容比较。

全部当前非owned日志、身份/角色/权限/共享账套、其他业务/库存和号码数据在这105表保护中保持。此处“保持”以恢复前03快照为基线；不声称补回此前父cleanup已删日志，也不回退A200已消耗的号码。缺SAVE日志的本run限定替代归属理由及原失败继续保留。

本步骤无剩余证据阻断。回执的canonicalRetained=true反映当时仍保留suite锁；最终artifact/ledger/owner收尾由root另行实际完成并核对，不提前宣称整包验收。
