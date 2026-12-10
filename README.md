# 金融资讯监控工作台

白银市场研究方向的近期交付见[项目进展](docs/PROJECT_PROGRESS.md)，包括工作台验收截图、关键源码和离线测试命令。

订阅感兴趣的股票、产业政策或市场政策，由后台定时检索公开资讯。配置外部大模型后，采集 Agent 调用检索工具，从已选来源获取记录，再生成摘要和原文核对点。工作台按订阅标的、来源和条件筛选，保留发布时间、采集时间及原文链接。

## 从 GitHub 到本机

需要 Git 和 Node.js **22.15 或更高版本**。打开 PowerShell 或终端，在准备存放项目的目录运行以下命令。也可以在仓库点 **Code → Download ZIP**，解压后从 `npm ci` 开始。

```sh
git clone https://github.com/moment-cloud/market-news-workbench.git market-news-workbench-tryout
cd market-news-workbench-tryout
npm ci
npm run demo
```

### 独立体验

1. 保持终端开启，在浏览器打开终端打印的完整 `http://127.0.0.1:端口/#overview` 地址。监控台侧栏应显示「独立体验」。首次进入时，订阅、资讯和模型配置均为空。
2. 每次启动独立体验都会分配一个本机端口，使用当前检出中新的 `.runtime/demo-*` 数据目录和独立的浏览器存储。已有工作台可同时运行。体验实例从空白配置开始，公开来源查询无需 API Key、模型账号或供应商 SDK。也可以用浏览器无痕窗口查看首次进入的效果。
3. 体验结束时，在启动它的终端按 `Ctrl+C`。这只会结束当前体验服务。体验记录留在本次的 `.runtime/demo-*` 目录，每次重新启动独立体验都会从空白开始。

### 日常使用

