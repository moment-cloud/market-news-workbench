(() => {
  "use strict";

  // A small, manually verified list for local lookup. Each row is
  // [market, symbol, display name, aliases, CIK if available].
  window.monitorSecurityRows = [
    // Shanghai Stock Exchange company profiles, keyed by COMPANY_CODE:
    // https://www.sse.com.cn/assortment/stock/list/info/company/index.shtml?COMPANY_CODE=600519
    // https://www.sse.com.cn/assortment/stock/list/info/company/index.shtml?COMPANY_CODE=601899
    // https://www.sse.com.cn/assortment/stock/list/info/company/index.shtml?COMPANY_CODE=600036
    // https://www.sse.com.cn/assortment/stock/list/info/company/index.shtml?COMPANY_CODE=600162
    ["SH", "600519", "贵州茅台", ["貴州茅台", "茅台", "Kweichow Moutai", "Moutai"]],
    ["SH", "601899", "紫金矿业", ["紫金礦業", "紫金", "Zijin Mining", "Zijin Mining Group"]],
    ["SH", "600036", "招商银行", ["招商銀行", "招行", "China Merchants Bank", "CMB"]],
    ["SH", "600162", "香江控股", ["深圳香江控股股份有限公司", "Shenzhen Heungkong Holding"]],

    // SZSE listing notices and CNINFO's official issuer profile:
    // https://www.szse.cn/disclosure/notice/company/t20180607_539221.html
    // https://www.szse.cn/disclosure/notice/company/t20110628_508636.html
    // https://irm.cninfo.com.cn/ircs/company/companyDetail?orgId=9900005965&stockcode=000333
    ["SZ", "300750", "宁德时代", ["寧德時代", "宁德时代 A 股", "CATL", "Contemporary Amperex Technology"]],
    ["SZ", "002594", "比亚迪", ["比亞迪", "比亚迪 A 股", "BYD", "BYD Company"]],
    ["SZ", "000333", "美的集团", ["美的集團", "美的", "Midea", "Midea Group"]],

    // Beijing Stock Exchange issuer filing with the current 920 code:
    // https://www.bse.cn/disclosure/2026/2026-02-27/a1cc751a80e94d42816cdd93c5691244.pdf
    ["BJ", "920068", "天工股份", ["江蘇天工", "江苏天工", "Jiangsu Tiangong Technology"]],

    // Individual issuer disclosures and the HKEXnews filing index:
    // https://www1.hkexnews.hk/listedco/listconews/sehk/2026/0603/2026060300698.pdf (CATL)
    // https://disc.static.szse.cn/disc/disk03/finalpage/2026-08-29/983d50d1-a589-41f2-ae8d-9e23855cd68a.PDF (BYD A/H)
    // https://www1.hkexnews.hk/search/titlesearch.xhtml?category=0&lang=EN&market=SEHK&stockId=6898 (Zijin)
    // https://www1.hkexnews.hk/listedco/listconews/sehk/2026/1105/2026110501130.pdf (Tencent)
    ["HK", "03750", "宁德时代", ["寧德時代", "宁德时代港股", "宁德时代 H 股", "CATL", "Contemporary Amperex Technology"]],
    ["HK", "01211", "比亚迪股份", ["比亞迪股份", "比亚迪", "比亞迪", "比亚迪港股", "比亚迪 H 股", "BYD", "BYD Company"]],
    ["HK", "02899", "紫金矿业", ["紫金礦業", "紫金", "紫金矿业港股", "紫金矿业 H 股", "Zijin Mining", "Zijin Mining Group"]],
    ["HK", "00700", "腾讯控股", ["騰訊控股", "腾讯", "騰訊", "Tencent", "Tencent Holdings"]],

    // SEC's issuer/ticker/exchange associations. CIK identifies the issuer,
    // so different classes can share a CIK.
    // https://www.sec.gov/files/company_tickers_exchange.json
    // https://www.sec.gov/Archives/edgar/data/1652044/000165204426000084/goog-20260930.htm (Alphabet classes)
    // https://www.sec.gov/Archives/edgar/data/1334933/000143774926031414/uec20260731_10k.htm (UEC listing)
    ["NASDAQ", "NVDA", "英伟达", ["英偉達", "輝達", "辉达", "NVIDIA", "NVIDIA Corporation"], "0001045810"],
    ["NASDAQ", "AAPL", "苹果", ["蘋果", "苹果公司", "蘋果公司", "Apple", "Apple Inc"], "0000320193"],
    ["NASDAQ", "MSFT", "微软", ["微軟", "Microsoft", "Microsoft Corporation"], "0000789019"],
    ["NASDAQ", "AMD", "AMD", ["超威半导体", "超微半導體", "Advanced Micro Devices"], "0000002488"],
    ["NASDAQ", "TSLA", "特斯拉", ["Tesla", "Tesla Inc"], "0001318605"],
    ["NASDAQ", "GOOGL", "Alphabet A 类股", ["Alphabet", "谷歌", "Google", "谷歌 A 股", "Alphabet Class A"], "0001652044"],
    ["NASDAQ", "GOOG", "Alphabet C 类股", ["Alphabet", "谷歌", "Google", "谷歌 C 股", "Alphabet Class C"], "0001652044"],
    ["NASDAQ", "AMZN", "亚马逊", ["亞馬遜", "Amazon", "Amazon.com"], "0001018724"],
    ["NASDAQ", "AVGO", "博通", ["Broadcom", "Broadcom Inc"], "0001730168"],
    ["NASDAQ", "META", "Meta Platforms", ["Meta", "Facebook", "脸书", "臉書"], "0001326801"],
    ["NYSE", "BRK-A", "伯克希尔·哈撒韦 A 类股", ["伯克希尔", "波克夏", "巴菲特公司", "Berkshire Hathaway", "Berkshire Hathaway Class A", "BRK.A"], "0001067983"],
    ["NYSE", "BRK-B", "伯克希尔·哈撒韦 B 类股", ["伯克希尔", "波克夏", "巴菲特公司", "Berkshire Hathaway", "Berkshire Hathaway Class B", "BRK.B"], "0001067983"],
    ["NYSE", "JPM", "摩根大通", ["JPMorgan Chase", "JP Morgan", "J.P. Morgan"], "0000019617"],
    ["NYSE", "LLY", "礼来", ["禮來", "礼来制药", "Eli Lilly", "Eli Lilly and Company"], "0000059478"],
    ["NYSEAMERICAN", "UEC", "Uranium Energy", ["Uranium Energy Corp"], "0001334933"],
  ];
})();
