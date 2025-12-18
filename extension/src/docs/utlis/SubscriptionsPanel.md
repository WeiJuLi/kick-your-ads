# SubscriptionsPanel 功能流程

## 1. Extension 載入 Subscription List

- 搜尋前 200 封（使用 `category:promotions` 搜尋，因為 `has:list-unsubscribe` 查詢不準確）
- 顯示進度：顯示 "1-200" 批次範圍，以及處理進度 "Processing X / 200 emails"
- 分階段載入：處理完每批郵件後立即顯示結果，用戶無需等待全部完成
- 按發送者分組（每個 address 只出現一次）
- 統計每個 address 的信件數量
- 過濾掉已在 unsubscribe list 中的地址
- 按信件數量排序（降序，跨批次排序）
- 顯示列表

↓

## 2. 用戶點擊某個 address 的 checkbox

- 標記該 address 為已選取
- 觸發 Gmail Filter
  → 在 Gmail UI 中顯示該 address 的所有郵件
  → 單選：URL: #search/from%3A{email}
  → 多選：URL: #search/from%3A{email1}%20OR%20from%3A{email2}（支援多個 addresses）

↓

## 3. 用戶點擊 Unsubscribe 按鈕（底部）

- 對所有已勾選的 address（可多選多個 addresses）：
  - 取消該 address 郵件訂閱
    （即使該 address 有數十封郵件，只需要按一次 Unsubscribe）
  - 加入 unsubscribe list（storage）
  - 從 UI list 移除該 address

↓

## 4. 用戶點擊 Extension delete 按鈕（底部）

- 對所有已勾選的 address（可多選多個 addresses）：
  - 搜尋每個 address 的所有郵件（不限於當前批次）
    - 使用 Gmail API 搜尋：`from:{email}`
    - 支援分頁搜尋（如果郵件數量很多）
    - 收集所有 messageIds
  - 顯示確認訊息：
    - 顯示已載入的郵件數量（參考用）
    - 顯示將要刪除的總郵件數量
    - 提示將搜尋並刪除所有郵件
  - 用戶確認後，分批刪除（每批最多 1000 個 messageIds）
    - Gmail API batchModify 限制：一次最多 1000 個 messageIds
    - 如果超過 1000 個，自動分批處理
    - API 呼叫次數：
      - 搜尋：每個 address 1 次 `messages.list`（可能需要多次分頁）
      - 刪除：Math.ceil(messageIds 總數 / 1000) 次 `messages.batchModify`
    - 例如：3 個 address，共 1200 封郵件
      - 搜尋：3 次 API 呼叫
      - 刪除：2 次 API 呼叫（1000 + 200）
  - 刪除完成後從 UI list 移除該 address
  - 顯示成功訊息

↓

## 5. 用戶點擊 "Load More" 並顯示目前批次處理的數量

- 顯示格式：顯示 "1-200"、"201-400"、"401-600" 等批次範圍
- 檢查 nextPageToken

  - null/undefined → 無任何舉動（隱藏按鈕）
  - 存在 → 載入下一批 200 封

- 處理新批次：
  - 過濾掉已在 unsubscribe list 中的地址
  - 檢查是否與現有項目重複（相同 email）
    - 重複 → 合併：更新 count，合併 messageIds
    - 不重複 → 新增項目
  - 重新排序整個合併後的列表（跨批次排序）

---

## 批次處理優化

### 分階段載入機制

為了平衡 API 速率限制和用戶體驗，採用分階段載入：

1. **搜尋階段**：使用 `category:promotions` 搜尋前 200 封郵件（約 1-2 秒）
2. **處理階段**：將 200 封郵件分成多個小批次處理
   - 每批處理 20 封郵件
   - 並發數：2（同時處理 2 封郵件）
   - 批次間延遲：500ms
3. **顯示階段**：每處理完一批就立即更新 UI，用戶無需等待全部完成

### 為什麼不一次搜尋 1000 封？

**Gmail API 限制：**

- `messages.list` 的 `maxResults` 參數：
  - 預設值：100
  - 最大值：500（不是 1000）
- 如果要搜尋 1000 封，需要：
  - 第 1 次：maxResults=500，取得 nextPageToken
  - 第 2 次：maxResults=500，使用 pageToken
  - 總計：2 次 API 呼叫

**性能影響：**

1. **API 配額消耗**

   - 每次 `messages.list` = 1 次 API 請求
   - 搜尋 1000 封 = 2 次 API 請求
   - 搜尋 100 封 = 1 次 API 請求
   - 配額消耗：2 倍

2. **處理時間**

   - 搜尋 1000 封後，還需要 `getEmailBatch` 取得詳情
   - 1000 封需要多次 `getEmailBatch`（每次最多 50-100 封）
   - 總處理時間：可能 5-10 秒或更長

3. **用戶體驗**
   - 一次載入 1000 封：用戶需要等待較長時間
   - 分批載入 100 封：用戶可以立即看到結果，按需載入更多

**目前做法：**

- **每次 200 封**（已採用，優化後）
  - API 呼叫：1 次 `messages.list`（maxResults=200）
  - 搜尋策略：使用 `category:promotions`（因為 `has:list-unsubscribe` 查詢不準確）
  - 處理方式：分階段載入，每批 20 封郵件，並發 2 個，批次間延遲 500ms
  - 處理時間：第一批結果約 10-20 秒內顯示，全部處理完約 2-3 分鐘
  - 顯示進度：1-200、201-400、401-600 等，以及 "Processing X / 200 emails"
  - 優點：
    - 快速響應：用戶 10-20 秒內看到第一批結果
    - 分階段顯示：邊處理邊顯示，用戶無需等待全部完成
    - 減少速率限制：較小的批次和延遲避免 429 錯誤
    - 更好的用戶體驗：可以立即使用已顯示的結果
  - 缺點：需要更多次點擊 "Load More"（但用戶體驗更好）

---

## 資料結構

### SubscriptionItem（UI List 中的項目）

- brand: string - 發送者名稱
- email: string - 發送者 email（唯一識別）
- domain: string - 發送者 domain
- logoUrl?: string - Logo URL
- messageIds: string[] - 該發送者的所有郵件 ID（用於排序和刪除）
- unsubscribeLink?: string - 退訂連結
- count = messageIds.length（內部使用，不顯示）

### UnsubscribedAddress（Storage 中的項目）

- email: string - 唯一識別
- domain: string
- unsubscribedAt: number - unsubscribe 的時間戳記
- unsubscribeLink?: string - 退訂連結

---

## 關鍵邏輯

1. **分組與去重**

   - 相同 email 的郵件會合併成一個項目
   - 每個 address 在 UI 中只出現一次

2. **Unsubscribe 操作**

   - 針對已勾選的 address（可多選）
   - 每個 address 只需執行一次 unsubscribe
   - 執行後立即從 UI 移除

3. **Load More 合併**

   - 新批次中如果出現已存在的 email → 合併（更新 count，合併 messageIds）
   - 合併後重新排序整個列表（跨批次排序）

4. **排序規則**
   - 按總信件數量降序（messageIds.length）
   - 跨批次排序（合併所有已載入的批次後排序）
