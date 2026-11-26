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
- **评审结论判定修复（0% 命中 / 无结果）**：根因是评测 Prompt 写成了生成指令，judge 输出不含结论 → `parseJudgeVerdict` 为 null → 回退文本精确比对恒不命中。修复：`lib/prompt-templates.ts` 新增 `JUDGE_PROMPT_TEMPLATE`（要求输出 `{"score":0-10,"pass":true|false}`），迁移 `20261116190000_judge_prompt_template.sql` 种子「通用｜评审模板」分组；`parseJudgeVerdict` 增强（JSON score/pass、goodcase/badcase、通过/不通过、命中/不命中，否定词优先，`<THINK>` 剥离后文本比对）；`matchedBy: 'judge'|'text_match'` 全链路透出（run 详情徽章、amber 提示条、workbench 评测 Prompt 必含结论提示、0% 命中提示）。回归：`scripts/test-judge-verdict.ts` 13/13。
- **编辑弹窗数据丢失修复**：case 列表 API 为瘦身不带 messages/target_turn（仅 `?includeDetail=1` 返回），「编辑」直接用列表行填充表单显示 `[]`/`{}` 且保存会清空数据；`openEditCase` 改为先拉 `?includeDetail=1` 再填表单。
- **结果汇总空白修复**：`/api/analytics` 曾以 `run_scope <> 'single'` 排除单 case 运行，但该过滤本意针对的「详情页临时重测」（/api/runs/single-case-eval）根本不落库，而工作台逐 case「运行」正是 `run_scope='single'` 且落库 → 全部 run 被汇总排除致页面空白。移除该过滤，所有已落库 completed run 均计入汇总；同时删掉失效的 goodcase/badcase 混淆矩阵（新两步流水线 expected_label=original_text、predicted_label=生成文本，恒不命中该查询），展开行改为「结果构成」（命中/未命中/解析异常/API 异常占比条）。验证：tsc 通过、build 通过、修复后 SQL 实查返回 12 条 run（含 1 命中的最新 run）。
- **生成模型可见字段开关（防泄漏）**：用户要求「case 中当前错的输出、期望输出等不希望被生成模型看到，每个模块加开关（什么可见什么不可见）」。排查确认生成输入本就只含 messages + user_prompt（无泄漏），改为显式可配置：`GeneratorFieldVisibility` 8 模块开关（messages/userPrompt 默认开；originalText/expectedBehavior/problemTypes/severity/labelComment/note 默认隐藏）+ `evaluation_runs.generator_field_visibility jsonb` 落库；`buildGeneratorMessages(content, visibility)` 按开关构造（打开的敏感字段以「case 参考信息」块附到用户消息，标注可见边界）；runs / matrix / single-case-eval 接受并持久化（single-case-eval 补查标注字段），`validateGeneratorFieldVisibility` 拒绝核心字段全关；workbench「生成模型配置」内嵌开关面板（VisibilitySwitch + 敏感徽章 + 仅核心字段重置 + prefs 持久化），run 详情展示可见/隐藏清单、RetestPanel 重测沿用本次 Run 配置。回归 `scripts/test-generator-visibility.ts` 23/23（含「默认可见性下敏感串绝不出现」断言），db:init / tsc / build 通过，页面全 200、dev-server.log 0 报错。
- **工作台 Prompt 维度列表 + 版本切换**：用户要求「每个 prompt 分组代表一个纬度，竖着展示所有纬度，默认用最新版本，后面可以直接点击对应版本」（为全纬度评测铺路）。workbench「评测模型的 Prompt」重做为竖排维度列表（分组=维度，空分组灰显暂无 Prompt），每行复选框多选 + Prompt 名 + 版本 chips（「最新」默认 + 历史版本点击切换，`promptVersionChoices` 入 prefs v3）；版本语义「最新」= draft_system_prompt（编辑即时生效）、钉住版本 = 该版本内容、版本丢失回退最新；PUT /api/prompts/[id] 保存即沉淀版本（`createOrReusePromptVersion` 哈希去重，note=保存快照）；matrix API `PromptInput.promptVersionId?` 钉版本记 `prompt_version_id`、缺省沉淀 `run_snapshot` 可追溯。验证：tsc/build 通过、/workbench 200、DB 冒烟 4/4（去重/新版本/命名/归属）后清理。

## 2026-11-16（模型配置覆盖修复）

- **自定义模型「新加覆盖旧模型」根因修复（合并语义）**：`/api/model-settings` PUT 原为整包替换语义（`custom_models = coalesce($3, old)`，传了就整体顶掉），前端「添加」靠先读本地全量列表再拼新项整包提交——状态未加载/过旧、并发、脚本直连 API 只传新数组时，之前的自定义模型整批被覆盖丢失。修复：写入层抽到 `lib/model-settings-store.ts`（`upsertModelSettings`，UPSERT 单语句 SQL 内原子合并，无读改写竞态）——`customModels` 改为**按 id 合并**（新 id 追加末尾、同 id 更新展示名、没提到的旧模型一律保留；`WITH ORDINALITY` 保序），`customModelsRemove: [id]` 按 id 原子删除，`customModelsReplace: true` 才整包替换；`modelCategories` 同改合并语义 + `modelCategoriesUnset` 删 key；`disabledModels` 保持整包替换。前端 `addCustomModel` 只提交新增一条、`removeCustomModel` 按 id 删、`setModelCategory` 单条合并/unset；自定义模型卡片新增「批量导入」入口（每行「模型ID」或「模型ID|展示名」，合并导入显式提示保留原有模型）。回归 `scripts/test-model-merge.ts` 11/11 PASS（快照→改写→还原，真实 5 个自定义模型完好）；`scripts/test-model-settings.ts` PASS；build 通过；/models 200、dev-server.log 无报错。

## 2026-11-16（自定义模型 per-model API 配置 + 移除批量导入）

- **背景**：用户反馈「API 配置保存会覆盖之前已有的 API 配置；下方自定义模型没办法修改 url / apikey 之类的配置；不需要批量导入」。本质是全局只有一套 baseUrl/Key，不同网关的模型互相顶掉，且自定义模型无法单独配置接口。
- **per-model API 配置**：`CustomModel` 扩展 `baseUrl? / apiKey?`（`lib/model-gateway.ts`）——每个自定义模型可带独立 API 地址与 Key；`resolveApiConfigForModel(model)` 调用时模型自带配置优先、缺省回退全局（`callChatCompletions` / `chatViaCompletions` 均改走该解析），全局「API 配置」保存只动全局行、不再影响模型各自的配置。
- **写入层字段级合并**：`UPSERT_MODEL_SETTINGS_SQL` 同 id 更新由「整项替换」改为 `(old || new) - 清除字段`——只覆盖传入的字段（只改展示名不会覆盖 URL/Key），传空串 `""` 或 null ＝ 清除该字段（回退全局）；`customModelsReplace` 路径同样剔除空串字段。
- **API 层**：`normalizeCustomModels` 保留 baseUrl/apiKey（key 不传=不变、空串=清除）；GET/PUT 响应 `toPublicCustomModels` 对 per-model Key 脱敏（`apiKeyMasked`/`hasKey`，永不明文下发）；`/api/model-settings/test` 支持 `model: id`——按该模型已保存的独立配置解析后测连通性（编辑中的值可先测后存）。
- **前端 /models**：自定义模型改为行内编辑表格（展示名 / 独立 API 地址 / 独立 API Key + 保存 / 测试 / 删除 / 清除 Key）；「添加」表单支持可选独立 URL / Key；Key 输入留空=保持不变（不覆盖已保存 Key），「清除 Key」显式发空串回退全局；**移除批量导入**（bulkOpen / bulkText / bulkImportCustomModels + UI 全删）。
- **验证**：`scripts/test-model-merge.ts` 扩展至 18/18 PASS（新增：改名不丢 URL/Key、只改 URL 不丢 Key/展示名、空串清 Key 保留 URL）；`scripts/test-model-settings.ts` PASS；tsc / build 通过；/models 200、dev-server.log 无新增报错；真实配置（5 个自定义模型）经快照还原完好。

## 2026-11-16（工作台多版本 Prompt 展示优化）

- **背景**：用户反馈评测工作台「多版本 prompt 那块，我不需要缓存 prompt，只同步展示 prompt 列表有的内容就行；多个不同纬度的 prompt 左边名字、右边版本（命名都会很短的比如 1.0、2.3）；最上面评测模型的 prompt 那块展示 prompt 大类名字和 prompt 版本」。
- **去缓存 prompt**：版本 chips 不再展示 `run_snapshot` 运行快照（运行时缓存 prompt，`formatVersionChipLabel` 的「快照」入口随过滤成为历史兜底）；`/api/runs/matrix` 删除「最新 = 沉淀 run_snapshot」逻辑（最新直接用 draft_system_prompt，不再产生缓存版本行）；前端 `promptVersions` 由全量 PromptVersion（含 systemPrompt 正文）改为 `PromptVersionLite`（仅 id/versionName/versionType），prompt 正文不再进前端状态，提交钉版本校验同步只认真实版本（历史钉到快照的选择自动回退「最新」）。
- **维度 Prompt 行布局**：由「第一行名字 + 第二行版本 chips」改为单行「左边名字、右边版本」——checkbox + Prompt 名（truncate + title）居左，「当前」徽章与版本 chips（最新 + 历史版本，短名如 1.0/2.3 原样展示）居右紧凑排列；提示文案改为「点击右侧版本可切换历史版本」。
- **顶部摘要卡**：「评测模型的 Prompt」chips 由 `prompt.name · 版本` 改为 `大类名（groupName，缺省回退 prompt.name）· 版本`，prompt 名与版本收进 title 悬浮提示。
- **验证**：tsc 通过、build 通过（26 页面正常生成）、/workbench /models /prompts 全 200、dev-server.log 无报错；`jotl97ayswo1_prompt_versions` 实查仅 2 条手动「保存快照」版本、无 run_snapshot 行。浏览器 MCP 不可用，未做客户端运行时验证。

## 2026-11-16（工作台 Prompt 展示纠正：左边大类、右边子类）

- **背景**：用户纠正上一轮布局——「期望是左边大类，右边子类，然后还有一个问题是，那个最新和v2611是什么东西，直接删了吧」。术语澄清：大类 = Prompt 分组（如「05｜死循环」），子类 = Prompt 名（如「1.0」「2.3」）；「v2611」是自动版本名 `v-20261116081033` 被 `formatVersionChipLabel` 的 `slice(4,8)` 截成的「v 2611」，「最新」是默认版本 chip——两者都是版本选择器产物，全部删除。
- **维度 Prompt 行重排**：改为两列布局——左列 = 大类名（groupName + 「N 个 Prompt」计数，描述进 title），右列 = 子类行（checkbox + Prompt 名 + 当前徽章）；删除「最新」按钮与历史版本 chips（`setPromptVersionChoice` 入口全删）；提示文案改为「左边是大类，右边是子类」。
- **顶部摘要卡**：「评测模型的 Prompt」chips 改为 `大类名 · 子类名`（groupName · prompt.name，groupName 缺省回退 prompt.name），删除「最新」/版本后缀。
- **死代码清理**：`formatVersionChipLabel`、`PromptVersion`/`PromptVersionLite` 类型、`promptVersions`/`promptVersionChoices` 状态、loadBase 版本拉取、prefs v3 的 `promptVersionChoices` 字段（存取两侧）全部移除；运行提交简化为 `prompts: [{ promptId }]`（始终最新草稿，API 端 `promptVersionId` 能力保留不动）。
- **验证**：`tsc --noEmit` 通过、`pnpm run build` 通过、/workbench 200（dev :8000）；dev-server.log 中 `promptVersionChoices is not defined` 为编辑热重载中间态残留（栈帧指向旧 save-effect 行），编辑完成后的请求无新报错。浏览器 MCP 不可用，未做客户端运行时验证。

## 2026-11-16（子类 Prompt 小 tag 交互 + 评测模型输入输出与原因展示）

