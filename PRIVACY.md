# Privacy Policy — CoursePilot 课伴

**Effective Date:** 2026-12-11

CoursePilot ("the Extension") is an open-source browser extension for Chrome and Microsoft Edge. We respect your privacy and built the Extension with a strict local-first architecture.

---

## English Version

### 1. Summary
- **Zero Developer Data Collection:** The Extension has no developer-operated backend servers, telemetry, analytics, or crash-reporting services. The developer does not collect, access, store, sell, or share any of your personal information or browsing data.
- **Local Storage Only:** All configuration data stays on your device.
- **On-Demand Only:** The Extension does not passively inject scripts or scrape pages in the background. It only reads webpage content when you explicitly trigger an action.

### 2. Data Stored Locally on Your Device
All settings and preferences are stored strictly inside your browser's local storage (`chrome.storage.local`, restricted to `TRUSTED_CONTEXTS`):
- User-configured AI API profiles (Base URL, API key, model name, and parameters)
- Extension preferences (such as web AI handoff targets and chunking settings)
- Custom site extraction rules (JSON domain and CSS selector configurations)

Temporary payloads for user-triggered actions (such as selected text from the context menu) are passed transiently through `chrome.storage.session` between the service worker and the side panel, and are cleared when the browser session ends.

### 3. Website Content & Third-Party AI Services
The Extension accesses webpage content **only upon explicit user action** (clicking the extract or screenshot buttons, using the region picker, pressing `Alt + Q`, or selecting the context menu item `CoursePilot：解析选中题目`):
- **Web Free Mode (Default):** Extracted question text (with prompt formatting) or a visible viewport PNG screenshot is written locally to your clipboard and a user-selected web AI chat window (such as DeepSeek, Kimi, Doubao, ChatGPT, Gemini, or a custom URL) is opened for you to paste manually. No data is sent automatically by the Extension to any remote API.
- **API Mode:** When you configure your own OpenAI-compatible API key and trigger solving or follow-up questions, the extracted question text (and optional public images or viewport screenshot when visual mode is enabled) is sent directly from your browser to the API endpoint you configured. Data transmitted to that endpoint is governed by the privacy policy of the AI provider you chose.

### 4. No Remote Code
All JavaScript and CSS executed by CoursePilot are fully bundled within the extension package. The Extension does not load remote scripts or WebAssembly, and does not use `eval()`.

### 5. Permissions Overview
- `storage`: Saves API profiles, preferences, and site rules locally (`chrome.storage.local`) and passes transient user-triggered payloads (`chrome.storage.session`).
- `activeTab`: Accesses the active tab's hostname, extracts visible question content, or captures a visible viewport screenshot strictly on user trigger.
- `scripting`: Injects the bundled extraction and region-picker scripts/styles on demand into the active tab and its frames.
- `sidePanel`: Renders the Extension's native side panel UI alongside your active tab.
- `contextMenus`: Adds a single right-click menu option (`CoursePilot：解析选中题目`) for highlighted text.
- `<all_urls>` (Host Permissions): Allows on-demand extraction across arbitrary learning/quiz websites (including nested iframes and shadow DOM), direct API requests to user-configured OpenAI-compatible endpoints, and fetching referenced public images when visual solving is explicitly enabled.

### 6. Data Control & Deletion
You have full control over your local data:
- You can edit or delete API keys, preferences, and site rules at any time in the Extension's **Settings** tab.
- Uninstalling the Extension from your browser immediately removes all data stored in `chrome.storage.local` and `chrome.storage.session`.

### 7. Changes & Contact
If this Privacy Policy is updated, the latest version will be published in the repository. For questions or feedback, please open an issue on GitHub:
- GitHub Issues: https://github.com/UnC1ear/CoursePilot/issues

---

## 中文版本（隐私政策）

**生效日期：** 2026-12-11

CoursePilot 课伴（以下简称“本扩展”）是一款面向 Chrome 与 Microsoft Edge 的开源浏览器扩展。我们高度重视您的隐私，并采用严格的**本地优先（Local-First）**架构设计。

