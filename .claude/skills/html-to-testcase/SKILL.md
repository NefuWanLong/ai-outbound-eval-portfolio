---
name: html-to-testcase
description: 给定一个网页 URL 和目标模块名，自动选最新版本、点击进入目标模块、抓取完整 HTML/多状态子页、读取过稿面板 PRD，输出一份结构化 Markdown（产品需求文档）。⚠️ 本 skill 不生成测试用例，抓完后必须调用 generate-testcase skill 接手生成用例。关键词：根据页面抓取 PRD、抓取网页分析结构、HTML 页面分析、产品稿预览站抓取、github.io 抓需求
version: 2.0.0
license: MIT
---

# 页面模块 HTML → 结构化 PRD

给定一个可访问的网页 URL（产品预览站 / 过稿站 / 原型站 / github.io demo 等），自动抓取**指定功能模块**的完整 HTML 结构（含通过 URL 参数切换的多状态子页），分析 UI 元素和业务规则，输出一份**结构化 PRD Markdown**，然后**立即调用 `generate-testcase` skill** 把这份 Markdown 当作需求文档生成测试用例。

> **⚠️ 重要职责划分（v2.0 起）**
> - 本 skill **只做抓取 + 结构化分析**，产出 `output/prd_from_html/<站点>_<模块>.md`
> - **不自己写测试用例、不自己转 XMind**
> - 抓完立刻交接给 `generate-testcase` skill（它负责模板选择 / 用例生成 / 可选 review / 转 XMind）

## 适用范围

- ✅ **产品过稿站 / HTML 原型 / Demo 站**（如 github.io 托管的产品稿预览页、带"过稿面板"的静态站）
- ✅ **真实可访问的网页**（公网或本地 dev server）
- ✅ 单页 HTML 中通过 URL 参数（`?mode=xxx` / `?demo=xxx` / `?from=xxx`）切换多种子状态的页面
- ❌ 需要登录态且无法自动登录的页面（需先人工登录或配置 cookie）
- ❌ 纯设计稿（Miaoduo UI 稿）— 走 `motiff-screenshot` skill
- ❌ 需求文档（Miaoduo/Confluence 产品稿）— 直接走 `generate-testcase` 主流程，不经过本 skill

## 触发关键词

- "帮我抓下这个页面生成用例"
- "点击 XX 模块后把 HTML 抓下来写用例"
- "根据这个 github.io 页面生成测试用例"
- "抓取 XX 模块的 HTML 编写用例"
- "这个预览站里 XX 功能的用例"

> 用户触发这些关键词时，本 skill 负责"抓取"部分，生成用例的工作**自动交接**给 `generate-testcase`。用户不需要知道有两个 skill。

---

## 核心执行流程

### 步骤 0：解析用户输入

从用户消息中提取：
1. **页面 URL**（必需）
2. **目标模块名**（可选）
3. **是否需要 review**（`并review` / `并检查` / `并审核` → 作为参数传给下游 `generate-testcase`）

**模块名处理规则：**

- **用户明确给了模块名**（如"错因分析"、"登录"、"购物车"）→ 只抓取该模块
- **用户没给模块名** → 默认覆盖**整个页面**：
  - 把当前 URL 本身作为目标
  - 扫描主导航 / 一级功能卡片，每个一级入口列为一个"子模块"
  - 不需要额外询问用户，直接开干
  - PRD 头部标注"覆盖范围：全页面（含 N 个一级模块）"

### 步骤 1：打开页面 + 版本探测

使用 `user-playwright` MCP 访问页面：

```
playwright_navigate(url, width=390, height=844, headless=true)
```

> 移动端产品默认 390×844（iPhone 14 Pro）；桌面端用 1280×800。

**版本探测（重要）：**

1. 取当前页全部 `<a>` 中文案匹配 `^v\d+$` 的链接，看 `href` 差异（如 `首页.html` / `首页-v2.html` / `首页-v3.html`）
2. 也检查 HTML 里是否出现 `v1 / v2 / v3` 之类版本切换按钮
3. **默认切到最新版本**（序号最大），并在输出 PRD 中明确说明选了哪个版本
4. 如果版本切换器切换的是同一功能的不同版本，保留"最新版本"入口路径

```javascript
const links = Array.from(document.querySelectorAll('a'))
  .filter(a => /^v\d+$/.test((a.textContent||'').trim()));
links.map(a => ({txt: a.textContent.trim(), href: a.getAttribute('href')}));
```

### 步骤 2：定位并点击目标模块入口

**分支 A · 用户指定了模块名：** 在页面中搜索文案等于"目标模块名"的可点击元素：