- **背景**：用户要求「1.0 和 2.0 放在同一排、每个 tag 设计小一点；为什么一定要是对勾，点对应版本 tag 就存 1.0、点了高亮一下就好；评测模型只能看到第一个模型的输入和输出 + 原本的 case 信息；评测结果那块，prompt 最后的结果可能还包含了原因之类的信息，那些原因也要展示出来」。
- **子类 Prompt 小 tag（workbench）**：「评测模型的 Prompt」右列由「每个子类一行 checkbox」改为一行紧凑小 tag（`flex flex-wrap gap-1`，10px chip）；删除 `<input type="checkbox">` 与「当前」徽章；点击 tag = 选中/取消（蓝底高亮 = 已选，再点取消），新选中同时设为当前；「全选维度/清空选择」保留；提示文案改「点击 tag 选中（高亮 = 已选）」。
- **评测模型输入输出展示（run 详情）**：CaseConversation 第二步区块与 RetestResult 补齐评测模型（judge）的输入和输出——「评测模型输入」为 `buildJudgeInput` 构造的用户消息（`/api/runs/[id]` 读取时按 case 数据重建 `judgeInput`；`/api/runs/single-case-eval` 直接返回运行时真实 `judgeInput`），与「评测模型输出」显式分块，和第一步生成模型的输入（对话上下文）+ 输出对称可见。
- **原因/理由解析展示**：`parseJudgeVerdict` 扩展返回 `reason`（JSON 键 reason/reasoning/rationale/explanation/comment/feedback/原因/理由/说明/评价/点评/分析 等取值合并；JSON 不完整时回退正文「原因：…」「理由：…」行）；第二步区块顶部新增结构化「评测结论：通过/不通过 · score · 原因」，RetestResult 同步展示原因；`mapRunItem` 透出 `judgeReason`（历史 run 的 judge_output 也能解析出原因）。
- **验证**：`parseJudgeVerdict` 冒烟 5/5（JSON reason、中文多键「；」合并、关键词行回退、纯结论 reason=null、comment 键）；`tsc --noEmit` / `pnpm run build` 通过；/workbench /runs/[id] /analytics 全 200；dev-server.log 无报错。浏览器 MCP 不可用，未做客户端点击级验证。

## 2026-11-16（评测模型输入配置 + 输入限制）

- **背景**：用户问「我怎么配置评测模型的输入呢，比如我还想加评测模型的输入限制之类的」——第二步 judge 的输入此前由 `buildJudgeInput` 写死（历史对话 + 用户输入 + 模型输出），无配置入口。
- **JudgeFieldVisibility**（`lib/prompt-eval-types.ts`）：8 模块可见开关与 GeneratorFieldVisibility 同构——历史对话/用户输入默认可见；当前错的输出/期望输出/问题类型/严重程度/标注备注/轮次备注默认隐藏；模型输出 = 唯一评判对象恒可见、不进开关。配套 `DEFAULT_JUDGE_FIELD_VISIBILITY` / `JUDGE_FIELD_VISIBILITY_META` / `normalizeJudgeFieldVisibility` / `describeJudgeFieldVisibility`。
- **输入长度限制** `judgeInputMaxChars`（字符，null/0 = 不限制）：`normalizeJudgeInputMaxChars` 归一化；`buildJudgeInput(content, visibility, maxChars)` 超限时先截「输入参考区」保「模型输出区」完整并加 `…（输入超长已截断）` 标记，输出区单独超限才截输出。
- **落库**：migration `20261116220000_judge_field_visibility.sql` + full-schema.sql 幂等升级——`evaluation_runs.judge_field_visibility jsonb` / `judge_input_max_chars integer`；`createEvaluationRun` INSERT 落两列，`toRunRecord` 读出时归一化（老 run null 按默认解释）。
- **API**：`/api/runs`、`/api/runs/matrix`、`/api/runs/single-case-eval` 接受 `judgeFieldVisibility` + `judgeInputMaxChars`，`validateJudgeFieldVisibility`（「历史对话」「用户输入」至少开一个）；`/api/runs/[id]` 按 run 存储配置重建 `judgeInput`（含 originalText/expectedBehavior 等全量内容按开关取用）。
- **UI**：工作台「评测模型配置（第二步）」下新增「评测模型输入配置」面板（8 个 VisibilitySwitch + 敏感徽章 + 长度上限输入 + 一键重置），prefs v3 持久化 `judgeFieldVisibility`/`judgeInputMaxChars`；run 详情头部「第二步评测模型」块展示评测输入可见/隐藏清单徽章 + 「模型输出（恒可见）」+ 长度上限；RetestPanel 重测沿用本次 Run 的评测输入配置。
- **验证**：`scripts/test-judge-input.ts` 54/54（默认防泄漏、输出恒可见、开关、校验、归一化、截断三场景）；`test-generator-visibility` 23/23、`test-judge-verdict` 全过；db:init 落列实查 3 列在库；tsc / build 通过；/workbench /runs /analytics /models 全 200；dev-server.log 无新报错（promptVersionChoices 残留为历史热重载中间态）。

## 2026-11-17（生成模型输入输出进评测输入配置 + 是否经过生成模型开关）

- **背景**：用户要求「评测模型应该也能看到生成模型的输入输出，这些要加到输入配置里面；case 信息（全部上下文 + 错误轮次的模型输出 + 错误 tag）已满足评测模型测试标准；要根据 case 信息单独测试评测模型和评测 prompt 的效果，这种情况不需要经过生成模型，需要一个开关控制是否经过生成模型」。
- **JudgeFieldVisibility 扩展 2 模块**（`lib/prompt-eval-types.ts`）：`generatorInput`（生成模型输入 = 第一步收到的完整输入，默认隐藏、参考）+ `generatorOutput`（生成模型输出，默认可见）；META/normalize/describe 同步，老配置缺键回退默认。
- **「是否经过生成模型」`useGenerator`**（run 级开关，`DEFAULT_USE_GENERATOR = true`，`normalizeUseGenerator` 非布尔回退 true 兼容老 run）：true = 两步流程不变；false = 跳过第一步生成，直接用 case `target_turn.original_text`（错误轮次的模型输出）作为唯一评判对象，单独测试评测模型 + 评测 Prompt——`matched` 只取评审结论（无文本比回退），`generator_output` 落 null。
- **`buildJudgeInput`**：参考区新增【生成模型输入】块（generatorInput 开关 + `generatorInputMessages`，`[role] content` 行）；评判对象区标题按 useGenerator 切换【生成模型输出（唯一评判对象）】/【待评输出（唯一评判对象，取自 case 错误轮次输出）】；`validateJudgeFieldVisibility(visibility, useGenerator)` 经过生成模型时强制「生成模型输出」开启（= 评判对象）。
- **落库**：migration `20261117090000_use_generator_flag.sql` + full-schema.sql 幂等升级 + db:init——`evaluation_runs.use_generator boolean not null default true`（实查在库）。
- **API**：runs / runs/matrix / runs/single-case-eval 接受 `useGenerator`（关闭时 generatorModel 非必填）+ 新可见性键；`/api/runs/[id]` 按 run 配置重建 `judgeInput`（`buildGeneratorMessages` 还原生成模型输入块；skip 模式评判对象 = original_text）。
- **UI**：工作台「是否经过生成模型」流程开关（关 = 生成配置盒「已跳过」徽章、generatorOutput 开关置灰、Badge `生成 0`）+ 评测输入配置多出「生成模型输入（参考）/生成模型输出（评判对象）」2 开关，prefs 持久化；run 详情两步/直接评测区块切换、original_text 加「本次评判对象」徽章、重测沿用 run 的 useGenerator。
- **验证**：`scripts/test-judge-input.ts` 扩展至 82/82（生成输入块、useGenerator 标题切换、useGenerator 校验、normalizeUseGenerator）；`test-generator-visibility` 23/23、`test-judge-verdict` 全过；tsc / build 通过；/workbench /runs /runs/[id] 全 200、API 401 鉴权正常；dev-server.log 无新报错。浏览器 MCP 不可用，未做客户端运行时验证。

## 2026-11-17（工作台布局优化：方案 A 手风琴 + 右列 1234）

- **背景**：用户反馈「评测工作台界面感觉有点不太好了左列特别长，右列 caselist 也会出现展示不完全的情况」，要求先出方案；给出方案 A（手风琴分组）/ B（抽屉）+ 右列 4 项优化与概念说明后，用户拍板「你先按照 a+1234 直接改吧我看看效果」，直接实施。
- **方案 A（左列「运行配置」卡）**：新增 `ConfigSection` 可折叠分组组件（标题 + 折叠态一行摘要 + 展开内容），拆成 ① Prompt 与 Dataset / ② 模型与流程 / ③ 输入配置 / ④ 运行参数；默认 ①②展开、③④收起；摘要行动态汇总（评测 Prompt N 个 · 生成 zero-shot/名 · Dataset 名 / 流程 两步或直接评测 · 生成模型 · 评测 N 个 / 生成 n/8 · 评测 n/10 · ≤N 字 / 并发 · 重试 · 思考）。
- **提示瘦身**：新增 `RuleHint`（「规则说明 ▸」默认折叠长段落）收纳评测 Prompt 规则、生成可见规则、评测输入规则；开关行 hint 维持单行 truncate + title；生成 Prompt / useGenerator 说明压成单行 + title。
- **右列 1234**：① 说明列 `hidden min-[1600px]:table-cell` 响应式隐藏（右列窄时不占宽）；② 说明列 truncate + `title` tooltip；③ case 表 `max-h-[70vh] overflow-auto` + `thead sticky top-0` 表头吸附；④ 顶部 3 摘要卡压成单行 chips（Prompt / Dataset / 模型 / 生成 · 并发 · 重试 · 思考）；表格 `min-w-[760px]` → `min-w-[560px]` 消除常规分辨率横向截断。
- **验证**：`tsc --noEmit` 与 `pnpm run build` 通过；/workbench /runs /models 全 200；dev-server.log 无新报错；ConfigSection 标签 4/4、RuleHint 3/3 配平。浏览器 MCP 不可用，未做客户端点击级验证。

## 2026-11-17（小屏说明列可见 + 手风琴默认全收起 + 开关按使用者记录）

- **背景**：用户反馈「屏幕小的时候都看不到 caselist 中的说明列了；左边的默认全部堆叠起来，但是会随不同使用者的使用情况改变，记录不同使用者的开关情况」——Phase 21 的说明列 `min-[1600px]` 响应式隐藏在小屏上完全藏掉该列，需恢复可见；手风琴默认改为全收起；展开/收起状态要按登录用户各自记忆。
- **说明列小屏可见**：去掉 th/td 的 `hidden min-[1600px]:table-cell`，所有屏宽都显示「说明」列；td 内容改 `max-w-[180px] truncate` + `title` tooltip，窄屏挤压时截断展示而非隐藏，保留 hover 看全文。
- **手风琴默认全收起**：`openSections` 初值由 `{ prompt: true, model: true, input: false, params: false }` 改为 4 组全 `false`（默认全部堆叠），用户展开后才记录。
- **开关状态按使用者记录**（`app/workbench/page.tsx`）：`WorkbenchPrefs` 增加 `openSections`；偏好键按用户分键 `workbenchPrefsKey(userId)`（`prompteval.workbench.prefs.v3.u:<userId>`，未登录/未识别回落共享键）；`readWorkbenchPrefs(userId)` 用户键缺失时回退读共享键（旧数据一次性认领）；接入 `useCurrentUser`（`lib/use-current-user.ts`），偏好恢复 effect 等 `userLoading` 结束后按 `prefsUserId` 读取（`prefsRestoredRef` 防止二次身份解析重复覆盖）；保存 effect 把 `openSections` 写入并带上 `prefsUserId`；`normalizeOpenSections` 归一化（非 true 一律收起）。`loadBase` 内 prefs 读取改走 `prefsUserIdRef.current` 最新快照。
- **验证**：`pnpm exec tsc --noEmit` 与 `pnpm run build` 通过；/workbench 200；dev-server.log / rum-events.log 无新报错。浏览器 MCP 不可用，未做客户端切换手风琴的实机验证。

## 2026-11-17（Prompt 数据模型重构：分组→Prompt 单元+内置版本）