### 1. 核心原则
- **开发者零数据收集**：本扩展不设任何开发者后端服务器，不含遥测、统计分析或崩溃上报功能。开发者不会收集、访问、存储、出售或向任何第三方共享您的个人信息或浏览记录。
- **仅限本地存储**：所有配置信息均仅保存在您的本地设备中。
- **仅在主动触发时运行**：本扩展不会在页面加载时被动注入脚本，也不会在后台抓取任何网页内容；仅当您主动触发操作时才读取当前页面题目信息。

### 2. 本地存储的数据
以下配置与偏好仅保存在您浏览器本地的 `chrome.storage.local`（已限制为 `TRUSTED_CONTEXTS` 访问级别）：
- 您自行配置的 AI API 参数（Base URL、API Key、模型名称及相关请求参数）
- 扩展偏好设置（如网页免费版目标网站、窗口模式、分段阈值等）
- 自定义站点提取规则（域名及 CSS 选择器 JSON 配置）

由右键菜单或快捷键主动触发的临时题目文本，仅通过 `chrome.storage.session` 在后台 Service Worker 与侧边栏之间临时传递，并在浏览器会话结束后自动清除。

### 3. 网页内容读取与第三方 AI 服务
本扩展**仅在您明确触发**（点击提取/截图按钮、使用框选器、按下 `Alt + Q` 或点击划词右键菜单 `CoursePilot：解析选中题目`）时访问当前标签页内容：
- **网页免费版模式（默认）**：将整理后的题目文本或当前视口 PNG 截图写入您的本地剪贴板，并打开您选择的网页版 AI 对话页面（如 DeepSeek、Kimi、豆包、ChatGPT、Gemini 或自定义网址）供您手动粘贴使用，扩展不会自动向外部 API 发送数据。
- **API 直出模式**：当您自行填写 OpenAI 兼容接口的 API Key 并发起解题或追问时，提取的题目文本（以及在启用视觉识图时的公开图片或视口截图）将直接从您的浏览器发往您指定的 AI API 地址。发往该接口的数据受您所选 AI 服务商自身隐私政策的约束。

### 4. 不使用远程代码
本扩展执行的全部 JavaScript 与 CSS 均完整打包在扩展本地安装包内，不加载任何外部远程脚本或 Wasm，也不使用 `eval()`。

### 5. 权限说明
- `storage`：用于在本地保存配置与站点规则（`chrome.storage.local`），以及传递用户主动触发的临时动作数据（`chrome.storage.session`）。
- `activeTab`：仅在用户主动触发时获取当前活动标签页的域名、提取可见题目或截取当前视口截图。
- `scripting`：仅在用户主动点击提取或框选时，按需向当前标签页及其子框架注入本地打包的提取与框选脚本/样式。
- `sidePanel`：用于在浏览器原生侧边栏中展示本扩展的解题与设置界面。
- `contextMenus`：用于在选中文字时提供一个右键菜单项（`CoursePilot：解析选中题目`）。
- `<all_urls>`（主机权限）：用于支持在用户访问的各类网课与练习网站（含嵌套 `iframe` 与 Shadow DOM）上按需提取题目、向用户自定义的 OpenAI 兼容接口发起直连请求，以及在启用视觉解题时读取页面引用的公开题目图片。

### 6. 数据控制与删除
您对本地数据拥有完全控制权：
- 您随时可以在扩展的 **「设置」** 标签页中修改或删除 API Key、偏好设置与自定义站点规则。
- 从浏览器中卸载本扩展，将立即清除保存在 `chrome.storage.local` 和 `chrome.storage.session` 中的全部本地数据。

### 7. 政策更新与联系方式
若本隐私政策后续有更新，最新版本将同步发布于本开源仓库。如有疑问或反馈，请通过 GitHub Issues 联系我们：
- GitHub Issues：https://github.com/UnC1ear/CoursePilot/issues