```javascript
const nodes = Array.from(document.querySelectorAll('body *'))
  .filter(el => (el.textContent||'').trim() === '目标模块名');
nodes.map(el => ({
  tag: el.tagName,
  cls: el.className,
  onclick: el.getAttribute('onclick')||'',
  parentOnclick: (el.closest('[onclick]')||{}).getAttribute
    ? el.closest('[onclick]').getAttribute('onclick') : '',
  html: el.outerHTML.slice(0, 400)
}));
```

从结果中挑选 `onclick` 最有意义的元素（往往是模块卡片根节点），`playwright_click` 点击它。

> 如果模块文案在不同版本换了说法（如 v1 "错因分析" → v3 "错因诊断"），**两个版本都记录**，作为入口别名写进 PRD。

**跳转落地后：**

```javascript
window.location.href  // 记录真实落地 URL
```

**分支 B · 用户没指定模块（全页面模式）：** 不点击任何入口，**留在当前页**，枚举一级入口：

```javascript
const entries = Array.from(document.querySelectorAll('[onclick]'))
  .map(el => ({
    text: (el.innerText||'').replace(/\s+/g,' ').trim().slice(0, 40),
    onclick: el.getAttribute('onclick'),
    cls: el.className,
    track: el.getAttribute('data-track') || '',
    prd: el.getAttribute('data-prd') || ''
  }))
  .filter(e => e.text);
const links = Array.from(document.querySelectorAll('a[href]'))
  .filter(a => a.getAttribute('href') && !a.getAttribute('href').startsWith('#'))
  .map(a => ({ text: a.textContent.trim(), href: a.getAttribute('href') }));
```

全页面模式下，每个一级入口作为 PRD 的一个子模块列出（含入口文案、跳转目标、埋点）；不递归点进去。

### 步骤 3：抓取目标模块完整 HTML 与多状态子页

**3.1 全量 HTML**

```javascript
const html = document.body.outerHTML;
[html.length, Array.from(document.querySelectorAll('[id]')).map(e=>e.id).join(',')];
```

如果 HTML > 12 KB，分段取：

```javascript
document.body.outerHTML.slice(0, 12000)   // 第 1 段
document.body.outerHTML.slice(12000, 24000) // 第 2 段 ...
```

**3.2 发现所有子页 / 状态**

- 列出 `document.querySelectorAll('[id]')` 的所有 id，找 `page-xxx` / `state-xxx` / `modal-xxx` 这类容器
- 扫描 inline script 里的 `URLSearchParams` / `params.get('xxx')`：

```javascript
const s = Array.from(document.scripts).map(x => x.innerText).join('\n');
const m = s.match(/\bget\(['"][^'"]+['"]\)/g);
[...new Set(m || [])];
```

典型模式：
- `?mode=xxx` → 不同功能模式
- `?demo=notfound|unsupported|empty|error` → 异常/演示状态
- `?from=xxx` → 不同入口
- `?state=loading|success|fail` → 不同状态
- `?id=xxx` / `?qid=xxx` → 资源 ID

**3.3 逐个切换子状态并截图**

对每个发现的参数组合 `playwright_navigate` 一次，再 `playwright_screenshot`（`fullPage=false`, 存 `savePng=true`）。截图用 `Read` 工具查看，确认 UI 元素。

**3.4 提取关键业务规则**

如果页面自带"过稿面板" / "产品稿" / "PRD"（常见于 `<div class="review-panel">` / `#rpDocContent` 等），直接读取其 `innerText`——这是原始的产品规则、异常规范、埋点描述。用 `playwright_get_visible_text` 可一次拿到整页文字。

### 步骤 4：输出结构化 PRD Markdown

**⚠️ 不写测试用例，只写 PRD 风格的页面分析报告，交给 `generate-testcase` 当作需求输入。**

**文件路径：** `output/prd_from_html/<站点或产品名>_<模块名>.md`

**模板结构（严格按此输出）：**

