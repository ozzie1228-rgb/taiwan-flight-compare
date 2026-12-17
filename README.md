# 台灣出發航程規劃

靜態網站（GitHub Pages）。價格分兩種，網頁上都有標示：

- **近期搜尋價**：GitHub Actions 每天（台灣時間 02:17）透過 Travelpayouts／Aviasales Data API 抓取「使用者近幾天實際搜尋到的票價快取」，存在 `data/fares/`。航班與起降時間是真的，但價格不是即時報價：最便宜的票常很快售完或漲價，點進平台看到的價格多半較高。
- **估價**：查不到實際票價的航線或日期，才以模型估算，並標「≈」或「估價」。

## 啟用實際票價（一次性設定）

1. 到 travelpayouts.com 免費註冊，加入 Aviasales 計畫，在個人資料的 API token 區取得權杖。
2. 在本儲存庫 Settings → Secrets and variables → Actions → New repository secret，名稱填 `TRAVELPAYOUTS_TOKEN`，值貼上權杖。
3. 到 Actions → 「更新實際票價」→ Run workflow 立即執行一次（之後每天自動更新）。

## 為什麼旅行社的價格仍可能不同

雄獅、易遊網、Trip.com 等各自用不同票種、手續費與當下艙位報價；快取票價也可能在 48 小時內變動。最準的是點「以此價格前往訂購」到結帳頁確認。
