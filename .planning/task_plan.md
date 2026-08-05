# Prompt 调试平台集成计划

## Goal
为当前项目集成登录认证（web-builder:unified-login-add）与权限控制（web-builder:permission-add）能力，并为后续逐步确认 prompt 调试平台细节保留规划记录。

## Phases

### Phase 1: 初始化规划文件 - complete
- 读取 planning-with-files Skill 指南
- 创建 `.planning/` 目录
- 创建 task_plan.md、findings.md、progress.md

### Phase 2: 创建 Next.js 全栈项目骨架 - complete
- 因当前目录无 package.json，先使用 `nextjs-fullstack` 模板创建项目
- 安装依赖并启动开发服务器
- 因环境 GLIBC 不支持 Next.js 16 native SWC + Turbopack，将 dev 脚本改为 `next dev -p 8000 --webpack`

### Phase 3: 集成登录认证 - complete
- 调用 `web-builder:unified-login-add` workflow
- 登录认证已注入 `/workspace/jotl97ayswo1/app/layout.tsx`

### Phase 4: 集成权限控制 - complete
- 调用权限启用 API
- 权限模块已注入并通过 build 验证

### Phase 5: Rush Bridge 注入 - complete
- 按 inject-rush-bridge skill 注入 Next.js bridge
- 验证 `/api/rush-bridge` 返回 200

### Phase 6: 产品需求确认 - in_progress
- 逐项确认 Prompt 调试/评测平台 MVP 需求
- 已确认 Dataset、JSON case、CSV 标签、Provider、运行方式、版本和对比逻辑

### Phase 7: 风格预览页 - complete
- 创建 `/style-preview` 临时页面
- 使用假数据展示三种视觉方向：专业后台风、AI 工具风、极简工程风
- 用户因预览环境仍不可见，最终直接选择方案 2：AI 工具风

### Phase 9: Model 平台接入 - complete
- 按 `model-integration` skill 接入 Model 平台 OpenAI 兼容 Chat Completions
- 新增 `/api/evaluate` 服务端评测接口
- 新增 `lib/model-gateway.ts`，封装 provider/model、完整 case JSON userprompt、goodcase/badcase 容错解析
- 工作台支持输入 systemprompt、完整 case JSON、CSV 正确标签，并运行单 case 评测


### Phase 4: 集成权限控制 - complete
- 调用权限 toggle API 启用 `web-builder:permission-add`
- 已创建权限角色并添加 Next.js 权限相关文件

### Phase 5: 验证服务与日志 - complete
- 确认开发服务运行状态
- 检查 dev-server.log 编译日志
- 检查 rum-events.log 运行时日志（如存在）
- 执行 `pnpm run build` 生产构建验证

## Decisions
- 用户明确要求集成登录认证与权限控制，按系统规范必须使用对应 workflow/API，不手动实现。
- prompt 调试平台本身后续可能产生需长期留存的数据（prompt、运行记录、评测结果等），后续细化需求时需要优先确认是否创建/使用 Next.js + Supabase 数据库。
- 项目目录原本为空且无 package.json，选择 `nextjs-fullstack` 模板作为后续 prompt 调试平台基础，便于后续接入 API、数据库、权限与登录。

## Errors Encountered
| Error | Attempt | Resolution |
|-------|---------|------------|
| 项目内 `.claude/skills/planning-with-files/SKILL.md` 不存在 | 读取 `/workspace/jotl97ayswo1/.claude/...` | 改读全局 `/app/apps/agent/.claude/skills/planning-with-files/SKILL.md` |
| 登录 workflow 首次失败：Dev server process exited unexpectedly | 在空项目中直接调用 workflow | 先 scaffold `nextjs-fullstack` 模板并安装依赖 |
| Next.js dev 启动失败：Turbopack native bindings 不可用 / GLIBC_2.29 缺失 | 使用默认 `next dev -p 8000` | 修改 package.json dev 脚本为 `next dev -p 8000 --webpack` |