```markdown
# <产品名> · <模块名> 页面抓取 PRD

> 本文档由 `html-to-testcase` skill 自动抓取生成，作为 `generate-testcase` skill 的需求输入。

## 基本信息

- **入口页面**：<URL>
- **落地页面**：<真实落地 URL>
- **页面版本**：最新为 `xxx-v3.html`（检测到版本切换器：v1/v2/v3，已选最新）
- **覆盖范围**：指定模块「<模块名>」 / 或 全页面（N 个一级模块）
- **抓取时间**：YYYY-MM-DD HH:MM
- **过稿面板 PRD 版本**：vX.Y · YYYY-MM-DD（从页面内过稿面板读出，无则留空）

## 模块入口（含版本差异）

- v1 文案：「xxx」→ 跳转 xxx.html
- v3 文案：「yyy」→ 跳转 yyy.html?mode=zzz
- 埋点：/click/xxx/yyy
- data-prd：...（如有）

## 主流程页面结构

<描述页面主要 DOM 区域、标题、交互元素、关键按钮文案>

主要 DOM 节点 id：`page-xxx` / `page-yyy` / ...
核心 JS 函数：`funcA` / `funcB` / ...

## URL 参数矩阵与子状态

| 参数组合 | 对应状态 | 说明 | 截图 |
|---|---|---|---|
| `?mode=wrong` | 默认录错题态 | ... | screenshots/xxx-wrong.png |
| `?demo=notfound` | 题目未找到异常 | ... | screenshots/xxx-notfound.png |
| ... | ... | ... | ... |

## 交互与业务规则（过稿面板提取）

### 规则 1：XXX
<从过稿面板 innerText 原样摘录或归纳>

### 规则 2：YYY
...

## 异常与边界

- 场景 A：... → 处理方式 ...
- 场景 B：... → 处理方式 ...

## 埋点清单

| 入口 | data-track path | 事件名 | 备注 |
|---|---|---|---|
| ... | ... | ... | ... |

## 关联模块与跳转

- → 模块 A（URL）
- → 模块 B（URL）
- ← 返回 首页 v3

## 建议的测试用例覆盖方向（供下游 generate-testcase 参考）

> 以下只是方向提示，不是最终用例，`generate-testcase` skill 会按模板重新生成。

1. 入口模块：可见性 / 跳转 / 埋点
2. 主流程成功路径
3. 每个子状态一个模块（共 N 个）
4. 异常态 M 个
5. 回归与兼容
6. 视觉与交互细节

## 截图索引

- screenshots/<module>/default.png
- screenshots/<module>/notfound.png
- ...
```

**强制字段：** 基本信息 / 模块入口 / 页面结构 / URL 参数矩阵 / 业务规则 / 埋点 / 截图索引 这 7 段不能缺。

### 步骤 5：交接给 generate-testcase

抓完 PRD Markdown 后，**本 skill 的工作到此结束**，立即调用 `generate-testcase` skill：

**交接方式：**

在回复文本里明确调用 `generate-testcase` 并传入抓取产物路径，例如：

```
抓取完成，PRD 已输出到：output/prd_from_html/TeacherLong_录错题.md
调用 generate-testcase skill 生成测试用例：
  - feature_name: 录错题
  - prd_source: output/prd_from_html/TeacherLong_录错题.md
  - need_review: <true/false>  ← 从用户原始输入继承
```

然后**实际执行** `generate-testcase` 的工作流：读模板 → 生成 md → （可选）review → 转 XMind → 报告。

**重要：不要在本 skill 内生成用例 md、也不要自己转 XMind。** 那是 `generate-testcase` 的职责。

---

## 常见坑 & 处理

| 坑 | 现象 | 处理 |
|---|---|---|
| 页面靠 URL 参数切状态，首次进入只看到一种 | PRD 里漏了异常态 | 必做步骤 3.2，扫 `params.get` 找全所有参数 |
| 多版本共存 | 只抓了 v1 漏了 v3 | 步骤 1 先扫版本链接，优先最新 |
| 过稿站的"过稿面板"里有 PRD | 忽略就漏掉业务规则 | 步骤 3.4 必读 visible text |
| 模块文案随版本变化 | 只按一个名字找不到 | 用 contains 搜索 + 让用户确认 |
| onclick 函数跳别的路径 | 点击后不知道去哪 | 读 `<fn>.toString()` 看内部 `window.location.href` |
| HTML 超大一次取不完 | evaluate 返回被截断 | 用 `.slice(a,b)` 分段取 |
| 截图都一样 | 子状态切换未生效 | 每次 `playwright_navigate` 换 URL 参数，不要只 `history.pushState` |
| 用户只给 URL 没给模块名 | 容易只抓零散几块 | **默认按"全页面模式"覆盖**，枚举一级入口作为子模块；不要反问用户 |
| 忘了调 generate-testcase | 只产出 PRD，没有最终用例 | 步骤 5 是强制项，抓完必须交接，不能停在 PRD |

---

## 与 generate-testcase 的关系

当 `generate-testcase` skill 命中"HTML 活页面分支"时（输入是 `*.github.io`、带 `.html` / `?mode=xxx` / `?demo=xxx` 的 URL、本地 dev server 等可访问页面），会切到本 skill 用 `user-playwright` MCP 抓 DOM + 扫 URL 参数 + 读过稿面板 PRD，**本 skill 只输出结构化 PRD，然后把控制权交回 `generate-testcase`** 完成模板选择、用例生成、可选 review、XMind 转换。