- **背景**：用户要求「prompt 那块以 prompt 为单位，然后内置不同版本；现在以分组为单位、分组里包含不同版本，其实每个分组就代表了一个 prompt；改成以 prompt 为单位，prompt 信息界面可切换不同版本信息、可新增删除版本」——旧「分组→组下 prompts（1.0/2.0）」模型重构为「Prompt 单元→内置版本」，采用真数据迁移（Option B）。
- **数据模型**：`jotl97ayswo1_prompts` = Prompt 单元（group_id 恒 null 遗留兼容）；`jotl97ayswo1_prompt_versions` = 版本（version_type: manual/run_snapshot）；无内容哈希去重（相同内容允许再建版本）；`syncPromptDraft` 使单元 draft_system_prompt 镜像 = 最新 manual 版本内容（版本创建/编辑/删除后调用，删除最新版后回退剩余最新）。`evaluation_runs` 重映射：prompt_id→单元（on delete cascade）、prompt_version_id→版本（on delete set null）、generator_prompt_id→单元、generator_prompt_version_id→版本。
- **迁移**：`supabase/migrations/20261117150000_prompt_unit_version_refactor.sql`（`jotl97ayswo1_schema_flags` key='prompt_unit_version_refactor' 幂等）+ `supabase/full-schema.sql` 同步；分组升格单元行、组下旧 prompts 降为 manual 版本、旧自动快照升格 run_snapshot 隐藏版本、runs 全量重映射。迁移后核对：15 单元（「其他」0 版为旧空分组产物、05｜死循环 2 版、13 个问题类型各 1 版、通用｜评审模板 1 版）/ 15 manual + 14 run_snapshot / 29 runs 全保留。
- **数据层 + API**：`lib/prompt-store.ts`（hashPromptContent/mapPromptVersion/mapPromptUnit/fetchPromptVersions/fetchPromptUnitsWithVersions/fetchPromptUnitWithVersions/createPromptVersion/syncPromptDraft）；`/api/prompts`（GET 单元列表、POST 建单元+可选首版本）、`/api/prompts/[id]`（GET/PUT/DELETE 级联返回 deletedRuns）、`/api/prompts/[id]/versions`（GET ?includeSnapshots、POST 显式创建无去重）、`/api/prompts/[id]/versions/[vid]`（PUT 同步 draft、DELETE 只解除关联返回 detachedRuns）；import-yaml 自动按问题类型建单元（`insert ... where not exists`）。
- **评测链路钉版**：runs / runs/matrix / runs/single-case-eval 支持 `promptVersionId` + `generatorPromptVersionId`；内容解析优先级「显式 systemPrompt > 钉住版本内容 > 单元最新草稿」（judge 与 generator 同规则）；`/api/runs/[id]` 返回 generatorPromptVersionName 等钉版信息。
- **Prompt 管理页重写**（`app/prompts/page.tsx` ~440 行）：左列单元列表+搜索（「N 版」徽章）；右列单元信息编辑 + 版本 tag 切换（点击高亮）+ 版本编辑（名称/备注/System Prompt）+ 新增版本对话框（预填当前版本内容另存）+ 删除版本（ConfirmDialog 提示「运行记录会保留，仅解除关联」、展示 detachedRuns）+ 删除 Prompt（提示 deletedRuns 级联）+ 新建 Prompt（自带版本 1.0 + JUDGE_PROMPT_TEMPLATE）；selectUnit 默认选最新版本。
- **工作台/运行页/analytics 适配**：工作台选择粒度 = 版本条目（id=版本id、groupId=单元id、groupName=单元名、name=版本名；无版本单元跳过不可评测），提交拆 `{promptId: unitId, promptVersionId: versionId}` / generator 同；运行页展示「Prompt 单元 / Prompt 版本（manual/run_snapshot 徽章，未钉版显示用最新草稿）」，RetestPanel 默认选原 Run 钉版→同单元首版→列表首个；analytics RunRow 加 versionName，批次内排序加版本号倒序、行副行展示版本名。
- **验证**：`pnpm exec tsc --noEmit` 干净；`scripts/test-prompt-store.ts` 12/12（列表映射不泄漏 run_snapshot、无哈希去重、draft 镜像/删除回退、fetchPromptVersions manual-only、清理）；test-judge-input 82/82、test-judge-verdict、test-generator-visibility 23/23、test-yaml-parse 全过；/prompts /workbench /analytics /runs/[id] 全 200、API 401 鉴权正常（curl 无法伪造 cookie，未做登录态 API 冒烟）。

## 2026-11-17（Prompt 管理页自定义排序）

- **背景**：用户要求「这个 prompt 管理页面我想可以自己调顺序」——列表排序此前写死 `updated_at desc, created_at desc`（单元）/ `created_at asc, version_name asc`（版本），需支持用户自定义顺序并持久化。
- **落库**：migration `20261117180000_prompt_sort_order.sql` 给 `jotl97ayswo1_prompts` / `jotl97ayswo1_prompt_versions` 加 `sort_order integer not null default 0`；回填保留迁移前展示顺序（单元按 updated_at desc, created_at desc 编号、版本按 created_at asc, version_name asc 编号），`schema_flags` key='prompt_sort_order' 幂等保护回填（重跑不覆盖用户已调顺序）；full-schema.sql 同步建表列 + 幂等升级段。
- **数据层**（`lib/prompt-store.ts`）：`PromptUnitRecord`/`PromptVersionRecord` 暴露 sortOrder；`fetchPromptUnitsWithVersions` / `fetchPromptVersions` 按 `sort_order asc` + 原 tiebreak；`createPromptVersion` 新版本 `sort_order = max+1` 追加单元末尾；`reorderPromptUnits(orderedIds)` / `reorderPromptVersions(promptId, orderedIds)` 整单重排（`unnest with ordinality` 一条 SQL + `assertReorderIds` 校验去重/未知 id）；draft 镜像语义不变（= 最新创建版本内容，与展示顺序无关）。
- **API**：`PUT /api/prompts/reorder`（`{ ids }` 整序单元，guardAdmin）+ `PUT /api/prompts/[id]/versions/reorder`（`{ ids }` 整序该单元版本，guardAdmin）；POST /api/prompts 新单元置顶（`min(sort_order)-1`），import-yaml 自动建单元同步置顶。
- **UI**（`app/prompts/page.tsx`）：左列单元行改「可点选区 + ↑/↓ 按钮」结构（搜索过滤时隐藏按钮避免歧义；乐观更新 + 失败自动回拉）；版本区新增「← 前移 / 后移 →」按钮调整选中版本 tag 顺序（同乐观更新语义）；页头提示补充「列表与版本顺序都可自己调整」。
- **验证**：`scripts/test-prompt-store.ts` 扩展至 17/17（版本反转持久化、新版本追加已调顺序末尾、3 单元整序、未知 id 拒绝）；`tsc --noEmit` 与 `pnpm run build` 通过（新路由 /api/prompts/reorder、/api/prompts/[id]/versions/reorder 已注册）；/prompts /workbench 200、未带会话 PUT reorder 返回 401（鉴权正常）、dev-server.log 无报错且可见用户会话 PUT /api/prompts/reorder 多次 200（实机调序成功）。

## 2026-11-17 结果汇总「按 Case」视角

- **问题**：结果汇总原布局是「维度（Prompt × 版本 × 模型）为行 → 该维度下多少 case 有问题」的聚合视角，用户需要的是「单个 case 为行 → 该 case 在各维度上是否有问题」。
- **新增**：`app/api/analytics/case-matrix/route.ts` —— 按批次（缺省取最近已完成批次）返回 `dimensions`（每个 run = 一个维度，含 Prompt 名/版本/模型/序号）+ `cases`（problemTypes/severity/labelComment/passed/failed/abnormal/cells），判定口径与运行详情页一致（优先评审结论，失败/解析失败归为 abnormal）。支持 datasetId / promptId / model 筛选（与汇总页筛选项对齐）。
- **新增组件**：`components/CaseDimensionMatrix.tsx` —— case 行 × 维度列矩阵；绿 ✓ 该维度无问题、红 ✗ 该维度有问题、黄 ⚠ 异常/未判定、「–」该 case 未在此维度运行；行可展开、单元格可打开该 case 的维度明细弹窗（score / 评审原因 / 原始评审输出 / 跳转运行详情 `?case=` 深链）。
- **结果汇总页**：矩阵批次（runCount > 1）默认切到「按 Case」，可一键切回「按维度」；单次运行保持原视图。
- **运行详情页**：支持 `?case=` 深链，明细加载完成后自动打开该 case 详情弹窗（只应用一次）。
- **验证**：`npx tsc --noEmit` 0 error；`pnpm run build` 编译通过（含 `/api/analytics/case-matrix`）；dev 日志无编译错误；`/api/page-health` 客户端链路检查通过。

## 2026-11-17 按 Case 矩阵列宽压缩

- 问题：13 个维度各占一列（每列 112px、两行截断的名称），整表横向极宽，需要左右拖动才能看全。
- 改法：
  - 列头压成 `#N`（宽 36px），维度全名移到上方「维度图例」（2/3/4 栅格，可折叠、悬浮显示全名与模型）；
  - 单元格从 `h-7 min-w-[52px]` 的色块按钮改为 `h-6 w-6` 图标格；
  - 新增「问题维度」列，直接列出该 case 有问题的维度编号（≤4 个，更多显示 +N），鼠标悬浮显示全名，颜色区分「仅不通过」/「含异常」；
  - case 行从两行（caseId + 标签行）改为单行（caseId + 严重度 + 首个问题类型 +N），标签细节移到展开区顶部完整展示；
  - 图例行内合并了通过/不通过/异常/未运行的色块说明，删掉底部重复的长段说明。
- 验证：`tsc --noEmit` 0 error；`pnpm run build` 编译通过；page-health 客户端链路通过；dev 日志无新错误（日志中 62885/62893 的 Syntax Error 来自编辑过程中的中间态，重新编译后已消失）。

## 2026-11-17 运行详情抽屉内嵌（进行中）

- 问题：结果汇总「按 Case」抽屉里点「运行详情」要整页跳转 /runs/[id]?case=，该页加载整个 run 全部 case 明细（含 messages + 服务端重建评测输入）后再自动打开目标 case，慢。
- 方案：1) 新增 /api/runs/[id]/case/[caseId] 只取单 case；2) CaseConversation/RetestPanel 抽成共享组件；3) 抽屉内直接切换到运行详情视图。

### 完成（2026-11-17 运行详情抽屉内嵌）

- 新增 `app/api/runs/[id]/case/[caseId]/route.ts`：单 case 运行详情（run 元信息 + 该 case 的完整 item，含服务端重建的 generator/judge 输入），复用 mapRunItem/buildJudgeInput，口径与整页一致。
- 新增 `components/RunItemDetail.tsx`：CaseConversation、RetestPanel、RunItemDetailView、RunConfigChips 抽成共享组件（供运行详情页与汇总抽屉复用）。
- `app/runs/[id]/page.tsx` 改为复用共享组件（660 行 → 126 行），页面行为不变（含 ?case= 深链）。
- `CaseDimensionMatrix`：抽屉里点「运行详情」不再整页跳转 /runs/[id]?case=，改为抽屉内直接切换到 EmbeddedRunDetail（按需 fetch 单 case API），顶部带「返回维度结论」与运行配置 chips；关闭抽屉/返回均恢复维度结论列表。
- 验证：tsc 0 error；pnpm build 通过（路由表含 /api/runs/[id]/case/[caseId]）；/analytics 与 /runs 200；page-health 客户端链路通过；无 RUM 运行时错误。API 未登录返回 401 属预期（guardMember 与其他接口一致）。

## 2026-11-17 按 Case 矩阵去掉「问题维度」列，改末尾「是否有问题」tag

- 需求：中间逐维度的 #N 编号列没必要（展开/图例里都能看到），在整行最后加一个总体结论 tag：全部通过 = 没问题，任一维度没通过 = 有问题。
- 改法：删除表格第二列「问题维度」（原列出 #N 编号摘要），把 case 列后面的顺序调整为「case 行 → 各维度 #N 图标格 → 是否有问题 tag」；tag 悬浮仍可看到未通过维度数与维度全名；含异常时 tag 用琥珀色。
- 列数不变（1 + N + 1），展开行 colSpan 仍为 dimensions.length + 2。
- 验证：tsc 0 error；pnpm build Compiled successfully；/analytics 200；page-health 通过；无 RUM 错误。

## 2026-11-17 按 Case 矩阵新增「数据汇总」

- 需求：需要一个数据汇总，例如「一共多少个 case，通过了多少个」。
- API `/api/analytics/case-matrix` summary 扩展：failedCases（纯不通过）、abnormalCases（不通过中含异常）、totalCells / passCells / failCells / abnormalCells、casePassRate（cleanCases / caseCount）、cellPassRate（passCells / totalCells）；每个 dimension 增加 coverage / passed / failed / abnormal。
- 前端 `components/CaseDimensionMatrix.tsx` 新增 `MatrixSummary`：四张指标卡（Case 总数 / 通过 / 未通过 / Case 通过率）+ case 级通过率分色条（绿通过 / 红纯不通过 / 琥珀含异常）+ 判定格统计行 + 可折叠的「各维度通过率」表，替换原来顶部的三个小标签。
- 验证：tsc 0 error；pnpm build Compiled successfully；/analytics 200；page-health 通过；无 RUM 错误；用同口径 SQL 核对最新批次数字一致（1 case、13 维度、通过 4 格 / 不通过 9 格、格通过率 30.8%）。

## 2026-11-17 评测结论解析增强（支持「有问题/没问题」等写法）

- 背景：之前解析器只认 通过/不通过、正确/错误、goodcase/badcase、JSON 的 score/pass/verdict；用户打算在评测 prompt 里要求模型输出「通过 / 不通过」「有问题 / 没问题」，其中「有问题 / 没问题」解析不出来，会落到「未给出结论」再回退文本精确比对（几乎必然不通过）。
- `lib/run-utils.ts` `parseJudgeVerdict` 重写为三级：
  1. JSON：新增中文键（结论/判定/结果/通过/是否通过/有问题/是否存在问题），`有问题: true` 取反为不通过；值支持 是/否、通过/不通过、有问题/没问题 等字面量。
  2. 标签行：`结论：X` / `判定：X` / `是否通过：否` / `是否有问题：是`（语义取反），先于整段扫描，避免原因正文里的「错误」带偏判定。
  3. 整段兜底：无歧义否定 → 否认问题（没问题/未发现错误）→ 整段纯判定词 → 承认问题 → 笼统肯定。
