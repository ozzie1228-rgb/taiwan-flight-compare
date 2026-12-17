# 台灣出發航程規劃

靜態網站（GitHub Pages）＋一支 Cloudflare Worker（即時票價轉接程式）。

- **即時票價**：使用者按「查詢即時票價」時，網站經由 `worker/`（Cloudflare Worker）向 SerpApi 的 Google 航班 API 查詢當下價格；選好去程與回程後列出航空官網與各訂票網站的即時報價，點選即前往該平台。金鑰只存在 Cloudflare，不會出現在網頁上。同一組條件 30 分鐘內重查會使用快取，不扣額度。
- **趨勢估價**：月曆、年度走勢、推薦出發日、前後 3 天比較表，是依淡旺季與連假推算的估價（標「≈」），只用來比較日期高低，不是可購買價格。

## 轉接程式部署方式

`worker/` 由 Cloudflare Workers 的 GitHub 連動自動部署（Worker 名稱 `taiwan-flight-compare`，根目錄 `worker`）。每次推送到 `main` 會自動重新部署。

- SerpApi 金鑰設定在 Cloudflare：Worker → Settings → Variables and Secrets，名稱 `SERPAPI_KEY`，類型 Secret。
- 網站從 `data/api.json` 讀取轉接網址。
