(() => {
  "use strict";

  const targets = [
    { id: "shfe-ag", label: "沪银主力", code: "SHFE:AG", kind: "instrument", memberOf: ["nonferrous"] },
    { id: "xag-usd", label: "国际现货白银", code: "XAG/USD", kind: "instrument", memberOf: ["nonferrous"] },
    { id: "comex-si", label: "COMEX 白银期货", code: "COMEX:SI", kind: "instrument", memberOf: ["nonferrous"] },
    { id: "ai-chips", label: "AI 芯片", code: "AI 芯片主题", kind: "sector" },
    { id: "ev-battery", label: "新能源车电池", code: "国证 980032", kind: "sector" },
    { id: "nonferrous", label: "有色金属", code: "有色金属主题", kind: "sector" },
  ];

  // Only sources supported by an adapter can be selected for new subscriptions.
  const sources = [
    { id: "nvidia", name: "NVIDIA 新闻室", type: "官方披露", status: "可联网", detail: "通过公司 RSS 检索 NVIDIA（NVDA）的公开新闻稿。", selectable: true, url: "https://investor.nvidia.com/investor-resources/rss/default.aspx" },
    { id: "cninfo", name: "巨潮资讯 / 深证信", type: "官方披露", status: "可联网", detail: "可按深市证券代码查询近期公开公告。深证信的数据服务另有授权。", selectable: true, url: "https://www.cninfo.com.cn/new/commonUrl?url=disclosure%2Flist%2Fnotice", linkLabel: "查看公开公告" },
    { id: "sse", name: "上海证券交易所", type: "官方披露", status: "可联网", detail: "可按沪市证券代码检索公开公告。", selectable: true, url: "https://www.sse.com.cn/" },
    {
      id: "choice", name: "东方财富 Choice", type: "付费信息", status: "待授权", selectable: false,
      detail: "申请量化试用时请确认包含个股资讯查询（CFN / companynews）。授权并取得 API Key 后，可在本机用证券代码验证。",
      url: "https://quantapi.eastmoney.com/vuepage/#/tryuse?from=web", linkLabel: "申请量化接口试用",
      accessLinks: [{ label: "资讯接口文档", url: "https://quantapi.eastmoney.com/Upload/EMQuantAPI_Python.html#资讯函数" }],
    },
    {
      id: "wind", name: "Wind", type: "付费信息", status: "待授权", selectable: false,
      detail: "个股新闻舆情和 Server API 需要向 Wind 申请相应的使用权限。",
      url: "https://www.wind.com.cn/portal/zh/WDS/sapi.html", linkLabel: "Wind Server API",
      accessLinks: [{ label: "Client API 试用与咨询", url: "https://www.wind.com.cn/portal/zh/ClientApi/index.html" }],
    },
    {
      id: "guba", name: "东方财富股吧", type: "社区", status: "待供数授权", selectable: false,
      detail: "公开股吧可浏览。自动跟踪帖子需要确认数据接口和使用范围。",
      url: "https://guba.eastmoney.com/", accessLinks: [{ label: "数据服务咨询", url: "https://choice.eastmoney.com/product/datacenter" }],
    },
    { id: "sec", name: "SEC EDGAR", type: "官方披露", status: "未接入", detail: "可在 SEC 查询公司申报及收件时间。", selectable: false, url: "https://www.sec.gov/about/rss-feeds" },
    { id: "shfe", name: "上海期货交易所", type: "官方披露", status: "未接入", detail: "公开交易所通知，行情数据另有使用条件。", selectable: false, url: "https://www.shfe.com.cn/" },
    { id: "sato", name: "SATO Technologies", type: "官方披露", status: "未接入", detail: "数据中心运营商的公开消息。", selectable: false, url: "https://corp.bysato.com/" },
    { id: "jin10", name: "金十数据", type: "快讯", status: "待授权", detail: "自动供数、存储和展示授权待确认。", selectable: false, url: "https://mcp.jin10.com/app/doc.html" },
    { id: "cls", name: "财联社", type: "快讯", status: "待授权", detail: "商业推送与展示范围待确认。", selectable: false, url: "https://www.cls.cn/telegraph" },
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
