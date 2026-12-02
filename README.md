# CoursePilot 课伴

> 轻量、零构建、开源的 Chrome / Edge 浏览器扩展（Manifest V3）：智能提取网页测验与考试题目（支持 `iframe` 及开放/封闭式 Shadow DOM），通过 DeepSeek 或任意 OpenAI 兼容 API 在侧边栏流式解答。

[![License: GPL v3](https://img.shields.io/badge/License-GPLv3-blue.svg)](LICENSE)

## 功能特性

- **双模式自由切换**：
  1. **网页免费版（默认，零 API Key）**：无需任何付费 API Key，一键 **「提取题目发往网页版」** 或 **「截图发往网页版」**，自动将题目文字（含提示词）或当前视口 PNG 截图写入剪贴板并在右侧并排弹出并复用无标签栏的 **DeepSeek 网页版独立小窗**（`chat.deepseek.com`，不切换当前测验标签页，也可在「设置」中切换为标签页模式）；按下 `Ctrl+V` 回车即可免费识图/答题，还支持切换 Kimi、豆包、ChatGPT、Gemini 或自定义 AI 网址。
  2. **API 直出模式（侧边栏内流式解答）**：配置 DeepSeek 或任意 OpenAI 兼容 API Key 后，直接在侧边栏内流式输出答案，无需切换标签页。
- **零页面入侵**：页面正常加载时不向网页注入任何可见悬浮 DOM 节点，仅在主动提取或框选时工作，避免干扰原网页交互。
- **全帧与 Shadow DOM 穿透**：自动穿透页面、`iframe` 以及开放/封闭式 Shadow DOM（基于 `chrome.dom.openOrClosedShadowRoot`）提取题目文本，保留单选/多选/判断/填空/下拉选项状态及 KaTeX/MathML 公式。
- **多种触发方式**：支持一键提取/截图（或 `Alt + Q`）、鼠标高亮 **框选题目区域**，以及选中文字右键 **「CoursePilot：解析选中题目」**。
- **流式输出、思考过程折叠与追问**：API 模式下完整支持 DeepSeek SSE 流式响应，自动折叠 `deepseek-reasoner` 思考过程（`reasoning_content`），支持**多轮追问**与长试卷按题号**自动分段**（默认 `8000` 字符）。
- **自定义站点规则**：支持按域名（含 `*.domain.com` 通配符）配置专属题目容器与排除选择器，并支持 JSON 导入/导出以方便社区共享规则。

---

## 本地安装方法（零构建，开箱即用）

本项目采用原生 ES Modules + Manifest V3 开发，**无需 Node 构建或打包步骤**，可直接加载根目录运行：

1. 下载或克隆本仓库到本地目录：
   ```bash
   git clone https://github.com/UnC1ear/CoursePilot.git
   ```
2. 打开 Chrome 或 Edge 浏览器，在地址栏输入并访问：
   - Chrome：`chrome://extensions`
   - Edge：`edge://extensions`
3. 打开 **「开发者模式」** 开关。
4. 点击 **「加载已解压的扩展程序」**，选择本项目的根目录（包含 `manifest.json` 的文件夹）。
5. 点击浏览器右上角扩展栏中的 **CoursePilot 课伴** 图标，即可打开浏览器原生侧边栏开始使用。

---

## DeepSeek API 配置指南

1. 前往 [DeepSeek 开放平台](https://platform.deepseek.com/) 申请 API Key。
2. 打开 CoursePilot 侧边栏，切换到 **「设置」** 标签页。
3. 在「AI API 配置管理」中选择内置的 **`DeepSeek Chat（日常推荐）`**（或 `DeepSeek Reasoner（深度推理）`）：
   - **Base URL**：`https://api.deepseek.com`
   - **API Key**：填入你的 `sk-...` 密钥
   - **模型名称**：`deepseek-chat` 或 `deepseek-reasoner`
4. 点击 **「保存配置」**，再点击 **「测试连通性」** 验证连接延迟与状态。
5. 如需在遇到纯图片题时使用视觉模型兜底，可点击 `自定义视觉模型（图片题兜底）` 配置你的多模态 OpenAI 兼容接口并勾选 **「支持图片视觉」**，答题时在「解题」页切换模型与视觉输入模式即可。

---

## 快捷键与右键菜单

| 触发方式 | 功能 |
| :--- | :--- |
| `Alt + Q` | 打开侧边栏并提取当前页题目解答（可在 `chrome://extensions/shortcuts` 修改） |
| 划词右键 → `CoursePilot：解析选中题目` | 直接将选中文字发送到侧边栏解析 |

---

## 自定义站点规则 JSON 示例

默认情况下插件无需任何站点规则即可通用提取；若希望针对特定网课平台精确抓取题目并排除导航/干扰文字，可在 **「设置 -> 自定义站点规则」** 中添加或导入 JSON：

```json
[
  {
    "id": "example-mooc",
    "name": "示例网课测验区",
    "domain": "*.example-edu.com",
    "containerSelector": ".quiz-paper, #exam-content",
    "excludeSelector": ".timer-bar, .nav-sidebar, .copyright",
    "enabled": true
  }
]
```

---

## 目录结构与运行测试

```text
CoursePilot/
├── manifest.json             # MV3 扩展清单
├── background/
│   └── service-worker.js     # 后台转发、右键菜单、全帧脚本调度与 SSE 流
├── content/
│   ├── content.css           # 框选器高亮样式
│   ├── dom-extract.js        # DOM 清洗、封闭 Shadow DOM、公式与表单提取
│   ├── picker.js             # 交互式题目区域框选器
│   └── main.js               # 内容脚本入口
├── sidepanel/
│   ├── index.html            # 侧边栏「解题 / 设置」双标签页布局
│   ├── styles.css            # 亮/暗双色自适应样式
│   └── app.js                # 侧边栏状态与流式交互控制器
├── shared/
│   ├── ai-client.js          # OpenAI 兼容请求构造与 SSE 解析器
│   ├── constants.js          # 预设配置、网页版列表与默认提示词
│   ├── html-cleaner.js       # 文本规范化、跨帧聚合与智能分段
│   ├── markdown.js           # 转义优先的安全 Markdown 渲染器
│   ├── storage.js            # 域名规则匹配与本地存储封装
│   └── web-handoff.js        # 网页免费版 URL 校验与提示词组装
├── icons/                    # 16/32/48/128 PNG 图标
├── tests/                    # Node 原生单元测试
├── LICENSE                   # GPL-3.0 开源协议
└── package.json
```

运行核心逻辑单元测试（需要 Node.js 20+ / 24）：

```bash
node --test tests/*.test.js
```

---

## 隐私与免责声明

1. **本地优先与密钥安全**：所有 API Key、模型配置及自定义站点规则**仅保存在用户本地浏览器的 `chrome.storage.local` 中**，扩展不会向作者或任何第三方遥测服务器上传数据；题目内容仅在用户主动触发时直接请求用户自行配置的 AI API 地址。
2. **安全渲染**：侧边栏使用转义优先的 Markdown 渲染器展示 AI 回复，防止页面恶意文本或异常输出引发 XSS 注入。
3. **合规与免责**：本工具旨在辅助课程学习、效率提升与知识点检索，**不包含也不鼓励任何绕过监考、防切屏检测或违规作弊功能**。请遵守所在学校与课程平台的相关规定，因不当使用或 API 费用、答案准确性产生的后果由使用者自行承担。

## 开源协议

本项目基于 [GNU General Public License v3.0 (GPL-3.0)](LICENSE) 开源。你可以自由使用、学习、修改与分发本软件；若你修改并对外发布衍生版本，须同样以 GPL-3.0 协议开放源代码。