- 新增 `resolveItemVerdict`：读取时用当前解析器重新解析 judge_output 作为权威判定（历史数据无需重跑），`mapRunItem` / case-matrix API 共用。
- 新增 `summarizeRunItems`：`/api/runs/[id]`、`/api/analytics` 改为从明细重算 matched/accuracy，避免解析口径升级后与库里存量计数不一致。核对 26 个历史 run，0 处不一致（存量数据都是旧解析器本就能识别的格式）。
- `lib/prompt-templates.ts` 默认评审模板补充「结论：通过 / 结论：不通过」固定尾行与可选 reason 字段。
- 验证：`scripts/test-judge-verdict.ts` 全部用例通过（含新增 20 个「有问题/没问题/标签行/markdown/英文」用例）；`tsc --noEmit` 0 error；`pnpm run build` Compiled successfully；`/analytics` 200；page-health 通过；无 RUM 错误。

## 2026-11-17 「评测模型给通过但显示不通过」排查

- 现象：线上 /analytics 抽屉里，评测模型输出「输出：通过 理由：……」，评测结论却显示「不通过」。
- 根因（两层）：
  1. **该 run 在旧解析器时期跑完**：旧版解析器在整段文本上先扫否定词表（含裸「错误」二字），截图理由里的「语义上不与**错误**输出相似」命中 → 判不通过，压过了「通过」。修复（parseJudgeVerdict 三级解析 + resolveItemVerdict 重算）在 15:40 提交、15:41 部署；截图 run 在此之前跑，读取路径已经重算 —— 但旧格式「输出：通过」的标签词表里没有「输出」，只能靠理由里的「符合」碰运气判通过，不稳定。
  2. **解析器补齐「输出：通过 / 输出：不通过」标签行**：VERDICT_LABEL_RE 加入「输出」，标签值经 coerceBoolish 精确匹配（pass/通过/没问题/是…），不再依赖整段扫描。
- 同口径收尾：/api/runs 列表接口的 matched/accuracy/batchMatchedCases 也改为从明细 summarizeRunItems 重算（此前只有 runs/[id]、analytics、case-matrix 重算，列表页仍是存量列）。
- 验证：截图原文新解析器 pass=true（带 reason）；「输出：不通过+理由含正确」仍 false；test-judge-verdict.ts 全部用例通过；tsc 0 error；build Compiled successfully；page-health 通过；无 RUM 错误。

## 2026-11-17 Prompt 管理页：拖拽排序 + 底部统一保存

- 需求：上下调整按钮不好用，改成拖动挪动；底部「保存版本」按钮直接替换页头「保存 Prompt」按钮。
- 改动（`app/prompts/page.tsx`）：
  - 左侧 Prompt 列表：去掉上移/下移按钮，改为行首 `GripVertical` 手柄拖拽（HTML5 DnD，手柄 draggable 以免点选/选文字误触发）；拖到目标行上半/下半决定插入前后，蓝色横线指示落点；搜索过滤时禁用拖拽（避免只排到过滤结果里）。松手即调 `PUT /api/prompts/reorder`。
  - 版本标签：去掉「前移/后移」按钮，改为标签自身可拖动（用 span 而非 button，规避 Firefox/Safari 对 button draggable 的不稳定），按 clientX 判断插入前后，蓝色竖线指示；松手调 `PUT /api/prompts/[id]/versions/reorder`。
  - 保存：删除页头「保存 Prompt」与独立 `saveUnit`/`saveVersion`，合并为 `saveAll()` —— 一次 PUT Prompt 信息 + PUT 当前版本内容，任一失败都汇总报错；底部按钮文案改为「保存」并加说明；无选中版本时提供「仅保存 Prompt 信息」。
- 验证：tsc 0 error；pnpm build Compiled successfully；/prompts 200；page-health 通过；dev 日志无编译错误；无 RUM 错误。

## 2026-11-17 数据汇总口径统一为 case 级

- 问题：用户看到「按 Case」汇总里 Case 通过率 28.6%（4/14）和判定格通过率 50.0%（14/28）不一样，疑惑哪个是对的；要求汇总只按单条 case 的最终结论算。
- 解释（非 bug）：两个数字口径不同且各自自洽。该批次 14 case × 2 维度，其中 6 个 case 两维度结论不一致（#1✗#2✓ 或 #1✓#2✗）——case 口径下这 6 个都算「有问题」（任一维度未通过即有问题），格口径下贡献 6 通过+6 不通过。差距全部来自这 6 个 case。
- 改动（CaseDimensionMatrix.tsx MatrixSummary）：删除「判定格：共 N · 通过 N · 不通过 N · 异常 N（格通过率 N%）」整行；顶部说明改为「汇总口径：按单条 case 的最终结论（『是否有问题』列）统计」；新增含异常 case 数的提示。
- 验证：tsc 0 error；build Compiled successfully；/analytics 200；page-health 通过；无 RUM 错误。

## 2026-11-17 按 Case 矩阵默认展示全部 case

- 需求：矩阵默认展示全部 case（此前默认开着「只看有问题的 case」，导致用户看到列表只有 9 行、汇总卡却是通过 6 / 未通过 9，误以为统计错了）。
- 改动（components/CaseDimensionMatrix.tsx）：`onlyProblems` 默认值 true → false；切换按钮文案改为在「显示全部 case（N）」与「只看有问题的 case」之间切换，带上总数便于对照。
- 排序不变：有问题的 case 仍排在最前（问题维度多的更靠前），通过的排在后面。
- 验证：tsc 0 error；pnpm build Compiled successfully；/analytics 200；page-health 通过；无 RUM 错误。

## 2026-11-17 重测面板标签去掉括号说明

- 需求：「评测模型的 Prompt（第二步评审用）」标签带括号说明会折成两行不好看，删掉括号内容。
- 改动：components/RunItemDetail.tsx 重测面板 label 改为「评测模型的 Prompt」。
- 验证：tsc 0 error；build Compiled successfully；页面 200；无 RUM 错误。

## 2026-11-17 运行详情删除「评测结论/原因」重复摘要块

- 需求：第二步评审区的「评测结论：通过 + 原因：…」解析摘要块与下方「评测模型输出」原文（输出：通过 理由：…）内容几乎一样，没必要展示。
- 改动：components/RunItemDetail.tsx 删除该摘要块（judgeOutput 存在时的结论+原因卡片）；结论/分数信息仍由基础信息区「结果」徽章和 Judge 区头部的 score 徽章承载。
- 验证：tsc 0 error；build Compiled successfully；/analytics 200；无 RUM 错误。

## 2026-11-17 工作台顶部 Prompt 芯片去掉选中高亮

- 需求：顶部摘要条里选中的 Prompt 芯片不要高亮（蓝底白字），因为它跟随右侧编辑对象（selectedPromptId）变化，与「checkbox 多选」交互不符且误导。
- 改动（app/workbench/page.tsx 摘要条）：Prompt 芯片统一为中性样式（bg-slate-100），删除与 selectedPromptId 比对的三元高亮逻辑及配套的 text-blue-100。运行配置区的版本 tag 高亮（点击选中语义）保持不变。
- 验证：tsc 0 error；build Compiled successfully；/workbench 200；无 RUM 错误。

## 2026-11-17 「不使用 Prompt」选项去掉括号说明

- 需求：下拉选项文案简化，去掉括号里的补充说明。
- 改动：app/workbench/page.tsx 生成 Prompt 下拉 `不使用 Prompt（zero-shot 测试模型原始能力）` → `不使用 Prompt`；components/RunItemDetail.tsx 重测面板 `不使用（zero-shot）` → `不使用`。
- 验证：tsc 0 error；build Compiled successfully；/workbench 200；无 RUM 错误。

## 2026-11-18 统一下拉选择框样式
- 新建 components/Select.tsx：自定义弹层下拉（收起态与站内输入框一致；展开态支持分组标题、选中勾标、悬浮高亮、Esc/点外关闭；size sm/md）
- 全站 30 处原生 <select> 全部替换为 Select 组件：workbench(9)、analytics(4)、datasets(6)、models(2)、members(2)、runs/[id](3)、RunItemDetail 重测面板(4)
- 数字值（并发/重试/每页条数）用 String() 转换；分类/角色/严重度等选项抽成页面级常量
- tsc --noEmit 通过；pnpm build 通过；6 个页面 + runs/[id] HTTP 200；page-health 全部 ok；dev 日志无新错误

## 2026-11-18 Select 面板裁剪修复 + Case 详情结构调整

1. **Select 组件下拉面板被 overflow 容器裁剪**（工作台 Dataset 选择框反馈「箭头转了但面板看不见」）：
   - 根因：面板原为触发器旁 `absolute` 定位；工作台 `ConfigSection` 卡片（overflow-hidden）、右侧表格滚动区（max-h-[70vh] overflow-auto）都会把面板裁掉。
   - 修复：`components/Select.tsx` 面板改 `createPortal(document.body)` + `fixed` 定位（z-[9999]），按触发器 `getBoundingClientRect` 计算 top/left/width；下方空间不足自动向上展开；`document` 捕获阶段监听 scroll，内部滚动容器滚动时面板跟随；同构 `useIsomorphicLayoutEffect` 避免 SSR 告警。
2. **Case 详情（RunItemDetail.tsx CaseConversation）**：
   - 基础信息 4 格（sample_id/原始文本/模型生成/结果[匹配|不匹配|未判定]）→ 3 格：id / 描述（labelComment）/ 结果（matched=true 绿「没问题」，false 红「有问题」，null 琥珀「有问题」）；期望行为保留。
   - 区块顺序：基础信息 → 两步评测（评测内容）→ 目标轮次 → 对话上下文（评测内容与对话上下文互换）。
3. 验证：tsc ✓、build ✓、/workbench 200 + page-health ✓。

## 2026-11-18 Dataset 切换移至 Case List + 失败/错误口径拆分
- workbench/page.tsx: Dataset Select 从左侧 ConfigSection ①（评测 Prompt）移除，移入 Case List 卡片头部（标题旁，宽 56），选择后仍自动触发 loadCases；ConfigSection ① 标题改为「① 评测 Prompt」，摘要保留当前 dataset 名。
- 运行进度统计卡：原 6 格中「失败 = mismatched+parseFailed+failed」拆为 7 格 —— 错误 = progress.mismatched（判定不一致），失败 = progress.failed（仅运行失败），与各 Prompt 行的 正确/错误/异常 口径对齐。
- 验证：tsc 0 错误、pnpm build 通过、/workbench 200、page-health ok、dev-server.log 无异常。

## 2026-11-18 Case 基础信息「描述」改用问题 label
- 需求：Case 详情基础信息的「描述」格由标注备注（labelComment）改为原本的问题 label（problem_types）。
- 改动：components/RunItemDetail.tsx 描述格改显 item.problemTypes.join('、')，空时显示 -。
- 验证：tsc 0 错误、build 通过、/analytics 200、page-health ok、无 RUM 错误。

## 2026-11-18 「Prompt：不使用System Prompt」文案
- 需求：把「Prompt：zero-shot（不带 system prompt）」改为「Prompt：不使用System Prompt」。
- 改动 2 处展示文案：
  - app/workbench/page.tsx:1340 生成模型下方的 Prompt 说明行：未选 Prompt 时显示「不使用System Prompt」。
  - app/runs/[id]/page.tsx 运行详情「第一步生成模型」副标题：未选 Prompt 时显示「不使用System Prompt」。
- 备注：下拉占位符（不使用 Prompt）、摘要 chip（zero-shot）与 config 注释未改动。
- 验证：tsc --noEmit 0 错误；pnpm build 通过；/workbench 200；dev-server.log 无异常。

## 2025-xx 弹窗宽度统一（max-w-3xl → max-w-5xl）
- 需求：结果分析页「Case × 维度」详情弹窗加宽，与运行详情页的 Case Detail 弹窗尺寸一致。
- 改动：components/CaseDimensionMatrix.tsx 弹窗容器 `max-w-3xl` → `max-w-5xl`（与 app/runs/[id]/page.tsx 的 Case Detail 弹窗对齐）。
- 验证：tsc --noEmit 0 错误；pnpm build 通过；dev-server.log 正常浏览器流量均 200。
- 2026-11-18: 两步评测区块标题下新增「最后一轮输入」展示（RunItemDetail.tsx CaseConversation）：取 messages 中最后一条非 assistant 消息，缺失时回退 target_turn.user_prompt；tsc/build/页面 200 通过。

