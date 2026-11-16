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

## 2026-11-16

- **YAML 导入优化（对齐 evalset.yaml）**：`lib/case-utils.ts` 重写自定义解析器——支持无 `---` 分隔的多 case（按顶格 `sample_id:` 边界切块）、`messages: []` 空消息、块标量 `|-`、引号数字/ISO 时间戳/`<THINK>` 内容等边界；`normalizeProblemType(s)` 统一 `NN｜name`（全角｜）格式，`其他`↔99；`computeCaseState` 允许空 messages 只要有 target_turn 即可测；`serializeYamlSample` 输出与 evalset.yaml 同构（数字/布尔不加引号、数值字符串加引号，往返无损，14/14 样本验证通过，`scripts/test-yaml-parse.ts` 保留作回归工具）。
- **复制功能优化**：`app/runs/[id]/page.tsx` case 详情新增「复制 YAML」（buildSampleYaml → serializeYamlSample）；`app/datasets/page.tsx` case 详情弹窗新增「复制 YAML」按钮 + YAML 预览区，粘贴导入弹窗提示支持无分隔符多 sample。
- **按问题类型建 Prompt 分组（一类一组）**：迁移 `20261113120000_problem_type_groups_and_two_step_eval.sql` 补字典 16/20 两个新类型，并按字典 display 批量建 7 个 Prompt 分组；`import-yaml/route.ts` 对导入遇到的新问题类型自动入字典 + 建分组（on conflict do nothing）。
- **两步评测模型拆分**：Step1 `generator_model` 跑 case 生成回复（DEFAULT_GENERATOR_SYSTEM_PROMPT + buildGeneratorMessages），Step2 `model`（judge）+ Prompt 只评输出（buildJudgeInput 输入仅作参考），`matched` 优先 `parseJudgeVerdict` 评审结论、未判定回退第一步文本比对；runs/matrix、runs POST、single-case-eval 均要求 generatorModel；run_items 新增 generator_output/generator_matched/judge_output/judge_score。
- **前端两步展示**：workbench「模型配置（两步评测）」拆为第一步生成模型 + 第二步评测模型多选；runs/[id] 头部显示「第一步生成模型 / 第二步评测模型」，详情为生成面板 + 评审面板，RetestPanel 三列（Prompt/生成模型/评测模型）。
- **验证**：`pnpm run db:init` 成功（full-schema 补幂等 alter table add column，已有库升级出 5 个新列），DB 实查 7 个问题类型分组 + 字典 16/20 就位；`pnpm run build` 通过（修复 import-yaml Set 迭代需 Array.from 的 TS 报错）；dev-server.log 无应用报错（仅 3 次热编译瞬态 Manifest 空告警，随后请求均 200）。
- **模型配置页（/models）**：「单次调试」改为模型配置页，`jotl97ayswo1_model_settings` 表（DB 优先 + env 兜底）保存 API 地址 / API Key（maskKey 脱敏）/ 自定义模型 / 隐藏模型；`/debug` 307 重定向；连接测试接口 `/api/model-settings/test`。
- **非 OpenAI 网关兼容（模型接口 404 修复）**：用户把完整端点 `…/v1/chat/completions` 填进 Base URL 后被盲拼成 `…/v1/chat/completions/v1/models` 导致 404。`normalizeBaseUrl` 改为识别端点后缀（/chat/completions、/messages 等）剥出 API 根、`/vN` 版本段不再追加 /v1；`listAvailableModels` 对 /models 404/405/501 引导自定义模型；`testModelConnection` 在 /models 不可用时降级探测 /chat/completions（200/400/422 视为可达）。验证：tsc 通过、build 通过、`scripts/test-url-normalize.ts` 10/10、`scripts/test-connection-probe.ts` 5/5（mock 非 OpenAI 网关），dev-server.log 无新增报错。
- **保存失败修复（NOT NULL violation）**：PostgreSQL UPSERT 在 ON CONFLICT 判定前先按 VALUES 构造待插入行，显式 NULL 撞 `custom_models not null`；`/api/model-settings` PUT 的 INSERT 侧改为 `coalesce($n::jsonb,'[]'::jsonb)` 兜底，ON CONFLICT 侧保持「不传就不改」。
- **隐藏模型恢复**：`listAvailableModels(force, includeDisabled)` 隐藏模型标记 `disabled:true` 保留；`/api/models?includeHidden=1`；/models 页隐藏模型置灰 + 启用按钮 + 全部启用 + orphan-hidden ID 合并展示。
- **模型丢失根因与恢复（重要教训）**：`scripts/test-model-settings.ts` / `scripts/test-include-hidden.ts` 的「还原」步骤硬编码 `custom_models='[]'` 清空了用户真实自定义模型（DeepSeek-V4.1-Flash / GLM-5.3 / GLM-5.3-Flash / Qwen3.8-Flash / Qwen3.8-Max）。已恢复 5 个自定义模型，并重写两个脚本为「快照→改写→finally 严格还原快照」模式（含 model_categories），回归验证 PASS 后真实配置完好。教训：测试脚本绝不能硬编码还原值。
- **模型分类（生成模型 / 测试模型）**：迁移 `20261116170000_model_categories.sql` 给 `jotl97ayswo1_model_settings` 加 `model_categories jsonb`（`{模型ID: generator|eval|both}`，缺省 both）；`lib/model-gateway.ts` 新增 `ModelCategory`/`categoryAllows`，`AvailableModel.category` 并入合并列表输出；`/api/model-settings` GET/PUT 支持 modelCategories（PUT 严格校验非法值 400）；/models 页模型列表拆成「生成模型（第一步）/ 测试模型（第二步）」两组卡片，行内分类下拉（生成+测试/仅生成/仅测试），自定义模型添加时可选分类；workbench 生成模型下拉只列 generator|both、评测勾选只列 eval|both（全选/默认选择同步适配）；runs/[id] RetestPanel 两个模型下拉按分类筛选。验证：tsc 通过、build 通过、自测脚本 PASS、diag-models 显示 6 模型全部恢复。
