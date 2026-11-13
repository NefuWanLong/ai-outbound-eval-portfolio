# Progress Log

## 2026-08-05

- 已创建 `.planning/task_plan.md`、`.planning/findings.md`、`.planning/progress.md`。
- 已使用 `nextjs-fullstack` 模板创建 Prompt 调试平台项目骨架，并恢复 `.planning/`。
- 已执行 `pnpm install` 安装依赖。
- Next.js 在当前 Linux 环境缺少 native SWC/Turbopack 支持，已将 `package.json` 中 `dev` / `build` 改为 webpack 模式。
- 登录认证 workflow 执行成功，注入目标文件：`app/layout.tsx`。
- 权限控制已启用，新增权限相关文件并通过 build 验证。
- 已按 inject-rush-bridge skill 注入 Rush Bridge，并验证 `/api/rush-bridge` 正常返回 JavaScript。
- 已按 `model-integration` skill 接入 Model 平台 OpenAI 兼容调用：新增 `lib/model-gateway.ts` 与评测 API。
- 已补齐 PromptEval MVP 的持久化数据结构：新增 migration、同步 `supabase/full-schema.sql`，并通过 `pnpm run db:init` 初始化数据库成功。
- 已新增服务端 DB/types/case/run 工具模块，以及 Prompt、Dataset、Case、Run、Compare API 路由。
- 已将 `/workbench`、`/prompts`、`/datasets` 接入真实 API：Prompt 可新建/编辑/保存版本，Dataset 可新建/上传 JSON/上传 JSON 文件夹/上传 CSV/手动粘贴 JSON，Workbench 可选择真实 Prompt/Dataset/Case 并创建运行记录。
- 已修复 CSV 语义：`description` 为正确答案，`case_category` 为 goodcase/badcase 标签。
- 已修复 `lib/model-gateway.ts`：统一补齐 OpenAI 兼容 `/v1` Base URL，Claude 路径走 `/chat/completions`，Codex 路径走 `/responses`，并增强 API 错误信息解析。
- 当前开始实现多模型多 Prompt 版本对比：目标是基于已有 runs 展示 Prompt Version × Model 矩阵、整体准确率、覆盖数量，以及 case 级差异分组。

## 2026-11-13

- **Case 结构全新替换（YAML 数据集）**：完成从 goodcase/badcase 二分类到 YAML 对话标注数据集的完整迁移。
- **数据库**：新建 `jotl97ayswo1_problem_type_dict` 字典表（含 5 条种子数据），改造 `jotl97ayswo1_cases` 表（drop 旧 csv_* 字段，rename case_id→sample_id，新增 messages/target_turn/problem_types/severity/label_comment/expected_behavior/context_mode/meta/session_id/annotator/review_status）。
- **类型定义**：`prompt-eval-types.ts` 新增 DialogueMessage/TargetTurn/CaseLabelInfo/ContextRange/CaseMeta/Severity/ProblemTypeDictRecord 等类型，CaseRecord 全面更新。
- **Case CRUD API**：`cases/route.ts` 和 `cases/[caseId]/route.ts` 重写为新字段，支持 severity/problemType/sessionId/annotator/reviewStatus/search 筛选。
- **YAML 导入**：`lib/case-utils.ts` 实现自定义 YAML 解析器（parseYamlDataset），`import-yaml/route.ts` 支持文件上传和文本粘贴两种方式。
- **问题类型字典**：`problem-types/route.ts` + `[id]/route.ts` 提供字典 CRUD API（admin 权限）。
- **前端 Datasets 页面**：全面重写，支持 YAML 导入、问题类型管理、case 编辑（含 messages/targetTurn JSON 编辑）、severity/problemType 筛选。
- **评测流水线**：`model-gateway.ts` 改为 messages 对话式调用（ChatMessage 含 system 角色），`run-utils.ts` 改为文本生成+文本比对模式，`evaluate/route.ts` 改为 messages 数组输入。
- **前端页面更新**：workbench（severity 筛选替代 label 筛选）、runs/[id]（展示 target_turn/messages/originalText）、debug（messages 数组替代 caseJson）。
- **删除旧路由**：import-json/import-csv 已删除（全新替换）。
- **Build 验证**：`pnpm run build` 编译通过，26 个页面正常生成，无 TypeScript 错误。