换句话说：
- **`generate-testcase`** ＝ 编排中枢 + 用例生成（模板 / 示例 / 转 XMind）
- **`html-to-testcase`**（本 skill）＝ 活页面分支的"输入适配器"，把 HTML 页面转成 generate-testcase 能吃的 PRD Markdown

用户可能只说"根据这个 URL 写用例"——表面上是一个请求，实际上触发两个 skill 串联执行（本 skill 抓取 → generate-testcase 生成），对用户无感。

## 与其他 skill 的关系

| 其他 skill | 差异 |
|---|---|
| `motiff-screenshot` | 输入是 Miaoduo 设计稿 URL，输出 PNG 截图；本 skill 抓 HTML + 业务规则（可补充少量截图） |
| `web-inspection` | 执行已有用例做冒烟测试；本 skill 产出 PRD，供 `generate-testcase` 生成用例 |
| `review-testcase` | 审核已有用例质量；由 `generate-testcase` 在本 skill 之后串联触发，不直接对接本 skill |

---

## 典型示例

### 示例 1：github.io 产品预览站

```
用户：
  https://xxx.github.io/demo/首页.html
  点击"错因分析"进入下一页，根据这个模块写用例

本 skill 操作：
  1. playwright_navigate 打开首页 → 扫到 v1/v2/v3 版本 → 切到 v3
  2. 搜索"错因分析"元素 → 发现 v3 文案已改为"错因诊断"
  3. 点击 → 落地到 ?mode=diagnosis 相机页 → 再跳到 错因诊断.html?from=camera
  4. 抓全 HTML → 扫 5 个 page-xxx 子状态 + 5 个 URL 参数
  5. playwright_navigate ?demo=notfound / ?demo=unsupported / ?from=notebook&qid=1
     分别截图核对
  6. 读过稿面板里的 PRD 取业务规则
  7. 输出 output/prd_from_html/TeacherLong_错因诊断.md（仅 PRD，不含用例）

交接给 generate-testcase：
  - feature_name: 错因诊断
  - prd_source: output/prd_from_html/TeacherLong_错因诊断.md
  - need_review: false
  → generate-testcase 读取 PRD + 模板 + 示例 → 生成 md + xmind
```

### 示例 2：有登录态的业务系统

```
用户：https://admin.example.com/module/abc  把订单模块用例写出来

本 skill 操作：
  1. 先 playwright_navigate，若跳到登录页，停下来问用户：
     "页面需要登录，请：a) 手动在浏览器登录后导出 cookie  b) 告诉我测试账号"
  2. 拿到 cookie 后用 Storage State 注入再走正常流程
  3. 输出 PRD → 交接 generate-testcase
```

### 示例 3：用户只给 URL 没说模块（默认全页面）

```
用户：https://xxx.github.io/demo 帮我写用例

本 skill 操作：
  1. 打开页面，playwright_get_visible_text + 枚举 [onclick]/[href]
  2. 识别到 12 个一级入口：首页Hero / 作业批改 / 拍照解题 / 错题本 /
     错因分析 / 试卷擦除 / 视频课堂 / 精品试卷 / 我的 ...
  3. **不问用户，直接按全页面模式输出 PRD**：
     - PRD 头部标注"覆盖范围：全页面（12 个一级模块）"
     - 每个入口列出文案 / 跳转目标 / 埋点 / data-prd
     - 不深入每个子页（由后续"用户指定某模块深入"触发再抓）
  4. 输出 output/prd_from_html/xxx_全页面.md

交接给 generate-testcase：
  - feature_name: xxx_全页面
  - prd_source: output/prd_from_html/xxx_全页面.md
  → generate-testcase 按"全页面浅覆盖"策略生成用例（每入口 3~5 条）
  → 最后 md + xmind
```

---

## 输出清单

本 skill **单独执行**时产出（注意：没有用例 md / xmind）：

```
output/
├── prd_from_html/
│   └── <product>_<module>.md         ← 主产物：结构化 PRD Markdown
└── screenshots/<product>_<module>/   ← 子状态截图
    ├── default.png
    ├── notfound.png
    └── ...
```

**最终用例 md + xmind** 由下游 `generate-testcase` 在 `output/` 和 `xmind_output/` 产出，不在本 skill 的输出清单内。

并在回复中用表格汇报：
- 版本选择（选了哪个，为什么）
- 子状态清单（发现了哪些 URL 参数、每个对应什么）
- PRD 路径
- 已交接 generate-testcase（feature_name / need_review 参数）

---

## 依赖

- `user-playwright` MCP（浏览器自动化）
- 下游 `generate-testcase` skill（`.cursor/skills/generate-testcase/SKILL.md`）

> 本 skill v2.0 起已去除 `python3 + xmind` 依赖和 `scripts/testcase_md_to_xmind.py` 依赖，这些都由 `generate-testcase` 负责。


