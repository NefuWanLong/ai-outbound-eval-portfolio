# Progress Log

## 2026-08-05

- 已读取 planning-with-files Skill 指南。
- 已创建 `.planning/task_plan.md`、`.planning/findings.md`、`.planning/progress.md`。
- 发现项目目录为空且无 package.json，首次登录 workflow 因开发服务器无法启动失败。
- 已使用 `nextjs-fullstack` 模板创建 Prompt 调试平台项目骨架，并恢复 `.planning/`。
- 已执行 `pnpm install` 安装依赖。
- Next.js 16 在当前 Linux 环境缺少 native SWC/Turbopack 支持，已将 `package.json` 中 `dev` 改为 `next dev -p 8000 --webpack`，`build` 改为 `next build --webpack`。
- 登录认证 workflow 执行成功，注入目标文件：`app/layout.tsx`。
- 权限控制已启用，新增权限文件：`app/403/page.tsx`、`components/Forbidden.tsx`、`lib/permission-service.ts`、`lib/permission.config.ts`、`lib/permission.ts`、`middleware.ts` 等。
- `pnpm run build` 首次因 RUM Provider 类型错误失败；已修复 `app/components/RumProvider.tsx` 中 beforeSend context 类型断言。
- `pnpm run build` 已通过。构建存在环境兼容/弃用警告：native SWC 加载失败后使用 WASM、middleware 文件约定 deprecated，但不阻塞构建。
- 开发服务已验证运行在 `http://localhost:8000`，未登录访问返回 307 跳转到统一登录页，符合登录认证预期。
- `rum-events.log` 不存在，表示暂无 RUM 运行时错误日志。
- 已按 inject-rush-bridge skill 注入 Rush Bridge，并验证 `/api/rush-bridge` 正常返回 JavaScript。
- 用户要求先做风格预览页以便选择整体视觉风格，开始实现 `/style-preview`。
- 已创建 `app/style-preview/page.tsx`，包含 3 个静态视觉预览：专业后台风、AI 工具风、极简工程风。
- `pnpm run build` 已通过，`/style-preview` 出现在构建路由中；仅有已知 SWC GLIBC 与 middleware deprecated warning。
- 已按方案 2：AI 工具风创建正式页面骨架：`/workbench`、`/prompts`、`/datasets`。
- 首页 `/` 已恢复指向正式工作台内容（不再作为临时风格预览入口）；`/style-preview` 仍保留为公开预览页。
- `pnpm run build` 已通过，新增路由均出现在构建输出中：`/workbench`、`/prompts`、`/datasets`。
- 已按 `model-integration` skill 接入 Model 平台 OpenAI 兼容调用：新增 `lib/model-gateway.ts` 与 `app/api/evaluate/route.ts`。
- `/workbench` 已支持配置 provider/model、输入待测 systemprompt、粘贴完整 case JSON、选择 CSV 标签并调用 `/api/evaluate` 执行单 case 评测。
- `pnpm run build` 已通过；`/api/evaluate` 当前被权限中间件保护，未登录访问会 307 跳登录页，符合已接入登录/权限后的默认策略。
- 已补齐 PromptEval MVP 的持久化数据结构：新增 migration、同步 `supabase/full-schema.sql`，并通过 `pnpm run db:init` 初始化数据库成功。
- 已新增服务端 DB/types/case/run 工具模块，以及 Prompt、Dataset、Case、Run、Compare API 路由。
- 已将 `/workbench`、`/prompts`、`/datasets` 接入真实 API：Prompt 可新建/编辑/保存版本，Dataset 可新建/上传 JSON/上传 JSON 文件夹/上传 CSV/手动粘贴 JSON，Workbench 可选择真实 Prompt/Dataset/Case 并创建运行记录。
- 已修复 `app/api/supabase/route.ts` 坏引用并更新 `app/layout.tsx` metadata 为 PromptEval 平台名称。
- 最新 `pnpm run build` 已通过。仍存在已知环境警告：native SWC 因 GLIBC 版本不足降级到 WASM、middleware 文件约定 deprecated；不阻塞构建。
- 用户反馈 CSV 导入成功后 API 调用失败，并提供 Model 平台 key。已按 model-integration skill 更新 `.env.local` 的 `MODEL_API_KEY` / `MODEL_BASE_URL`，同步更新 `.env.example`，安装 `openai` 依赖。
- 已修复 `lib/model-gateway.ts`：统一补齐 OpenAI 兼容 `/v1` Base URL，Claude 路径走 `/chat/completions`，Codex 路径走 `/responses`，并增强 API 错误信息解析。
