(() => {
  "use strict";

  const targets = [
    { id: "shfe-ag", label: "沪银主力", code: "SHFE:AG", kind: "instrument", memberOf: ["nonferrous"] },
    { id: "xag-usd", label: "国际现货白银", code: "XAG/USD", kind: "instrument", memberOf: ["nonferrous"] },
    { id: "comex-si", label: "COMEX 白银期货", code: "COMEX:SI", kind: "instrument", memberOf: ["nonferrous"] },
    { id: "stock:TSXV:SATO", label: "SATO Technologies", code: "TSXV:SATO", kind: "instrument", assetType: "stock", market: "TSXV", symbol: "SATO", aliases: ["SATO Technologies Corp."] },
    { id: "ai-chips", label: "AI 芯片", code: "AI 芯片主题", kind: "sector" },
    { id: "semiconductors", label: "半导体与集成电路", code: "产业政策主题", kind: "sector", aliases: ["半导体", "芯片", "国产芯片", "集成电路"] },
    { id: "a-share-market", label: "A 股市场", code: "资本市场政策主题", kind: "sector", aliases: ["资本市场", "股市", "稳市", "国家队"] },
    { id: "ev-battery", label: "新能源车电池", code: "国证 980032", kind: "sector" },
    { id: "nonferrous", label: "有色金属", code: "有色金属主题", kind: "sector" },
    { id: "cme-notices", label: "CME 清算通知", code: "CME 通知主题", kind: "sector", aliases: ["CME", "交易所通知", "清算公告"] },
  ];

  // Only sources supported by an adapter can be selected for new subscriptions.
  const sources = [
    { id: "nvidia", name: "NVIDIA 新闻室", type: "官方披露", status: "可联网", detail: "通过公司 RSS 检索 NVIDIA（NVDA）的公开新闻稿。", selectable: true, url: "https://investor.nvidia.com/investor-resources/rss/default.aspx" },
    { id: "cninfo", name: "巨潮资讯 / 深证信", type: "官方披露", status: "可联网", detail: "当前接入巨潮资讯深市公开公告，按证券代码查询。深证信是另行授权的数据服务。", selectable: true, url: "https://www.cninfo.com.cn/new/commonUrl?url=disclosure%2Flist%2Fnotice", linkLabel: "查看公开公告" },
    { id: "sse", name: "上海证券交易所", type: "官方披露", status: "可联网", detail: "可按沪市证券代码检索公开公告。", selectable: true, url: "https://www.sse.com.cn/" },
    { id: "gd-policy", name: "广东省政务服务和数据管理局", type: "官方政策", status: "可联网", detail: "跟踪局方的公开通知公告，覆盖半导体与集成电路、AI 芯片政策。", selectable: true, url: "https://zfsg.gd.gov.cn/zwgk/gggs/index.html", linkLabel: "查看通知公告" },
    { id: "gov-policy", name: "中国政府网", type: "官方政策", status: "可联网", detail: "跟踪中国政府网要闻中的国务院会议和政策，覆盖 A 股市场相关政策。", selectable: true, url: "https://www.gov.cn/yaowen/liebiao/", linkLabel: "查看中国政府网要闻" },
    {
      id: "choice", name: "东方财富 Choice", type: "付费信息", status: "待授权", selectable: false,
      detail: "申请量化试用时请确认包含个股资讯查询（CFN / companynews）。授权并取得 API Key 后，可在本机用证券代码验证。",
      url: "https://quantapi.eastmoney.com/vuepage/#/tryuse?from=web", linkLabel: "申请量化接口试用",
      accessLinks: [{ label: "资讯接口文档", url: "https://quantapi.eastmoney.com/Upload/EMQuantAPI_Python.html#资讯函数" }],
    },
    {
      id: "wind", name: "Wind", type: "付费信息", status: "待授权", selectable: false,
      detail: "待 Wind 开通个股新闻舆情和 API，确认自动查询、保存及展示权限后可按官方接口验证。",
      url: "https://www.wind.com.cn/portal/zh/WDS/sapi.html", linkLabel: "Wind Server API",
      accessLinks: [{ label: "Client API 试用与咨询", url: "https://www.wind.com.cn/portal/zh/ClientApi/index.html" }],
    },
    {
      id: "guba", name: "东方财富股吧", type: "社区", status: "待供数授权", selectable: false,
      detail: "个股讨论区可在线查看。自动跟踪帖子待东方财富确认供数接口、存储及展示权限。",
      url: "https://guba.eastmoney.com/", accessLinks: [{ label: "数据服务咨询", url: "https://choice.eastmoney.com/product/datacenter" }],
    },
    { id: "sec", name: "SEC EDGAR", type: "官方披露", status: "待填写联系邮箱", detail: "提供纳斯达克、纽约证券交易所和 NYSE American 的上市公司申报。请在本机配置联系邮箱并通过联通测试。", selectable: false, url: "https://www.sec.gov/search-filings/edgar-application-programming-interfaces", linkLabel: "SEC EDGAR API 说明" },
    { id: "shfe", name: "上海期货交易所", type: "交易所公告", status: "可联网", detail: "跟踪沪银主力、有色金属相关公开通知。只在本机展示标题和日期，可到上期所官网核对。", selectable: true, url: "https://www.shfe.com.cn/", linkLabel: "打开上期所官网" },
    { id: "sato", name: "SATO Technologies", type: "公司新闻稿", status: "可联网", detail: "通过 Newsfile 发行人 RSS 跟踪 TSX Venture 的 SATO Technologies（TSXV:SATO）。资讯元数据只在本机显示。", selectable: true, url: "https://corp.bysato.com/", linkLabel: "查看公司官网" },
    { id: "jin10", name: "金十数据", type: "快讯", status: "待 Token 和授权", detail: "已获厂商授权的账号可配置 Token，验证后用于 A 股市场订阅。资讯元数据只在本机显示。", selectable: false, url: "https://mcp.jin10.com/app/", linkLabel: "开通个人 Token", accessLinks: [{ label: "开放平台文档", url: "https://mcp.jin10.com/app/doc.html" }] },
    { id: "cls", name: "财联社", type: "快讯", status: "待机构供数", detail: "机构供数需由财联社提供获授权的接口、样例和账号。公开电报可浏览。", selectable: false, url: "https://image.cls.cn/html/business/cooperation_671.html", linkLabel: "机构业务与版权合作", accessLinks: [{ label: "查看公开电报", url: "https://www.cls.cn/telegraph" }] },
    { id: "ap", name: "美联社", type: "媒体", status: "待填写 API Key", detail: "已支持 AP Media API 的授权文本搜索。账号需有对应套餐及允许本机留存和展示的权利。验证后可订阅 A 股市场、半导体与集成电路。", selectable: false, url: "https://developer.ap.org/ap-media-api/", linkLabel: "AP Media API", accessLinks: [{ label: "内容许可", url: "https://www.ap.org/content/subscriptions/" }] },
    { id: "techmeme", name: "Techmeme", type: "媒体索引", status: "可联网", detail: "官方 RSS 跟踪 AI 芯片、半导体与集成电路。标题和时间来自 Techmeme 索引，原报道可从索引打开。", selectable: true, url: "https://www.techmeme.com/", linkLabel: "查看 Techmeme", accessLinks: [{ label: "官方 RSS", url: "https://www.techmeme.com/feed.xml" }] },
    { id: "xueqiu", name: "雪球", type: "社区", status: "需书面授权", detail: "使用协议限制自动采集、缓存和未经授权的 AI 使用。待雪球提供允许自动获取社区帖子的授权接口。", selectable: false, url: "https://xueqiu.com/about/terms", linkLabel: "雪球使用协议" },
    { id: "steelhome", name: "钢之家", type: "行情", status: "待 XML 供数", detail: "官方提供按合同定制的 XML 供数。持续采集需取得供数地址、字段样例及使用权限。", selectable: false, url: "https://www.steelhome.cn/data/", linkLabel: "钢之家数据端口", accessLinks: [{ label: "XML 服务说明", url: "https://steelhome.cn/en/service.php" }] },
    { id: "fxstreet", name: "FXStreet", type: "市场报道", status: "可联网", detail: "使用官方 RSS 跟踪白银/美元及匹配的有色金属报道。标题、发布时间和原文在本机阅读。", selectable: true, url: "https://www.fxstreet.com/news", linkLabel: "查看市场报道", accessLinks: [{ label: "官方 RSS", url: "https://xml.fxstreet.com/news/forex-news/index.xml" }] },
    { id: "google-finance", name: "Google Finance", type: "行情", status: "网页参考", detail: "可浏览行情。未核实适用于本工作台的官方新闻接口。站外存储和复用受 Google Finance 条款约束。", selectable: false, url: "https://www.google.com/finance/", accessLinks: [{ label: "官方数据使用条款", url: "https://www.google.com/intl/en/googlefinance/disclaimer/" }] },
    { id: "silver-institute", name: "白银协会", type: "行业机构", status: "可联网", detail: "读取官方 RSS，跟踪国际白银供需、投资和研究发布，保留原文链接。", selectable: true, url: "https://silverinstitute.org/", accessLinks: [{ label: "官方 RSS", url: "https://silverinstitute.org/category/press-releases/feed/" }] },
    { id: "weibo", name: "微博", type: "社区", status: "待认证和检索权限", detail: "已支持官方 CLI 博文搜索。需开发者认证、服务额度和设备 OAuth 授权，并实际验证搜索权限后可订阅半导体。", selectable: false, url: "https://open.weibo.com/cli/quickstart", linkLabel: "官方 CLI 和认证说明" },
    { id: "cme", name: "CME Group", type: "交易所公告", status: "可联网", detail: "官方清算通知 RSS 可供本机个人阅读。RSS 标注时间可能是生效日。COMEX 报价、结算及历史行情由专门数据服务提供。", selectable: true, url: "https://www.cmegroup.com/rss.html", linkLabel: "官方 RSS 与使用范围", accessLinks: [{ label: "CME 行情数据服务", url: "https://dataservices.cmegroup.com/pages/home" }] },
  ];

  const topics = [
    { id: "governance", label: "公司治理" },
    { id: "earnings", label: "财报与业绩" },
    { id: "operations", label: "订单与业务进展" },
    { id: "industry", label: "产业动态" },
    { id: "market", label: "行情与市场" },
    { id: "risk", label: "监管与风险" },
    { id: "community", label: "社区观点" },
  ];

  const topicLabels = Object.fromEntries(topics.map(({ id, label }) => [id, label]));

  window.monitorData = { targets, sources, events: [], topics, topicLabels };
})();
