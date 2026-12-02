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
    { id: "cls", name: "财联社", type: "快讯", status: "待授权", detail: "电报可公开浏览。持续供数、存储、站内展示和邮件转发，请向财联社机构业务或版权合作团队确认。", selectable: false, url: "https://image.cls.cn/html/business/cooperation_671.html", linkLabel: "机构业务与版权合作", accessLinks: [{ label: "查看公开电报", url: "https://www.cls.cn/telegraph" }] },
    { id: "ap", name: "美联社", type: "媒体", status: "未接入", detail: "可查公开财经报道及媒体原文。", selectable: false, url: "https://apnews.com/hub/business" },
    { id: "techmeme", name: "Techmeme", type: "媒体索引", status: "未接入", detail: "提供科技新闻索引，原稿由对应媒体发布。", selectable: false, url: "https://www.techmeme.com/river" },
    { id: "xueqiu", name: "雪球", type: "社区", status: "待授权", detail: "自动取得帖子或展示内容的授权待确认。", selectable: false, url: "https://xueqiu.com/" },
    { id: "steelhome", name: "钢之家", type: "行情", status: "未接入", detail: "提供产业及期货行情。", selectable: false, url: "https://www.steelhome.com/" },
    { id: "fxstreet", name: "FXStreet", type: "行情", status: "未接入", detail: "提供公开外汇和商品市场报道。", selectable: false, url: "https://www.fxstreet.com/" },
    { id: "google-finance", name: "Google Finance", type: "行情", status: "未接入", detail: "提供行情与相关资讯入口。", selectable: false, url: "https://www.google.com/finance/" },
    { id: "silver-institute", name: "白银协会", type: "行业机构", status: "未接入", detail: "发布商品市场供需研究。", selectable: false, url: "https://silverinstitute.org/" },
    { id: "weibo", name: "微博", type: "社区", status: "待授权", detail: "正式检索需核实开放平台认证、服务权限和授权范围。", selectable: false, url: "https://open.weibo.com/cli/manual/readiness", linkLabel: "开放平台接入说明" },
    { id: "cme", name: "CME Group", type: "交易所公告", status: "未接入", detail: "期货结算安排可公开查询，行情和历史结算数据需按使用场景开通。", selectable: false, url: "https://dataservices.cmegroup.com/pages/home", linkLabel: "CME 数据服务" },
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
