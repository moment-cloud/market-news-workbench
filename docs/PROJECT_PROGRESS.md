# InfoSearchPlatform 项目进展

更新于 2026 年 12 月 10 日。本项目为个人金融信息研究工具。当前以白银为验证标的，追踪从信息源发布新内容，到接入证据、生成研究结论和送达订阅提醒的全过程。

## 已完成的能力

| 阶段 | 进展 |
| --- | --- |
| 事件与知识版本 | 将事件、原文证据和审核结果分别保存为可追溯版本。历史查询可以分别指定事实有效时间和系统已知时间，恢复当时能够获得的信息。 |
| 采集与事件分析 | 核验过美联储 RSS 和 SEC 申报等官方来源，复用已获准的巨潮资讯等旧平台适配器。已整理 6 条 Lucky Friday 季度产量记录。新记录进入去重、事件识别、证据定位和订阅匹配。研究卡保留后续进展及更正。 |
| 白银理论网络 | 按供给、需求、库存与资金、宏观金融、关联市场与替代、政策与地缘政治六个领域组织信息。首版可浏览 48 个对象与 50 条候选路径关系。根据证据及传导条件查询路径，给出有依据的利多或利空方向。 |
| 个人工作台 | 市场动态展示消息摘要、方向、依据和原文。后台运行记录可以查看来源、最近检查结果和下次运行时间。重点来源支持五分钟检查。 |
| 手机通知 | 已完成 HarmonyOS 真机配对，实际测试提醒已显示并可点击回到应用。应用提供独立的订阅同意、关闭推送和取消订阅。 |

日常流程为「来源检查 → 原文与事件入库 → 关联知识网络 → 订阅匹配 → 收件箱与提醒」。来源可用性、是否有新增和是否满足通知条件分别记录。

## 工作台界面

<img src="progress/theory-workbench-phase2u.png" alt="白银理论知识网络工作台隔离验收界面" width="960">

图为 Phase 2U 隔离验收时的知识网络界面。

## 源码与复现

- [事件分析](../server/personal/event-intelligence/analysis.cjs)和[知识路径查询](../server/personal/transmission-network/graph.cjs)展示从事件输入到关系路径的处理。
- [国内消息相关性判断](../server/personal/consumer-market/domestic-relevance.cjs)和[方向摘要](../server/personal/consumer-market/directional-feed.cjs)展示从变量变化、证据到白银研究提示的规则。
- [提醒验收](../server/personal/autonomous/forward-mvp.cjs)记录来源、事件版本、网页展示及通知观察，区分实时观测与回放。
- [HarmonyOS 客户端](../mobile/harmony)包含订阅、同意和退订源码。

在本分支根目录，用 Node.js 22.15 或更新版本运行以下离线测试。测试使用固定输入，无需付费模型、数据库或通知凭据。

```text
node --test server/personal/transmission-network/graph.test.cjs server/personal/consumer-market/domestic-relevance.test.cjs server/personal/consumer-market/directional-feed.test.cjs server/personal/autonomous/forward-mvp.test.cjs mobile/harmony/smoke.test.cjs
```

## 当前验收边界

最近一次核验时，华为订阅类推送权益处于审核中，手机自动推送尚未启用。自然发布的重大消息从发现到手机显示、点击的完整闭环仍需前瞻验证。知识候选及研究关系仍按审核状态管理。

这个分支用于查看进展和复现关键逻辑。公开仓库原有的[本机试用步骤](../README.md#从-github-到本机)适用于早期版本。当前白银工作台运行在研究者本机。