## 2026-11-18 统一结果标签 + 重测「覆盖本次结果」
- 需求 1（统一结果标签）：用户截图指出同一 case 在「Case 结果列表」显示「错误」而「Case 基础信息」显示「有问题」，全站标签口径不一致。统一为：**没问题**（绿，matched=true）/ **有问题**（红，matched=false）/ **失败**（琥珀，仅运行/解析失败）。
  - app/runs/[id]/page.tsx：筛选下拉（正确→没问题、错误→有问题）；列表结果列修复 failed/parse_failed case 被标「错误」的 bug（现在标琥珀「失败」）；顶部统计卡「正确/实跑→没问题/实跑」「失败→未通过（有问题 X / 失败 X）」。
  - components/RunItemDetail.tsx：RetestResult「正确/错误」→「没问题/有问题」；Case 基础信息 matched=null 由「有问题」改为「失败」。
  - app/workbench/page.tsx：运行中统计卡、各 Prompt 实时/最终准确率的「正确/错误」→「没问题/有问题」。
  - app/analytics/page.tsx：ResultBreakdown 与「按维度」表头「正确/错误」→「没问题/有问题」。
  - app/style-preview/page.tsx：mock 数据同步。
  - 保留：解析器词表提示文案中的「通过/不通过、正确/错误」（描述模型输出格式，非结果标签）。
- 需求 2（重测覆盖本次结果，此前被打断未完成）：
  - 新增 `app/api/runs/[id]/case/[caseId]/overwrite/route.ts`（admin）：把单 case 临时重测结果写回 evaluation_run_items（generator/judge 输出、matched、status、耗时、重试），并 refreshRunCounts 重算该 run 判定分布。
  - lib/run-utils.ts：refreshRunCounts 导出。
  - components/RunItemDetail.tsx：RetestPanel 增 runId/onOverwrite 透传；RetestResult 增「覆盖本次结果」按钮（覆盖中/已覆盖状态 + 失败提示；非 run 上下文仍显示「临时测试，不保存」）。
  - 调用方：runs/[id] 页覆盖后 loadDetail() 刷新 + effect 同步抽屉内 item；CaseDimensionMatrix EmbeddedRunDetail 覆盖后静默刷新矩阵并返回维度结论视图（新增 load 回调 + useCallback）。
- 验证：tsc --noEmit 0 错误；test-judge-verdict 全部通过；pnpm build 通过（含新 overwrite 路由）；/workbench、/analytics、/runs/[id]、/style-preview 200；dev-server.log 无新错误。

## 2026-11-18 Prompt 保存增加确认弹窗
- 需求：Prompt 管理页底部「保存」（及空态的「仅保存 Prompt 信息」）点击后先弹确认框，避免误触覆盖已上线版本。
- 实现：
  - app/prompts/page.tsx：confirmState 类型扩展 tone('danger'|'primary')/confirmText 字段；新增 requestSaveConfirm()（primary 蓝色「保存」按钮，message 带当前 Prompt 名称，selectedVersionId 存在时提示覆盖线上版本，detail 说明不影响运行中的评测）；两个保存按钮 onClick 由 saveAll 改为 requestSaveConfirm；ConfirmDialog 渲染透传 tone/confirmText（默认仍为 danger/确认删除，删除确认行为不变）。
- 验证：tsc --noEmit 0 错误；pnpm build 通过；/prompts 200；dev-server.log 无新错误。

## 2026-11-18 结果标签（Badge）样式优化
- 需求：运行详情「结果」列的 有问题/没问题/失败 胶囊 tag 太丑——rounded-full 大内边距 + font-bold，窄列里「有问题」折成两行（有问/题）。
- 实现：
  - app/runs/[id]/page.tsx + components/RunItemDetail.tsx 两处 Badge 统一改为：rounded-md 小圆角、px-2 py-0.5 更紧凑、font-semibold、whitespace-nowrap 防止中文折行、gap-1 统一图标间距；去掉 ring-1 描边（更清爽）；图标 mr-1 移除（由 gap-1 接管）。
- 验证：tsc --noEmit 0 错误；pnpm build 通过；dev-server.log 真实浏览器 GET /runs/[id]、/workbench 均 200。

## 2026-11-18 屏幕小尺寸兼容性修复
- **Dataset 管理页（用户截图问题）**：`app/datasets/page.tsx` Case List 表格的「操作」列原来是 `sticky right-0`，小屏横向滚动时右侧固定列叠在「审查状态」列上方，把 approved 徽章盖住（截图中红框）。改为普通列 + `min-w-[120px]`，表格本身有 `min-w-[900px]` + `overflow-x-auto`，小屏时整体横向滚动，不再互相遮挡。
- **运行详情页**：`app/runs/[id]/page.tsx` 同样的 sticky「操作」列问题（窄屏盖住「耗时」列），同样去掉 sticky + 加 `min-w-[104px]`。
- **成员管理页**：`app/members/page.tsx` 成员表无 overflow 包裹（userid 长串会撑破布局），包上 `overflow-x-auto` + 表格 `min-w-[640px]`。
- **风格预览页**：`app/style-preview/page.tsx` 三处固定两栏 grid（`grid-cols-[0.9fr_1.1fr]`、`[0.95fr_1.05fr]`、`[380px_1fr]`）在小屏挤压，改 `grid-cols-1` + `lg:` 恢复两栏；顶部指标 `grid-cols-4` 改 `grid-cols-2 md:grid-cols-4`。
- **验证**：`npx tsc --noEmit` 通过；`pnpm run build` 通过；7 个页面 curl 均 200；page-health（datasets/style-preview）ok；dev-server.log 无新增报错（line 5391 的 useLayoutEffect 报错为历史遗留）。

## 2026-11-18 小屏修复后续：表格压缩（针对"并没有修复啊"）
- 排查：用户截图（jotl97ayswo1-preview.../datasets，红框指向 Case List 表最右侧「操作」图标被裁一半）。核实 preview 站点 chunk 已含 12:58 的去 sticky 修复（min-w-[120px] 存在、sticky right-0 为 0），说明用户看到的是"修复后仍溢出"：表格各列自然宽度合计仍大于卡片内容宽（900px 最小宽 + px-4/px-5 内边距），最后一列被卡片圆角边缘裁切，需要横向滚动才能看到操作图标。
- 修复（让表格在典型桌面宽度下无需滚动即可完整显示）：
  - app/datasets/page.tsx：表格 min-w 900→820；表头/单元格 px-4→px-3（操作列 min-w 120→104）；问题类型 max-w 200→180；问题描述 max-w 280→240。
  - app/runs/[id]/page.tsx：表格 min-w 900→820；case_id 列 px-5→px-4、中间列 px-3→px-2.5、操作列 px-5→px-4（min-w 104→92）。
- 验证：tsc --noEmit 通过；pnpm build 通过；dev server chunk 已含 min-w-[820px]（旧 min-w-[900px] 为 0）。
- 备注：preview/production 站点需重新部署后生效（最近一次部署 12:11 早于 12:58 的首次修复）。

## 2026-11-18 工作台 Case List 小屏裁切修复（"dataset修复了，但是工作台的caselist没有修复"）
- 排查：工作台 Case List 位于 `xl:grid-cols-[360px_minmax(0,1fr)]` 的右列，卡片 p-5 后内容宽在 1280px 视口下约 700px；表格 `min-w-[560px]` 时列宽由内容撑开（`sample_id` 的 mono 长串 + `说明` 列 `td` 上的 `truncate` 在 auto 布局下不生效），实际总宽会超出卡片，最右「操作」列被圆角边缘裁切。更关键的是 `app/globals.css` 全局把滚动条 `width/height: 0; display: none`，即使有 `overflow-auto` 也看不到横向滚动条，用户完全没有"可以滚动"的提示，表现为列直接消失。
- 修复：
  - app/workbench/page.tsx Case List 表格：改 `table-fixed` + `<colgroup>` 固定列宽（选择 48 / sample_id 与问题类型弹性 / 严重度 68 / 状态 104 / 操作 72），`min-w` 560→480，表格整体总能塞进容器，不再向外溢出；`truncate` 在 fixed 布局下真正生效。
  - 合并「说明」列到 sample_id 单元格下方（7 列→6 列），保留 `title` 悬浮全文；问题类型 tag 加 `max-w-full truncate` + `title`，长标签不再撑列。
  - 严重度/状态/操作列表头与单元格 px-3→px-2 收紧，Badge `whitespace-nowrap` 保证单行。
  - app/globals.css 新增 `.thin-scrollbar` 工具类（8px 细滚动条 + 浅灰滑块），并应用到工作台 Case List、datasets、runs/[id]、analytics、members、models（两处）、CaseDimensionMatrix 的所有 `overflow-x-auto` 容器——极窄屏下真的需要横向滚动时用户能看见滚动条。
- 验证：`npx tsc --noEmit` 0 错误；`pnpm run build` 通过；构建产物 chunk 中确认含 `thin-scrollbar max-h-[70vh]`、`min-w-[480px] table-fixed`；`thin-scrollbar` 已进入编译后 CSS；dev-server.log 无新增报错。
- 备注：preview/production 需重新部署后生效。

## 2026-11-18 工作台 Case List 整行可点选
- 需求：复选框太小不好点，希望点这一行除「运行」外的其他位置也能切换选中。
- 修复（app/workbench/page.tsx Case List）：
  - `<tr>` 加 `onClick={() => toggleCase(item.id)}`，仅当 `item.testable && !running` 时生效；不可测试或运行中不加点击行为（`onClick` 传 undefined）。
  - 行加 `cursor-pointer hover:bg-slate-50`；选中行 `bg-blue-50/60 hover:bg-blue-50`，切换有 `transition-colors` 视觉反馈。
  - 复选框 `onClick` 上 `e.stopPropagation()`，避免与行点击叠加导致双切换；尺寸 `h-4 w-4` + `accent-blue-600`，`disabled` 时 `cursor-not-allowed`。
  - 「运行」按钮 `onClick` 内先 `e.stopPropagation()` 再 `run('single', item.id)`，避免点运行时误切换选中；按钮补 `bg-white` 保证在选中行浅蓝底上仍清晰。
  - 复选框 `disabled` 条件补上 `running`，与整行可点状态保持一致。
  - 行点击前检查 `window.getSelection()?.toString()`：用户拖选/复制 sample_id 等文本时不触发切换，避免误操作。
- 验证：`npx tsc --noEmit` 0 错误；`pnpm run build` 通过；`/workbench` curl 200；page-health ok（HMR websocket open）；dev-server.log 无新增报错。
- 备注：preview/production 需重新部署后生效。

## 2026-11-18 运行详情页 case 顺序修复
- 问题：/runs/[id] 结果列表按 case_id 末尾数字（轮次号）排序，case_1084_1 排在 case_1041_7 前面。
  原排序 SQL 用 substring('(\d+)$') 只取最后一个数字组，前缀 regexp_replace 后无区分度。
- 修复：app/api/runs/[id]/route.ts 改为自然排序 —— regexp_matches 提取全部数字段成整型数组逐位比较（case 编号优先，其次轮次号），已用真实 run 数据（107 条）验证顺序正确。
- 前端 /runs/[id]/page.tsx 只有 filter 无 sort，保留 API 顺序；npx tsc --noEmit 通过。
- 注意：需重新部署后线上可见。

## 2026-11-18 工作台评测模型改为单选（默认 DeepSeek-V4.1-Flash）
- 需求：评测模型一次只能选一个，默认 deepseek-flash-4.1，复选框改单选框。
- 改动（app/workbench/page.tsx）：
  - 状态 `selectedModels: string[]` → `judgeModel: string`，新增常量 `DEFAULT_JUDGE_MODEL = 'model-deepseek-v4.1-flash'`。
  - 模型列表加载后：保留仍可用的选择，否则优先默认 DeepSeek-V4.1-Flash，再回退第一个可评测模型（eval/both）。
  - prefs 持久化改存 `judgeModel`；读取时兼容旧键 `selectedModels`（取第一个非空项迁移）。
  - 评测模型列表 checkbox → radio（name="judge-model"），去掉「全选/取消全选」按钮。
  - 文案单数化：折叠头 summary 显示所选模型名、「请选择第二步评测模型」、「按 Prompt × 评测模型 X 生成 Run」；运行提示 `N 个 Prompt × 评测模型 X`。
  - 运行 payload 仍为 `models: [judgeModel]`（后端接口不变，数组单元素）。
- 验证：`npx tsc --noEmit` 0 错误；`pnpm run build` 通过；dev-server.log 无新增报错；构建产物含 `judge-model` radio。
- 备注：preview/production 需重新部署后生效。

## 2026-11-18 删除工作台「模型与流程」底部说明文字
- 需求：删掉「第一步生成模型：ai-call；将按 Prompt × 评测模型 X 生成 Run。」这段说明。
- 改动（app/workbench/page.tsx ② 模型与流程 ConfigSection 底部）：移除该动态拼接段落，仅在未选择评测模型时保留「尚未选择评测模型，请选择第二步要参与评测的模型。」提示。
- 验证：`npx tsc --noEmit` 0 错误；`pnpm run build` 通过；/workbench 返回 200，page-health 通过。
- 备注：preview/production 需重新部署后可见。

