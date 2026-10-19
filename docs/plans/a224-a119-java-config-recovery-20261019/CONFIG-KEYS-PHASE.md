# 有限键身份诊断补充

两次配置诊断均已关闭并拒绝候选。已确认17必需项缺失；2个非目标键仍未识别，其中一个固定已知标记为jdy.dev-auth.enabled，值尚未知。原两次源码、授权、claim和结果均保留。

按用户自主完成及解除次数停止限制的授权，在同一任务增加CONFIG_KEYS阶段：最多一次有限键身份投影，候选写入0、业务0、新资源0、清理0。用固定公开metadata/Java键目录识别canonical名称及显式别名，仅输出已知canonical IDs；Map键不输出动态后缀，未知仍只计数。别名冲突/归一化重复不归为唯一身份，不推导ready。legacy鉴权标记只投影ABSENT/EXACT_FALSE/OTHER，不修改其值。原TASK/auth不变，补充授权绑定前两次闭合证据及公开catalog版本。

仍需独立源码review、精确approval和新O_EXCL claim才能执行。时间/Goal/提交停等及累计子代理不设限；计划本包1本地提交、并发3、full/push/合并/部署0。状态探针和Binder预算不增加，不重跑Maven。
