# A220-R6 / A196 一次 DROP 实际证据终审

**结论：A196 精确自有数据库恢复证据通过，无剩余证据冲突。** 24项文件/字段/摘要比较全部相等；这是保留材料的独立复核，没有再次执行 DB、Redis、Docker、API、进程检查或恢复。实际程序exit0由root提供，本review不另造终端回执。

## 来源与实际执行绑定

| 材料 | SHA256 |
| --- | --- |
| drop-intent.json | `01993823d8e9469e2e14751bab4e01038c1d7d89eb07be9bacd1ad0d4e644c38` |
| before-private.json | `bd625f2531b782d6a3f944b6cd5591c387c334f5ddb7774c2297428eb9236184` |
| after-private.json | `b2886666e234af26f0d55ee6d6d4ffd4b5f83c02eb0c6e630c2a159fcae622ae` |
| receipt.json | `4b977c8d7c74d3d2a8c5ed1a38378d3858e22e0530ba2768ff1753b611805f4c` |

以上均在 `/tmp/a220-r6-database-drop-01/`，实际0600、当前用户、非symlink、nlink1；目录仅这四件，无failure/command-failure记录。intent与receipt均绑定：

- 原父run `554e500eaa3b48348f084105176db0b7`，唯一库 `jdy_a196_fresh_82bd86548147` / OID1561147。
- 已审最终程序 SHA `00d14e749c58987fadec4c16326cef84d30568b3d6ba6c5298af3c9728bb8426`、批准报告 SHA `3e5587336b991fcf7992d51effb0c8bcf1b9c278147149fd65b0ca0023d47bfa`，与实际文件字节一致。
- 实际 A200 commit回执 SHA `ac70e396b315a13adbdf5deabe08c777dbe6f4111e093235883fd071ef426fe6`；对应文件实际ok=true、mode=commit、deletedRows=13、independentReadbackMatches=true且同run。这里只核DROP前置绑定，不重复A200业务恢复审查。
- intent记录claim epoch1/controller90606、sourceFiles136；原preservation index固定SHA及0008原文件字节匹配。136原source针脚当前逐项一致（0差异），没有将现场值重写为原期望。

intent时间 `2026-10-06T02:17:04.225Z`；成功回执 `2026-10-06T02:17:04.776Z`。已审固定程序仅一条dropdb调用、无重试，intent先于调用；实际receipt确认dropAttempts=1、receiptConfirmed=true。未把“目标缺席”单独当成成功命令回执。

## 前后事实

- 写前唯一name/OID各1、connections=0，完整数据库name/OID/owner/raw marker与原创建/确权记录一致；maintenance完整一致。raw marker仅内存比较，未输出。
- 目标连接再次确认同一对象及postmaster；users/scopes两表真实存在，active=0、scopes=0，与receipt.originalSessionCounts一致。
- before.redisBefore恰为原两个namespace且各count0；receipt.redisCounts=[0,0]、redisWrites=0。已审固定程序强制空、只scan，无DEL。后Redis事实保存在安全回执中，没有独立后keys原文；本review据真实执行路径与回执承接，没有追加现场扫描。
- after.databases=[]，独立nameCount=0、oidCount=0、connections=0；receipt相同字段均0。receipt.afterSha精确匹配after-private原字节。
- after.maintenance与before完全相同；**其它4条pg_database完整行逐行相等**，不是仅比较行数。此范围不等于全部其它库业务数据或共享注释；本包整体原状态保护仍由root最终收尾核对。
- 已审固定程序只有监听空、再次verifyClaim以及上述后读全部通过后才写成功receipt；本review没有重新证明当前controller存活。后续canonical处理归suite最终收尾，不由这个回执独立授权。

原 `healthUncertain=true`、本轮迁移FAIL及cleanup失败历史保持；receipt明确 `originalMigrationResult='FAIL remains'`。恢复成功不增加A196业务PASS、不替代原两轮迁移验收、不将父130改PASS。receipt中的canonicalRetained=true仅说明本DROP收尾时保留，suite后续锁终态由另一独立收尾报告负责。