## 生成 Prompt 下拉展示完整名称
- 问题：工作台「生成模型的 Prompt」下拉触发器只显示版本名（如「1.0」），看不出属于哪个 Prompt（选项 label 只有版本名，分组标题不进触发器）。
- 修复：workbench/page.tsx 生成 Prompt Select 选项改为平铺（去掉分组），label 用 promptEntryLabel（Prompt 名 + 版本名，如「05｜死循环 1.0」），触发器与面板显示一致。
- 验证：tsc 无错误、build 成功、/workbench 200、page-health 通过。

## 顶部摘要栏按「生成 / 评测」分组
- 问题：工作台顶部摘要栏条目混排（Prompt、Dataset、模型、生成/并发/重试/思考各自成段），生成相关与评测相关内容交叉，逻辑不清。
- 修复：重排为 Dataset → 生成（Prompt + 生成模型 + 并发/重试/思考）→ 评测（评测 Prompt chips + 评测模型）三段；生成段在关闭「直接用 case 错误输出评测」开关时整体隐藏，避免展示无效配置。生成模型名通过 availableModels 反查展示（此前摘要栏未展示生成模型）。
- 验证：tsc 无错误、build 成功、/workbench page-health 通过。

## 删除「不选 = zero-shot（不带 system prompt）」提示
- 需求：删掉工作台「生成模型的 Prompt」下拉下方的说明文案。
- 修复：workbench/page.tsx 移除该提示 div（连同 title 提示），下拉框上方已有「可选 / zero-shot / 已选」Badge，信息不丢失。代码注释与解析器说明中的同类表述保留未动。
- 验证：tsc 无错误、build 成功、dev-server.log 无新增报错。

## 移除工作台静态「使用流程」步骤条
- 问题：该步骤条是静态装饰（始终显示同样 4 步、无当前步骤高亮、不可点击跳转，desc 仅藏在 tooltip），并不能真正引导用户。
- 改动（app/workbench/page.tsx）：删除页面顶部 USAGE_STEPS 常量与页头下方步骤条渲染块；移除随之不再使用的 Compass 图标导入（ChevronRight 仍在手风琴中使用，保留）。
- 验证：`npx tsc --noEmit` 0 错误；`pnpm run build` 通过。
- 备注：preview/production 需重新部署后可见。

## 工作台「使用流程」改为状态驱动的真实引导
- 问题：上一版是静态步骤条，没有引导价值（用户质疑后曾误删）。需要的是跟着当前配置状态走的流程。
- 改动（app/workbench/page.tsx）：
  - 新增 `GuideStep` 类型与 `guideSteps` 派生（dataset / prompt / model / cases / run 五步），`done` 完全由真实状态推导（selectedDatasetId、selectedPromptIds、judgeModel+generatorModel+useGenerator、selectedCaseIds、finishedResult）。
  - 第一个未完成步骤即「下一步」，蓝色高亮；已完成步骤绿色打勾；全部完成时「查看结果」变为可点链接（带 datasetId 跳 /runs）。
  - 每个步骤可点击跳转：展开对应配置手风琴（setOpenSections）并 smooth 滚动到 `#run-config`；dataset/cases 跳 `#case-list`；run 跳 `#run-actions`（页头运行按钮区）。
  - 顶部显示「已完成 x/5」与「下一步：xxx」；支持收起/展开。
  - 新增锚点：`#run-actions`（页头按钮组）、`#run-config`（左列配置卡）、`#case-list`（Case List 卡），均 `scroll-mt-4`。
  - 重新引入 Compass 图标。
- 验证：`npx tsc --noEmit` 0 错误；`pnpm run build` 通过；`GET /workbench` 200；dev-server.log 无新错误（历史 `selectedModels is not defined` 为旧 HMR 残留，代码中已无裸引用）。
## 2026-11-18 结果汇总页「准确率」改为「通过率」
- app/analytics/page.tsx: 按维度视图表头 th「准确率」→「通过率」（行459），对应注释同步（行382），与矩阵视图「Case 通过率」口径对齐
- 结果汇总页（app/analytics）已无「准确率」残留（grep 验证）
- 验证：npx tsc --noEmit 通过；pnpm run build 通过；curl /analytics → 200

## 2026-11-18 运行详情术语统一 + 表格完整内容 + 目标轮次优化
- app/runs/[id]/page.tsx：统计卡「准确率」→「通过率」（formatAccuracy 重命名 formatPassRate）、「没问题 / 实跑」→「通过 / 实跑」；筛选选项与表格绿标「没问题」→「通过」；amber 提示文案「正确率」→「通过率」
- app/runs/[id]/page.tsx：Case 结果表「原始文本 / 模型生成」列去掉 snippet(60) 截断，改为 whitespace-pre-wrap 完整展示（max-w-md + overflow-y-auto + thin-scrollbar）
- components/RunItemDetail.tsx：Case 基础信息「结果」与重测「本次结果」绿标「没问题」→「通过」
- components/RunItemDetail.tsx：目标轮次区块重做——头部展示「新的回复通过/不通过/失败」Badge + 判定来源（评审判定/文本比对）；内容区依次为 轮次/角色 → user_prompt → 原始回复（original_text）→ 新的回复（生成模型输出，useGenerator=false 时取 original_text，不通过标红底）→ 判别原因（item.judgeReason，由 mapRunItem 读取时用当前解析器重算）+ score
- 验证：npx tsc --noEmit 通过；pnpm run build 通过；dev server :8000 /runs 200 无报错（:3000 401 为本地无登录态，非页面错误）

## 2026-11-18 评审判定改为「分数制」：模型只输出 score，系统按 score >= 6 判定
- 动因：判定原本依赖关键词正则（通过/不通过、有问题/没问题），词表天然冲突（「不通过」含「通过」、「没问题」含「问题」）；更早的模板还写成「输出：通过｜不通过」，模型会把两个选项原样抄回，被「不通过」抢先命中 → 全量判不通过。改为让模型给分后，判定退化成一次数值比较。
- lib/run-utils.ts：
  - 新增导出常量 `JUDGE_PASS_SCORE = 6`；新增 `normalizeScoreValue`（0-1 比例归一 ×10，超 0-10 视为不可信）、`lastScoreMatch`（取最后一个匹配，防零宽死循环）、`extractScoreFromText`（关键词+分母 7/10、关键词+数值 得分：7.5、N 分；排除「满分 10 分」与缘由里的裸数字）。
  - `parseJudgeVerdict` 优先级改为：JSON（有 score 即按阈值判定，分数一票决定）→ 文本分数 → 「结论：X」标签行 → 整段关键词兜底。
  - `scanVerdict` 增加格式模板回显识别：「通过｜不通过」这类选项清单返回 null，不再被「不通过」误命中。
  - `PROBLEM_PRESENT_RE` 补「包含」：理由里「该回答包含 3 处错误」能判为有问题。
  - `mapRunItem` / case-matrix 接口：入库 `judge_score` 为 null 时用当前解析器从 judge_output 补出分数，历史记录也能显示 score。
- lib/prompt-templates.ts：`JUDGE_PROMPT_TEMPLATE` 改为只输出 `{"score": 0到10的整数, "reason": "简短理由"}`，去掉 pass 字段，说明「>= 6 通过」。
- supabase/migrations/20261118120000_judge_prompt_score_first.sql：按内容分段迁移存量模板（初版 JSON 版 score+pass、更早纯文本版「输出：通过｜不通过」），只更新未被用户编辑过的种子；已在本地库执行成功（prompts 与 prompt_versions 均更新为分数版）。
- supabase/full-schema.sql：种子同步为分数版模板与新 note 文案。
- 文案：app/workbench/page.tsx 两处提示、app/runs/[id]/page.tsx 「评审未给出结论」横幅改为「只输出分数 / score >= 6 判定」，并列出兼容写法 得分：7、7/10、7 分。
- scripts/test-judge-verdict.ts：补分数相关用例（边界 6、0-1 归一、7/10、85/100、满分干扰、理由裸数字、分数优先于矛盾 pass/verdict、模板占位回显、旧 Prompt 正常输出）。
- 验证：全部用例通过；扫描库内 339 条 judge_output，0 条解析不出结论、64 条解析出分数；`pnpm run build` 通过；/workbench 200。

## 2026-11-18 评审判定改为「四态判定码」：1 没问题 / 0 有问题 / -1 无法判断 / / 无法评测
- 动因：分数制（score >= 6）能绕开关键词冲突，但把「是否通过」这层语义压在阈值上，且模型只回一个数字，理由与结论分离；同时历史数据里「判断不了」和「没法评测」都被挤成同一种失败。改为让评审直接输出四态判定码，判定即标签，前后端共用一套口径。
- lib/verdict.ts（新增，唯一真源）：`VerdictCode = '1'|'0'|'-1'|'/'`、`VERDICT_CODES`、`VERDICT_META`（label/hint/tone/badge/text/dot/cell）；`isVerdictCode`、`isDecisiveCode`、`codeToMatched`（1→true、0→false、其余 null）、`coerceVerdictCode`（兼容数字 1/0/-1、布尔、'／'、中文标签）、`matchedToCode`、`verdictCodeLabel`、`verdictCodeFullLabel`。
- lib/run-utils.ts：
  - `parseJudgeVerdict` 改为返回 `{ code, score, pass, reason }`，优先级：JSON 判定码（`verdict|label|code|result|结论|判定|结果|判定码|结论码|是否通过|有问题`，`有问题` 取反）→ JSON 分数（仅历史兼容）→ JSON 布尔 → 自由文本扫描；随后整段单判定码 → 「结论：X」标签行（正则补 `判定码|结论码`）→ 历史分数 → 历史布尔 → 关键词兜底。
  - 写入路径落 `judge_verdict` 列：失败/无可评输出一律 `/`，否则 `verdict.code ?? matchedToCode(matched)`；`matched` 由判定码反推，旧消费者无感。
  - 新增 `resolveItemVerdict`：读取时用当前解析器重解 `judge_output`，历史行无需重跑即可修正结论。
  - `mapRunItem` 输出 `judgeVerdictCode`；`summarizeRunItems` / `toRunRecord` / `refreshRunCounts` 增加 `undecidedCases` / `unscorableCases`，准确率分母固定为 `matched + mismatched`（-1 与 / 不计入）。
  - 清理重复的 `JUDGE_PASS_SCORE` 声明（TS2451），仅保留历史兼容用途。
- supabase/migrations/20261118190000_judge_prompt_verdict_code.sql：新增 `judge_verdict text` 列并按 status/matched 回填；按内容分段把种子模板切成四态判定码版（输出 `{"verdict": "1|0|-1|/", "reason": "简短理由"}`）；`supabase/full-schema.sql` 同步。已在本地库执行成功。
- 接口：`/api/runs/[id]/progress`、`/api/analytics`、`/api/analytics/case-matrix` 统计口径全部切到 `coalesce(judge_verdict, 由 matched 反推)` 并排除 failed/parse_failed。
- 修复数据缺口：`/api/runs/[id]/case/[caseId]/overwrite`（重新测试 → 覆盖本次结果）原先不写 `judge_verdict`，覆盖后仍留旧判定码；现按 `verdictCode ?? matchedToCode(matched)` 写入，失败/解析失败落 `/`。
- UI 标签补齐（全部读 `VERDICT_META`，不再各自拼文案）：
  - components/RunItemDetail.tsx：导出 `VerdictIcon`（1 对勾 / 0 叉 / -1 问号 / / 禁止）、`VerdictBadge`、`itemVerdictCode`；Case 基础信息、第二步评审、目标轮次、判定码与判别原因、重测结果五处统一使用；「新的回复」底色改三态（0 红 / 1 绿 / 其余蓝）。
  - app/runs/[id]/page.tsx：筛选选项由 `VERDICT_CODES` 派生；统计卡改为 通过率（仅 1/0 参与）+ 1·没问题 + 0·有问题 + -1·无法判断 + /·无法评测（附解析失败/API 失败明细）+ 未参与 + 耗时；amber 横幅改写为四态口径说明。
  - app/analytics/page.tsx：结果分布条 5 段（1 / 0 / -1 / /·解析失败 / /·API 失败）；表头 通过率 + 4 个判定码列。
  - app/workbench/page.tsx：进度条 8 格（总数/完成/运行中/待运行/1/0/-1//）；逐 prompt 进度行加 -1 与 /；完成面板与两处提示文案改四态。
  - components/CaseDimensionMatrix.tsx：删除本地 VerdictIcon/VERDICT_META，复用共享组件；维度与 case 统计拆 `undecided` + `unscorable`；维度通过率分母改为 `passed + failed`；「是否有问题」列改三态；图例与页脚说明改为四态。
