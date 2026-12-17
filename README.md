# 台灣出發航程規劃

靜態網站（GitHub Pages）＋一支 Cloudflare Worker（即時票價轉接程式）。

- **即時票價**：使用者按「查詢即時票價」時，網站經由 `worker/`（Cloudflare Worker）向 SerpApi 的 Google 航班 API 查詢當下價格；選好去程與回程後列出航空官網與各訂票網站的即時報價，點選即前往該平台。金鑰只存在 Cloudflare，不會出現在網頁上。同一組條件 30 分鐘內重查會使用快取，不扣額度。
- **趨勢估價**：月曆、年度走勢、推薦出發日、前後 3 天比較表，是依淡旺季與連假推算的估價（標「≈」），只用來比較日期高低，不是可購買價格。

## 需要的 GitHub Secrets

| 名稱 | 用途 |
|---|---|
| `SERPAPI_KEY` | SerpApi 金鑰（免費方案每月 250 次） |
| `CLOUDFLARE_API_TOKEN` | 讓 GitHub Actions 部署 Worker（範本：Edit Cloudflare Workers） |
| `CLOUDFLARE_ACCOUNT_ID` | Cloudflare 帳號 ID |

設定好後，到 Actions →「部署即時票價轉接程式」→ Run workflow。部署成功會自動把 Worker 網址寫入 `data/api.json`，網站即啟用即時票價。