如果准备在这台电脑上长期使用，并且端口 `8742` 空闲，安装依赖后运行 `npm start`，再打开[本机工作台](http://127.0.0.1:8742/#overview)。使用同一个浏览器配置、同一个地址和同一份项目目录，可以在重启后继续使用之前的订阅及运行记录。若这台电脑已经在使用 `8742` 上的工作台，另一次试用请运行 `npm run demo`。

## 用网站完成一次资讯检索

以下用 `000001.SZ` 平安银行的公开公告演示。建议先完成检索，再按需要启用模型或邮件。

1. 打开「我的订阅」，点「新建订阅」，填写名称，例如「平安银行公告」。在「股票代码或名称」输入 `000001`，点选深交所的平安银行，确认它出现在「已选标的」中。
2. 「信息来源」勾选「巨潮资讯 / 深证信」。保持事件类型留空，「提醒范围」选「全部匹配事件」，勾选「站内通知」后点「保存订阅」。如使用沪市标的，例如 `600000.SH` 浦发银行，请选择「上海证券交易所」。
3. 打开「资讯记录」，在「按订阅检索资讯」选择刚创建的订阅，点「立即检索该订阅」。检查结果中的证券代码、来源、发布时间和订阅命中信息，再点「打开来源原文」核对公告。可以用标题、代码或来源搜索，也可按发布时间过滤。
4. 回到「监控台」，查看这条订阅的最新消息。需要管理规则时，在「我的订阅」编辑、暂停或删除。暂停后的规则仍可在「资讯记录」执行单次检索，已收录的记录仍可从全部资讯查询。

### 单独订阅产业或市场政策

1. 在「我的订阅 → 新建订阅 → 板块与市场」选「半导体与集成电路」或「AI 芯片」，并勾选「广东省政务服务和数据管理局」。跟踪资本市场政策时，另建一条订阅，选择「A 股市场」和「中国政府网」。
2. 这类订阅按政策主题匹配，单独保存即可。个股公告与公司新闻继续用股票代码和对应来源订阅。首次试查时可以将事件类型留空，提醒范围选「全部匹配事件」。
3. 在「资讯记录」选择相应订阅，点击「立即检索该订阅」，检查来源、匹配主题和原文。需要持续跟踪时，开启后台采集，并按需勾选「邮件推送」。

### 开启定时采集

在「模型与通知 → 资讯采集 Agent」选择 5、15、30 或 60 分钟，点击「开启持续采集」。默认间隔为 15 分钟。修改间隔后，点击「同步订阅和间隔」。监控台显示最近检索、下一次检查和新增条数，页面会随采集进度和资讯更新。

每个个股与来源组合，以及每个政策来源，首次自动检查最多收录三条命中记录，后续检查跟踪新增。页面关闭后，只要本机服务和电脑保持运行，采集仍会继续。电脑休眠、关机或服务退出时，采集暂停。

### 遇到问题时

| 现象 | 检查位置 |
| --- | --- |
| PowerShell 提示禁止运行 `npm.ps1` | 在 PowerShell 中使用 `npm.cmd ci`、`npm.cmd run demo` 或 `npm.cmd start`。 |
| 浏览器打不开工作台 | 确认 `npm ci` 执行成功、启动终端仍在运行并使用终端打印的完整地址。 |
| 找不到资讯或检索报错 | 核对股票或政策主题与来源的组合，暂时清空事件类型和发布时间筛选，再在「来源状态」查看最后一次检索的结果。 |
| 页面显示新增 0 条 | 查看「来源状态」及近期记录。来源可能已检索成功，本次没有新的匹配资讯。 |

研究计划、阶段任务和验收标准见 [GitHub 路线图](https://github.com/moment-cloud/market-news-workbench/issues/1)。

## 邮件通知

在 Windows 本机打开「模型与通知」，填写 SMTP 服务器、发件邮箱、发件授权码和收件邮箱。使用 QQ 邮箱发信时，可在 QQ 邮箱设置中启用 SMTP 并生成授权码，服务器填写 `smtp.qq.com`，端口选 `465`。点击「保存发信设置」和「发送一封测试邮件」，再到收件邮箱确认实际到件。 [QQ 邮箱授权说明](https://hiflow.tencent.com/document/applications/qq-mail/)

在「我的订阅」为所需规则勾选「邮件推送」。首轮自动检查用于建档，之后只有后台采集新发现并入库的匹配资讯才会进入邮件队列。选择「命中后立即提醒」时，在发现新匹配的当轮投递。选择「每日汇总」时，于北京时间 20:00 投递。手动检索及手动补录的历史记录不触发邮件，已有记录也不补发。邮件附标题、发布时间、命中订阅和原文链接。Choice 资料留在本机。

通知页显示待处理、SMTP 已接受和失败的资讯条数。凭据由 Windows DPAPI 按当前账户加密保存。SMTP 的接收确认表示服务器接受了邮件，实际到件以收件箱为准。

## 接入外部模型

模型配置与来源权限分别管理。启用模型后，后台只接受模型调用 `search_public_disclosures` 时返回的订阅任务。后台从相应来源取得记录，核对证券代码或按已支持的政策主题匹配，记录实际使用的检索模型。

- **Windows 页面配置**。在「模型与通知」选择 OpenAI 或智谱，从下拉列表选择本人账号可用的模型，填写 API Key，依次点「保存新模型」「测试连接（消耗 API 额度）」「启用此模型」。密钥由 Windows DPAPI 按当前 Windows 用户加密保存。
- **进程环境配置**。在运行 `npm start` 前设置 `NEWS_AGENT_MODEL_PROVIDER`（`openai` 或 `zhipu`）、`NEWS_AGENT_MODEL_ID`、`NEWS_AGENT_MODEL_API_KEY`。三个值齐备时，环境配置可作为默认分析模型，适用于 Linux、macOS 和外部部署的进程管理器。独立体验从空白模型配置启动。

「模型与通知」报告最近一轮的检索方式。模型工具调用失败时，工作台回退到直接查询来源并说明原因。摘要只接收公开消息的标题、时间、证券代码和已知来源信息，每轮最多分析三条。

「模型调用凭证」分别展示连接测试、检索和摘要的最近一次服务商响应，包含官方 API、请求及响应的模型 ID、请求编号和接收时间。若服务商提供的是响应编号或未提供模型 ID，界面会如实标注。凭证只保存在本机运行目录。

## 来源范围

| 来源 | 采集范围 | 接入方式 |
| --- | --- | --- |
| [上海证券交易所](https://www.sse.com.cn/) | 支持范围内的沪市 A 股公开公告 | 读取按证券组织的公开公告列表，保留公告 PDF 原文链接 |
| [巨潮资讯公开公告](https://www.cninfo.com.cn/new/commonUrl?url=disclosure%2Flist%2Fnotice) | 支持范围内的深市 A 股近 90 天公开公告 | 核对公告所属证券代码，保留官方 PDF 链接 |
| [NVIDIA 新闻室](https://investor.nvidia.com/investor-resources/rss/default.aspx) | 该发布方的公司官方新闻稿 | 读取官方 RSS，保留新闻稿原文链接 |
| [广东省政务服务和数据管理局通知公告](https://zfsg.gd.gov.cn/zwgk/gggs/index.html) | 半导体与集成电路、AI 芯片政策主题 | `gd-policy` 读取局方公开通知和政策，保留原文链接 |
| [中国政府网要闻](https://www.gov.cn/yaowen/liebiao/) | A 股市场政策主题 | `gov-policy` 读取公开要闻中的国务院会议及相关政策，保留原文链接 |
| [SEC EDGAR](https://www.sec.gov/search-filings/edgar-application-programming-interfaces) | 纳斯达克、纽交所、NYSE American 美股的主要公司申报 | 在「来源状态」填联系邮箱并测试通过后，按交易所和代码核对公司编号，保留申报时间与原文 |
| [上海期货交易所](https://www.shfe.com.cn/) | 沪银主力、有色金属相关公开公告 | 读取公告标题、编号和日期，入口指向交易所官网，记录留在本机 |
| [SATO Technologies 发行人发布](https://www.tmxnewsfile.com/company/8298/SATO-Technologies-Corp.) | `TSXV:SATO` 新闻稿 | 读取发行人在 TMX Newsfile 的公开 RSS，保留发行稿链接，记录留在本机 |
| [金十数据官方 MCP](https://mcp.jin10.com/app/doc.html) | 获授权后的 A 股市场快讯 | 在「来源状态」保存个人 Token 并确认资料使用范围，成功取到样本后可订阅，记录留在本机 |
| [Techmeme RSS](https://www.techmeme.com/feed.xml) | AI 芯片、半导体与集成电路科技报道索引 | 保留标题、索引时间和 Techmeme 链接，在本机查看 |
| [FXStreet RSS](https://xml.fxstreet.com/news/forex-news/index.xml) | 国际现货白银、有色金属相关报道 | 保留标题、时间和来源链接，在本机查看 |
| [白银协会 RSS](https://silverinstitute.org/category/press-releases/feed/) | 国际白银供需、投资与研究发布 | 保留标题、时间和来源链接，在本机查看 |
| [CME Group RSS](https://www.cmegroup.com/rss.html) | CME 清算通知 | 在「板块与市场」选「CME 清算通知」。保留原始标题、署名、链接和 RSS 时间，条目随当前订阅读取，仅显示在本机内存。RSS 标注可能是生效时间，工作台按收到的时间排列这些通知 |
| [AP Media API](https://developer.ap.org/ap-media-api/) | 获授权后的 A 股市场、半导体与集成电路报道 | 已实现套餐内文本搜索。在「来源状态」验证 Live API Key 和许可后开放订阅 |
| [微博官方 CLI](https://open.weibo.com/cli/quickstart) | 获授权后的半导体公开博文 | 从官方搜索取公开博文编号和时间。在「来源状态」验证 Token 与检索权限后开放订阅 |
| [东方财富 Choice](https://quantapi.eastmoney.com/Upload/EMQuantAPI_Python.html) | 已验证权限的个股资讯 | 可选。需官方 Python SDK 和资讯账号权限，元数据留在本机 |

公开采集依赖上游网页及 RSS 的更新频率与可用性，断线后的覆盖范围取决于上游仍可读取的记录。运行版保留最近入库的 2,000 条资讯。App 推送仍在规划中。

### 授权来源与候选入口

- **SEC EDGAR**。公开读取 API 无需密钥。填写有效联系邮箱后，点击「验证 SEC 联通」。邮箱存于本机，访问 SEC 时随 `User-Agent` 发送，以遵守公平访问要求。验证后，按交易所和股票代码订阅 SEC EDGAR。 [SEC 公平访问说明](https://www.sec.gov/search-filings/edgar-search-assistance/accessing-edgar-data)
- **Choice**。申请量化接口试用时确认包含 `CFN/companynews`，再安装官方 SDK，使用获授权的 API Key 在本机「来源状态」验证。试用和权限可向客户经理或 **400-620-1818** 咨询。 [申请试用](https://quantapi.eastmoney.com/vuepage/#/tryuse?from=web) · [权限开通](https://quantapi.eastmoney.com/AIGuide/PromotionPage?from=web) · [SDK 下载](https://quantapi.eastmoney.com/Download?from=web)
- **Wind**。通过 Client API 页面申请试用。持续运行的后台服务可向 Wind 咨询 Server API 的个股新闻舆情权限。 [Client API 试用](https://www.wind.com.cn/portal/zh/ClientApi/index.html) · [Server API](https://www.wind.com.cn/portal/zh/WDS/sapi.html)
- **金十数据**。在官方 MCP 平台激活个人 Token。确认账号允许周期性读取并在本机保存及展示后，在 Windows「来源状态」保存 Token，点「验证金十资讯权限」。成功读到样本后，可在「A 股市场」订阅中选择金十。Token 按当前 Windows 账户加密保存。 [MCP 开通](https://mcp.jin10.com/app/) · [接入指南](https://mcp.jin10.com/app/doc.html) · [商务联系](https://www.jin10.com/about/index.html)
- **财联社**。公开电报可浏览，机构供数可联系 `cls_tob@cls.cn`，内容授权可联系 `copyright@cls.cn`。 [公开电报](https://www.cls.cn/telegraph) · [机构及版权合作](https://image.cls.cn/html/business/cooperation_671.html)
- **东方财富股吧**。个股讨论区可手动打开，公开资料尚未确认帖子供数接口。可向东方财富数据服务咨询，并核对社区内容的授权要求。 [个股讨论区样本](https://guba.eastmoney.com/list,600162.html) · [数据服务](https://choice.eastmoney.com/product/datacenter) · [社区规则](https://gubaf10.eastmoney.com/gltl.aspx)
- **美联社**。需要 Live API Key、套餐中的文本搜索权限及本机留存展示许可。收到可核验的样本后开放订阅。 [授权申请](https://www.ap.org/content/subscriptions/) · [访问模式](https://api.ap.org/media/v/docs/Access_Modes.htm)
- **微博**。通过开放平台做开发者认证、开通服务并完成设备 OAuth 授权。工作台通过固定的官方 `search statuses/limited` 查询半导体，调用消耗账号额度。令牌通过「来源状态」在本机录入。 [官方准备流程](https://open.weibo.com/cli/quickstart)
- **钢之家**。官方列有数据端口和定制 XML 服务。需要合同提供供数地址、字段、更新频率和许可条款。 [钢之家数据端口](https://www.steelhome.cn/data/) · [XML 服务说明](https://steelhome.cn/en/service.php)
- **雪球**。需要平台授权的社区帖子接口，使用协议限制自动访问、缓存和未经授权的 AI 使用。 [雪球使用协议](https://xueqiu.com/about/terms)
- **Google Finance**。行情网页供人工查阅。Google 表格 `GOOGLEFINANCE` 有自己的用途和访问限制，目前未核实能在这个应用里使用的官方资讯 API。 [Google Finance 使用条款](https://www.google.com/intl/en/googlefinance/disclaimer/)
- **CME 实时行情与历史结算**。独立于已接入的清算公告，需通过 CME 数据服务开通。 [官方 RSS 阅读条款](https://www.cmegroup.com/rss-terms-and-conditions.html) · [CME 数据服务](https://dataservices.cmegroup.com/pages/home)

## 实现与验证

```mermaid
flowchart LR
  A[定时任务或按订阅检索] --> B[模型请求调用检索工具]
  B --> C[查来源记录并核对证券或政策主题]
  A -->|无模型或模型异常| C
  C --> D[保存来源记录]
  D --> E[站内资讯记录]
  D --> F[外部模型整理公开消息]
  D --> G[按订阅设置投递邮件]
  F --> E
```

| 位置 | 职责 |
| --- | --- |
| [`server/index.cjs`](server/index.cjs) | 本机 HTTP 服务及配置接口 |
| [`server/runtime.cjs`](server/runtime.cjs) | 订阅、调度、去重、采集记录与模型调用 |
| [`server/mail.cjs`](server/mail.cjs)、[`server/mail-queue.cjs`](server/mail-queue.cjs) | SMTP 投递、通知队列和发信结果 |
| [`server/sse.cjs`](server/sse.cjs)、[`server/szse.cjs`](server/szse.cjs)、[`server/nvidia.cjs`](server/nvidia.cjs) | 公开公告与官方新闻稿适配器 |
| [`server/policy.cjs`](server/policy.cjs) | 广东省政务服务和数据管理局及中国政府网政策采集 |
| [`server/sec.cjs`](server/sec.cjs)、[`server/shfe.cjs`](server/shfe.cjs)、[`server/sato.cjs`](server/sato.cjs) | SEC 公开申报、交易所通知及 SATO 发行人新闻稿 |
| [`server/jin10.cjs`](server/jin10.cjs) | 金十官方 MCP 通信与 A 股快讯匹配 |
| [`server/media-feeds.cjs`](server/media-feeds.cjs)、[`server/metals-feeds.cjs`](server/metals-feeds.cjs) | 科技新闻索引、市场报道与金属主题 RSS |
| [`server/ap.cjs`](server/ap.cjs)、[`server/weibo.cjs`](server/weibo.cjs) | AP 授权文本搜索与微博官方读接口 |
| [`server/providers.cjs`](server/providers.cjs)、[`server/search-plan.cjs`](server/search-plan.cjs)、[`server/enrichment.cjs`](server/enrichment.cjs) | 模型请求、密钥保护、工具调用验证与摘要校验 |
| [`assets/`](assets/) | 工作台界面、来源状态和证券名录 |

```sh
npm test
```

自动化测试使用固定输入验证接入、匹配、去重、重启后的定时采集及失败处理。真实来源的可用性可用「立即检查」验证，真实模型连通性由配置页的连接测试确认。服务仅监听本机回环地址 `127.0.0.1`。密钥、运行状态、日志和可选供应商 SDK 位于本机运行目录，Git 忽略该目录。