- scripts/test-judge-verdict.ts：整表重写为判定码用例（JSON 各写法、整段单码、标签行、含 `判定码：0`、历史分数与历史纯文本兼容、判定码优先于矛盾分数），共 ~90 例。
- 验证：`npx tsc --noEmit` 0 错误；测试脚本全部用例通过（库内分布 `/` 12、`0` 205、`1` 134）；`pnpm run build` 通过；/workbench、/analytics、/runs 均 200；dev-server.log / rum-events.log 无新错误。

## 2026-11-19 去掉「没有评审输出就回退第一步文本比对」的兜底
- 问题：用户问「没有评测模型的输出不应该报无法评测吗，为什么会匹配第一轮输出？」——此前 `matched = verdict.pass ?? generatorMatched`，评审没给出结论时会拿第一步生成文本与 `original_text` 的精确比对结果当成 1/0，等于用「复读一致度」冒充判定。
- 修复：判定来源收敛为「只认第二步评审结论」。
  - 写入路径（批量 `processEvaluationRun` + 单 case `runSingleCaseEvaluation`）：`judged = !isUnscorable && verdict.code !== null`，`code = judged ? verdict.code : '/'`，`matched = codeToMatched(code)`；解析不出判定码落 `status='parse_failed'` + `judge_verdict='/'`。`generator_matched` 仍照常记录，只作参考展示。
  - 读取路径 `resolveItemVerdict`：failed/parse_failed → `/`；能解析出判定码 → 用它；回退入库 `judge_verdict` / `matched` 时 `matchedBy` 统一标 `judge`（二者都是评审结论的存储形态）；都没有 → `/`（原为 `-1`）。
  - 类型：`matchedBy` 收窄为 `'judge' | null`（`text_match` 语义下线）。
  - UI：RunItemDetail 去掉「回退文本比对」徽章，「评测模型输出」空态改为「没有评审结论 → 判定为 / 无法评测」；第一步文本比对标注「仅参考，不参与判定」；runs/[id] amber 横幅改为「没有评审结论」提示（不会再出现「长期 0% 是因文本比对不命中」的说法）；workbench 两处提示同步。
- 验证：`npx tsc --noEmit` 0 错误；`scripts/test-judge-verdict.ts` ~90 例全部通过；库内无 `text_match` 存量行（205 个 0 / 134 个 1 / 12 个 failed），历史数据展示口径不变。

## 2026-11-19 侧边栏：结果汇总折叠 + 评测集标注入口
- `components/AppSidebar.tsx`：
  - 「结果汇总」改为可折叠分组：主行仍是 `/analytics` 链接（保留 `PieChart` 图标与高亮），右侧新增 chevron 按钮切换展开；默认收起，命中 `/analytics`、`/runs`、`/runs/[id]` 时自动展开；展开状态写入 localStorage（`app-sidebar-analytics-open`）。
  - 展开后两个子项：`批次结果`（`/analytics`）、`问题 Case`（`/analytics?view=problems`）。子项用普通 `<a>`，因为 `problemsOnly` 只在挂载时读取 query，需要整页加载才能切换。
  - 新增「评测集标注」入口：`<a target="_blank" rel="noreferrer">` 指向 `https://aiwh.rush.zhenguanyu.com/admin/data`，`Tags` 图标 + `ExternalLink` 角标，不参与站内高亮。
- `app/analytics/page.tsx`：批次卡片（`BatchCard`）头部新增折叠按钮（chevron + 日期可点），默认展开；新增 `problemsOnly` prop/state，由 `?view=problems` 驱动，`hasFilter` 计入该条件，清除筛选时 `history.replaceState` 去掉 query。
- `components/CaseDimensionMatrix.tsx`：新增 `onlyProblemsDefault` prop，用于「问题 Case」入口默认打开「只看有问题的 case」。
- 验证：`npx tsc --noEmit` 0 错误；`pnpm run build` 编译通过；/workbench、/analytics、/analytics?view=problems 均 200；dev-server.log 无新错误。

## 2026-11-19 结果汇总展示运行人 + 并发/重试范围改为 1–5
- 运行人（新增 `jotl97ayswo1_evaluation_runs.created_by`，存登录名，与 `members.user_id` 同口径）：
  - 迁移 `supabase/migrations/20261119120000_run_creator.sql`（`add column if not exists created_by text` + comment），`supabase/full-schema.sql` 同步建表列与幂等升级段。
  - 写入：`RunInput.createdBy`；`createEvaluationRun` insert 增列；`/api/runs/matrix` 与 `/api/runs` 在 `guardAdmin` 后取 `getCurrentMember(request)`，把 `member.userId` 落库。
  - 读取：`toRunRecord` → `createdBy`；类型 `EvaluationRunRecord.createdBy` / `RunSummary.createdBy`。
  - 展示：
    - `/api/analytics` 每条 run 返回 `createdBy` + `creatorName`（left join members 取 `display_name`）。
    - 结果汇总「按维度」表新增「运行人」列（UserRound 图标，优先姓名、hover 显示登录名，历史 run 显示 `-`），展开行 colSpan 9→10。
    - `/api/runs/[id]` 返回 `creatorName`；运行详情「运行模型与配置」新增「运行人」（姓名 + 次行登录名）。
- 并发 / 重试可选范围统一为 1–5：
  - 工作台 ⑤ 运行参数：并发 `1,2,3,4,5`（原 1/3/5/10），重试 `1,2,3,4,5`（原 0/1/2）；恢复本地偏好时把越界值收敛到 1–5。
  - 后端收敛：`/api/runs/matrix`、`/api/runs` 并发 `Math.max(1, Math.min(5, …))`；重试 `Math.max(1, Math.min(5, …))`；`run-utils.runSingleCaseEvaluation` 与 `/api/runs/single-case-eval` 同样改为 1–5。
- 验证：迁移已执行（`created_by` 列存在）；`npx tsc --noEmit` 0 错误；`pnpm run build` 通过；`/workbench` 200、`/api/analytics` 401（未登录网关，符合预期）；库内 members 可 join 出姓名。

## 2026-11-19 修复「停止运行」点了没反应
- 现象：点「停止运行」后进度条继续跑，run 最终仍是 completed。
- 根因（两处叠加）：
  1. 取消标记只存在**进程内存**的模块级 `new Set()` 里。Next.js 会把每个 route handler 独立打包，`/api/runs/[id]/cancel` 写入的 Set 与 `/api/runs/matrix` 里 worker 读取的 Set **不是同一个实例**，标记永远读不到。
  2. 客户端 `stopRun()` 在 `runIds` 尚未返回时直接 `return`，用户在矩阵 POST 返回前点停止等于没点。
- 修复：
  - `lib/run-cancel.ts`：注册表挂到 `globalThis`（`Symbol.for('jotl97ayswo1.runCancel.registry')`），同一进程内跨 bundle 实例共享。
  - 新增迁移 `supabase/migrations/20261119150000_run_cancel.sql`：`evaluation_runs.cancel_requested boolean not null default false`；`supabase/full-schema.sql` 同步列与幂等升级段。数据库成为**跨进程/重启**的权威信号，内存 Set 降级为快速通道。
  - 新路由 `POST /api/runs/[id]/cancel`：`guardMember` → 查 run（不存在 404）→ 已 completed/failed/cancelled 直接返回 `alreadyFinished` → 否则 `set cancel_requested = true, status = 'cancelled', finished_at = now() where status in ('running','pending')` → `requestRunCancel(id)` → 若无 `running/retrying` 在途项则把剩余 `pending` 标 `skipped`。
  - `lib/run-utils.ts`：新增 `isRunCancelled(runId)`（内存 → DB），三个检查点：每个 case 开始前、第一步生成后（不再发起第二步评测）、最终结算；命中即把 pending 标 `skipped`，收尾 `refreshRunCounts(runId, 'cancelled')`；catch 分支查 `cancel_requested`，为真则保持 cancelled 而非 failed。
  - `app/workbench/page.tsx`：`runIdsRef` / `stopRequestedRef` 兜底（POST 返回前点停止 → 记录意图，runIds 到位后补发 cancel）；`stopping` 状态 + 按钮置灰「停止中…」；轮询收尾要求 `cancelled` 的 run `running===0 && pending===0` 才算 settled，避免在途调用未结算就弹「已停止」；`STOP_STALL_MS=90_000` 停滞兜底；完成面板琥珀色「本次评测已停止」并区分文案。
  - 下游查询：`/api/analytics`、`/api/analytics/case-matrix` 的 run 过滤纳入 `cancelled`，停止后已完成部分仍可见。
- 验证：迁移已执行（`cancel_requested` 列存在，boolean default false）；`npx tsc --noEmit` 0 错误；`pnpm run build` 通过（`/api/runs/[id]/cancel` 已出现在路由表）；`/workbench` 200、`/analytics` 200、`POST /api/runs/x/cancel` 未登录 401。浏览器内的点击验证仍受环境限制（Chrome DevTools MCP 无法以 root 启动），需人工点一次确认交互手感。

## 2026-11-19 停止运行后的收尾口径：skipped 不再冒充「/ 无法评测」
- 问题：停止时剩余 case 会被标 `status='skipped'`，但统计口径只认 `failed`/`parse_failed`，`skipped` 落进了「没有评审结论 → `/` 无法评测」分支，导致：
  - 运行详情把被跳过的 case 全算进「/ · 无法评测」与「解析失败」，并误弹「没有评审结论，请改 Prompt」提示；
  - 结果汇总的 Case 维度矩阵出现一堆假 `-1 / /` 单元格，问题 Case 被挤满；
  - 工作台轮询的 `completed` 不含 skipped，停止后进度条可能到不了 100%。
- 修复：
  - `lib/run-utils.ts` `summarizeRunItems`：新增 `skippedItems` 计数，`status='skipped'` 先行 `continue` —— 不计判定、不计无法评测、不计错误；`actualCases` 不含 skipped。
  - `app/api/runs/[id]/route.ts`：`...recalculated` 直接把新字段透传到详情页。
  - `/api/runs/[id]/progress`：新增 `skipped_items` → `progress.skipped`。
  - `app/workbench/page.tsx`：聚合时把 `skipped` 计入 `completed`，停止后进度条能正常到 100%。
  - `app/runs/[id]/page.tsx`：「未参与」= 数据不完整 `skippedCases` + 停止未执行 `skippedItems`（明细文案区分两者）；`noJudgeVerdictCount` 排除 skipped；结果列对 skipped 显示灰底「停止未执行」；按判定码筛选时跳过 skipped 行（它们没有判定码）。
  - `components/RunItemDetail.tsx`：新增导出 `SkippedBadge`；结果、第二步评审、目标轮次判定三处 skipped 显示灰标而非 `/ 无法评测`；第二步输出空态文案改为「停止运行：该 case 未执行，不属于无法评测」；重测结果区去掉「无评审结论 · / 无法评测」徽章。
  - `app/api/analytics/case-matrix/route.ts`：`status='skipped'` 的行整行跳过（既不生成单元格，也不新建 case 行），停止后的批次不再出现假异常 case。
- 验证：`npx tsc --noEmit` 0 错误；`pnpm run build` 通过；`scripts/test-judge-verdict.ts` 全部用例通过；临时脚本单测 `summarizeRunItems`（1 个 `1` / 1 个 `0` / 2 个 skipped / 1 个 parse_failed）→ `matched=1, mismatched=1, parseFailed=1, skippedItems=2, unscorable=1, accuracy=0.5`，符合预期；`/workbench`、`/analytics`、`/runs` 均 200，dev-server.log 无新错误。

## 2026-11-19 彻底解决「还是会出现很多模型调用错误」：全局限流 + 输出预算升级
- 重新取数（最近 6h）：failed+parse_failed 共 217 条 —— **167 条 429（77%）**、34 条空评审输出（parse_failed）、16 条空生成输入。上一轮的「退避重试 + 空输入预筛」只缓解了后两类，**429 完全没解决**。
- 根因（实测网关）：模型网关对**每个用户**有硬性 **60 RPM** 限制，429 报文原文 `用户 RPM 超限：60/1m0s（当前 60）`。一次多模型对比 = prompts × models 个 run，每个 run 并发 3 个 worker、每个 case 至少 2 次调用（生成 + 评审），全部打同一个 Key，几秒内就打满 60/min。**per-worker 退避救不了全局配额**——退避几秒后窗口仍满，重试继续撞墙（167 条 429 全集中在 2 个自然秒内）。
- 修复一：**进程级全局限流器**（新文件 `lib/model-rate-limiter.ts`）
  - 令牌桶：`rate=50/min`、`burst=4` → 任意滚动 60s 内最多 54 个请求，压在 60 以下。
  - 为什么不用固定/滑动窗口计数：实测滑动窗口 55/min 在第 56 个请求仍被拒——窗口边界会瞬间放行一整批，与网关滚动统计错位。令牌桶把速率摊平，从源头消除突发。
  - 挂在 `globalThis`（`Symbol.for('jotl97ayswo1.modelRpmLimiter')`）：Next.js 各 route handler 独立打包，模块级变量不共享（与「停止运行」同一个坑）。
  - 接入点：`lib/model-gateway.ts` 的 `callChatCompletions` 与 `chatViaCompletions` 发请求前统一 `acquireModelRequestSlot()`，覆盖评测、单 case 试跑、追问对话全部调用。
  - 支持中止：`acquire(shouldAbort)` 排队期间可被「停止运行」取消，不消耗令牌；队列 pump 单次睡眠 ≤250ms 保证中止及时生效。
  - 环境变量可覆盖：`MODEL_RPM_LIMIT`（默认 50）、`MODEL_RPM_BURST`（默认 4）。
- 修复二：**输出预算自动升级**（`lib/model-gateway.ts`）
  - 根因：思考型模型（GLM/DeepSeek）会把整个 `max_tokens` 花在 `reasoning_content` 上，返回 `finish_reason=length` 且 `content` 为空 → parse_failed。实测 `max_tokens=300` 时 content_len=0、reasoning_len=1271。
  - 修复：抽出 `requestCompletion`，检测「空内容 + finish_reason=length」时**翻倍 `max_tokens` 重试**（4096→8192→16384 上限），拿到内容即止；到上限仍空则 `console.warn` 留痕（不再静默 parse_failed）。
- 修复三：**停止运行与限流的配合**
  - 新增 `RunCancelledDuringQueueError`（不重试、不计 API 失败）；worker 命中时把该 case 标 `skipped`（而非 failed）。
  - `processEvaluationRun` 启动 `watchRunCancellation`：每 1.5s 把 DB `cancel_requested` 灌进内存快速通道，让**排队中**（可能数十秒）的请求也能及时退出。
- UI：工作台 ⑤ 运行参数增加说明——网关有每分钟配额，所有 run 统一排队限速，大规模运行按配额匀速推进（并发调大不会更快），但不会再成批 429。
- 测试：
  - 新增 `scripts/test-rate-limiter.ts`（12 例：滚动窗口限额、burst 立即放行、按速率摊平、available/waitMs、排队中止、中止不耗令牌）全通过。
  - 新增 `scripts/test-output-escalation.ts`（8 例：截断后翻倍重试、逐级到 16384 停止、正常响应不升级、stop+空内容不升级）全通过。
  - `scripts/test-retry-and-skip.ts` 增补「限流队列中被停止不重试」；`test-judge-verdict.ts` 仍全通过。
  - 真实网关压测：70 次并发调用 → 修复前 **16 × 429**，修复后 **0 × 429**（87s 内匀速完成）。
- 验证：`npx tsc --noEmit` 0 错误；`pnpm run build` 通过；端到端小 run（2 prompt × 2 model，并发 3）跑通，无 429。

## 2026-11-25 模型配置重构（API 接入点）
- 完成调研：读取 model-gateway / model-settings-store / model-settings API / models 页面 / 测试路由 / 迁移与测试脚本；只读快照 dev 库 model_settings 现状（Key 已脱敏）。
- 已写入 Phase 28 计划（expand-only 迁移 + 接入点解析 + 写入兼容投影 + 前端重构）。

## 2026-11-26 修复：嵌套 JSON + verdict 关键词被判成「无法评测」
- 现象：评审输出是合法嵌套 JSON（`"verdict": "不通过"` + `issue_results` 数组），页面显示「/ · 无法评测」，整批 100 个 case 全部落到 `-1 / /`。
- 根因（用线上原文复现实证）：`parseJudgeVerdict` 用扁平正则 `\{[^{}]*…通过…[^{}]*\}` 找 JSON，**命中了内层** `issue_results` 的 `{"status":"不通过"}`（因为「不通过」含关键词「通过」）。内层对象解析成功但没有任何判定字段 → `return { code: null }` **提前返回**，后面的关键词 / 标签行 / 分数 / 全文扫描根本没机会执行。
- 修复（`lib/run-utils.ts`，原匹配路径全部保留）：
  1. 新增 `extractJsonObjectText`：整段 JSON → 代码块 → 从每个 `{` 做括号配平（忽略字符串内花括号），取**最外层**合法对象；优先级高于旧扁平正则，旧正则保留作兜底。
  2. JSON 分支解析不到结论时**不再提前返回**，继续走原有「整段判定码 → 标签行 → 分数 → 布尔标签行 → 全文扫描」。
  3. 新增 verdict 关键词自动匹配：`verdict / label / 结论 / 判定 / 结果` 等字段的值是判定词文本（不通过 / 没问题 / 无法判断 / pass / fail …）时，复用 `verdictFromLabeledLine` 识别，保持与标签行同一套语义（含「有问题」语义反转、模板占位「通过 / 不通过」不认）。
  4. 附带修复：`reason` 之前从内层对象取导致为空，现在从外层取。
- 防误判保障（有回归用例）：`reason` / `evidence` 里出现「不通过 / 通过 / 无法判断」不抢 `verdict`；外层与内层结论相反时以外层为准；模板占位仍判 null。
- 验证：`test-judge-verdict.ts` 88 → 118 例全绿；**反向验证**：禁用修复后 8 个新用例变红（全部 `code=null`，与线上现象一致），只禁「嵌套抽取」挂 1 例（外层通过内层不通过读错），只禁「不提前返回」挂 2 例（JSON 无判定字段）。`test-verdict-readpath.ts` 全绿；tsc 0 错误；eslint 干净；`pnpm run build` 通过；dev server 200，日志无新错误。
- 历史数据：`resolveItemVerdict` 读时会用新解析器重新判定 `judge_output`，部署后刷新页面即修正，无需重跑。
- 过程事故（已恢复）：一次 Edit 把 `parseJudgeVerdict` 函数头连同 62 行写坏；用 Python 按唯一锚点删除垃圾块 + 补回函数头，tsc 与 88 个原用例确认回到改前状态后再重做。
- 线上验证：首次部署后页面仍显示「无法评测」，本地用截图原文复现 → 解析正确，问题定位到「线上运行的代码未更新」而非解析器；用户重新部署后确认恢复。**注意：部署记录 `succeeded` 且耗时（约 38 秒）正常并不能证明服务端已跑新代码**（修复前后两次部署时长几乎一样），以页面实际表现为准。

## 2026-11-26 Phase 28 收尾：API 接入点端到端验证
- 端到端（逻辑层，临时脚本已删除）：原样重放 `/models` 页面的请求 payload，直接 import 真实的 `GET/PUT /api/model-settings`、`GET /api/models`、`POST /api/model-settings/test` 处理函数，走完整 `guardAdmin → 参数校验 → 事务写入层 → 回读`；只对公司用户信息接口做 fetch 替身（返回 dev 库已有 admin），其余外呼真实。覆盖：鉴权（未登录 / 非成员被拒且不写库）、页面加载、接入点增 / 改名 / 改档位 / 改地址归一化 / 换 Key / 只改名不清 Key / 清 Key / 设默认与旧列投影 / 删接入点、手动模型增 / 改名 / 清名 / 追加 / 跨接入点移动 / 移除、分类设 / 改 / 取消、隐藏 / 启用 / 全部启用、9 类非法参数均 400 且不写库、测试连接（不可达 / 真实网关 / 缺 Key）。**全部通过**，结束时整行（含旧列与 `api_endpoints`）与开始时逐字节一致，并由独立只读快照二次确认。
- 唯一调整的是脚本期望：`requireAdmin` 对「已登录但非成员」返回 **401**（`getCurrentMember` 为 null → `UnauthorizedError`），`requireMember` 才区分 401 / 403。应用行为合理（不向非成员泄露管理接口存在性），未改代码。
- 全量回归：`test-judge-verdict`(118) / `test-verdict-readpath` / `test-model-endpoints` / `test-rate-limiter` / `test-url-normalize` / `test-connection-probe` / `test-generator-visibility`(23) 全绿；DB 集成 `test-model-merge` / `test-model-settings` / `test-include-hidden` 串行全绿且每套后库状态与快照一致；`tsc` 0 错误；eslint 0 错误（仅 `app/analytics` 既有的 2 条 `allBatches` exhaustive-deps warning）；`pnpm run build` exit 0；build 后 dev server 仍 200、未登录 PUT → 401。
- 临时脚本 `scripts/zz-e2e-models-page.ts`、`scripts/zz-state.ts` 已删除。
- dev 库当前真实状态（用户 11/25 18:35 在页面上手动操作的结果，未替用户改动）：默认接入点 = `ep-legacy-1`（nlp），`default`（model 网关）为非默认；两个接入点的手动清单均为空——**`ai-call` 已不在任何清单里**（nlp 网关不支持 `/models`、不会自动发现它，dev 环境生成步目前没有可用模型；线上 main 库不受影响）。

## Phase 29：「运行失败」独立成第 5 个判定码 `!`（11/26）
- 需求：把「评测模型按标准无法评测」与「API 调用失败 / 运行失败」拆成两类。用户确认：符号 `! · 运行失败`；解析失败归 `!`；评判对象为空归 `/`（无法评测）。
- 代码走读完成（lib/verdict.ts、lib/run-utils.ts 写路径 + 读路径、5 个 API 路由、5 个页面/组件、prompt-eval-types、overwrite 路由、现有读路径测试）。
- dev 库分布（只读诊断，1266 条非 skipped 明细）：195 条 status=failed（167 评审 429、16 生成输入为空、12 其余 400/超时）→ 改造后归 `!`；34 条 parse_failed 且评审输出为空（评审模型返回空内容）→ 改造后归 `!`；真正解析失败 0 条；评审判定不可评测 0 条。即现状下 `/` 桶 229 条将全部迁到 `!`。
- 实现：
  - `lib/verdict.ts`：`VerdictCode` 加 `'!'`；`VERDICT_META['!']`（violet，运行失败）；`JUDGE_VERDICT_CODES` 四态常量（评审 / 人工核验用）；`isRunFailedCode`；`UnscorableReason` 收窄为 `judge | no_eval_target`；新增 `RunFailedReason = generator_api_failed | judge_api_failed | judge_empty_output | parse_failed` + `RUN_FAILED_REASON_META`。`coerceVerdictCode` 不变（永不返回 `!`）。
  - `lib/run-utils.ts`：写路径生成 / 评测调用失败写 `judge_verdict='!'`，收尾按「评判对象为空 → /，评审无输出或解析不出 → !」落码；读路径 `resolveItemAiVerdict` / `resolveItemVerdict` / `mapRunItem(row, ctx)` / `summarizeRunItems(rows, ctx)` 返回 `unscorableReason` / `runFailedReason` 与五态计数（`judgeUnscorableCases / noEvalTargetCases / runFailedCases / generatorApiFailedCases / judgeApiFailedCases / judgeEmptyOutputCases / parseFailedCases`，`apiFailedCases` = 生成 + 评测调用失败）；单 case 评测同步。
  - API：`/api/runs`、`/api/analytics`、`/api/analytics/case-matrix` 明细查询补 `generator_output / raw_model_output / use_generator / original_text`；`/api/runs/[id]`、`/api/runs/[id]/case/[caseId]`（GET + PATCH 响应）传 `itemCtx`；`progress` 新增 `runFailed / unscorable`；`overwrite` 同步；**PATCH 人工核验新增校验：只接受 1 / 0 / -1 / /**（此前任意字符串都会入库）。
  - UI：`RunItemDetail`（`!` 图标 `ServerCrash`、`RunFailedReasonBadge`、评审输出占位文案、重测映射）；运行详情页（`! · 运行失败` 卡片 + 两条提示：调用失败 violet / 无输出·解析失败 amber）；结果汇总（构成条 `/` 两段 + `!` 四段，新增 `! · 运行失败` 列，评测次数 colSpan 10→11）；Case 矩阵（维度表加 `!` 列、单元格 tooltip 按 `RUN_FAILED_REASON_META`、总体结论标签三选一、图例文案）；工作台（进度卡 8→9 格，`/` 与 `!` 分开，各 Prompt 行 / 完成摘要 / 三处说明文案改为「! 运行失败 · 解析失败」，本地会话恢复时兼容旧结构）。
- 验证：`scripts/test-verdict-readpath.ts` 71 项 ✅；`scripts/test-judge-verdict.ts` 118 项 ✅；tsc 0 错误；eslint 0 错误（7 条既有 react-hooks 警告）；`pnpm run build` ✅；dev 库走读路径复核 71 个 run：1=530 / 0=507 / -1=0 / /=0 / !=229（gen_api 28 + judge_api 167 + empty 34 + parse 0），不变式 0 违反，70 个无人工核验 run 的通过率与库里一致，1/0 计数无漂移；CHECK 约束已含 `'!'`；dev-server.log 无新错误。
- 收尾：`scripts/diag-unscorable.ts` 改为直接走 `summarizeRunItems` 输出五态构成（按 run）；删除被取代的 `scripts/diag-unscorable-split.ts`。
- 待用户：线上需重新部署（迁移随部署自动执行，但新代码要部署后才生效）。

