# Prompt 调试平台集成计划

## Goal
为当前项目集成登录认证（web-builder:unified-login-add）与权限控制（web-builder:permission-add）能力，并逐步完成 Prompt 评测/回归测试平台的核心能力。当前重点是新增运行结果查看能力，展示运行模型、Prompt 版本、Dataset、准确率与 case 级明细。

## Phases

### Phase 1: 初始化规划文件 - complete
- 读取 planning-with-files Skill 指南
- 创建 `.planning/` 目录
- 创建 task_plan.md、findings.md、progress.md

### Phase 2: 创建 Next.js 全栈项目骨架 - complete
- 使用 `nextjs-fullstack` 模板创建项目
- 安装依赖并启动开发服务器
- 因环境 GLIBC 不支持 Next.js native SWC/Turbopack，将 dev/build 脚本改为 webpack 模式

### Phase 3: 登录认证与权限控制 - complete
- 调用 `web-builder:unified-login-add` workflow
- 调用权限启用 API 启用 `web-builder:permission-add`
- 权限模块已注入并通过 build 验证

### Phase 4: Rush Bridge 注入 - complete
- 按 inject-rush-bridge skill 注入 Next.js bridge
- 验证 `/api/rush-bridge` 返回 200

### Phase 5: 产品需求确认 - complete
- 已确认平台定位为 Prompt 评测 / 回归测试平台
- Prompt 与 Dataset 独立
- Dataset 由 JSON case + CSV 答案组成
- CSV 中 `description` 为正确答案，`case_category` 为 goodcase/badcase 标签
- 模型输出 goodcase/badcase 后与 CSV 标签对比
- 支持 Claude / Codex、模型自定义、并发重试、版本与 Provider 对比

### Phase 6: Model 平台接入 - complete
- 按 `model-integration` skill 接入 Model 平台 OpenAI 兼容调用
- 新增 `lib/model-gateway.ts` 与评测 API
- 服务端环境变量保存 Model Key，前端不暴露 key

### Phase 7: 持久化与基础 CRUD - complete
- 创建 PromptEval 数据库 migration 与 full-schema
- 实现 Prompt / Dataset / Case / Run API
- 将 `/workbench`、`/prompts`、`/datasets` 接入真实 API

### Phase 8: 运行结果展示与模型信息 - complete
- 新增运行历史入口与 `/runs` 页面
- 新增运行详情展示，包含 provider、model、Prompt、Prompt Version、Dataset、运行范围、并发、重试、准确率与耗时
- 展示 case 级明细：case_id、正确答案、expected label、predicted label、raw output、matched、latency、error
- 在 `/workbench` 增加最近运行与查看结果入口
- 完成 build、日志和服务验证

### Phase 9: 多模型多 Prompt 版本对比 - complete
- 调研现有 `/api/compare` 与结果数据结构
- 支持选择多个 Prompt Version、多个 Provider/Model、一个 Dataset 进行矩阵对比
- 展示准确率矩阵、运行覆盖情况、错变对/对变错/一直正确/一直错误 case 分组
- 优先复用已保存 Run，不重复发起模型调用
- 在导航和运行结果页增加对比入口

### Phase 10: Case 存储结构改造（YAML 对话标注格式）- complete
- 全新替换旧 case 结构（goodcase/badcase 二分类），改为对话标注数据集格式
- 数据来源：YAML 格式（sample_id / messages / target_turn / label / meta）
- 修改 cases 表：移除 csv_* 字段，新增 messages/target_turn/problem_types/severity 等
- 新建 problem_type_dict 问题类型字典表
- 更新 TypeScript 类型定义
- 更新 Case CRUD API
- 新增 YAML 导入 API（文件上传 + 文本粘贴）
- 更新前端 Datasets 页面
- 更新 full-schema.sql
- Build 验证

### Phase 11: 模型配置页（/models）- complete
- 「单次调试」改为「模型配置」页（/debug 307 重定向到 /models）
- DB 表 jotl97ayswo1_model_settings 保存 API 地址 / API Key / 自定义模型 / 隐藏模型，env 兜底
- API Key 脱敏下发（maskKey），仅 admin 可改
- 自定义模型置顶合并、隐藏模型过滤、连接测试接口

### Phase 12: 非 OpenAI 网关兼容（模型接口 404 修复）- complete
- 修复 normalizeBaseUrl：完整端点（…/v1/chat/completions）剥后缀得 API 根，不再盲拼 /v1；/vN 版本段原样使用
- /models 404/405/501 优雅降级：改测 /chat/completions 探测连通性，引导添加自定义模型
- test 连接接口统一走 lib/model-gateway.testModelConnection
- URL 拼接 10 用例 + mock 网关端到端自测通过（scripts/test-url-normalize.ts、scripts/test-connection-probe.ts）

### Phase 13: 生成模型可见字段开关（防泄漏）- complete
- 背景：case 中「当前错的输出 original_text」「期望输出 expected_behavior」等标注字段不应被第一步生成模型看到，用户要求每个模块加开关（什么可见什么不可见）
- 排查结论：buildGeneratorMessages 本来就只收 messages + user_prompt，敏感字段未泄漏；本阶段把隐式构造升级为显式可配置、可见可控
- 设计：`GeneratorFieldVisibility` 8 模块开关——messages / userPrompt 默认开；originalText / expectedBehavior / problemTypes / severity / labelComment / note 默认关（敏感）；打开才以「case 参考信息」块附进生成输入末尾用户消息
- 迁移 `20261116210000_generator_field_visibility.sql`：`evaluation_runs.generator_field_visibility jsonb`（记录每次 Run 的可见性配置）
- run-utils：`buildGeneratorMessages(content, visibility)` 严格按开关构造；`validateGeneratorFieldVisibility`（messages / userPrompt 至少开一个）；`normalizeGeneratorFieldVisibility` 老 run null 按默认解释
- API：runs POST / runs/matrix / single-case-eval 接受 `generatorFieldVisibility` 并落库；single-case-eval 补查 expected_behavior / problem_types / severity / label_comment / note
- UI：workbench「生成模型配置（第一步）」内嵌「生成可见的 Case 内容」面板（8 个 switch + 敏感徽章 + 仅核心字段重置）；run 详情展示可见/隐藏清单徽章；RetestPanel 重测沿用本次 Run 的可见性配置
- 验证：`scripts/test-generator-visibility.ts` 23/23；db:init / tsc / build 通过；页面全 200、dev-server.log 0 报错

### Phase 14: 工作台 Prompt 维度列表与版本切换 - complete
- 背景：后续要按「Prompt 分组 = 评测维度」做全维度评测；用户要求竖排展示所有维度、默认用最新版本、行内可点选历史版本
- UI：workbench「评测模型的 Prompt」由「分组下拉 + 单组复选」改为竖排维度列表——所有分组（维度）依次展示，空分组灰显「暂无 Prompt」；每行 = 复选框（多选保留）+ Prompt 名（点击设为当前）+ 版本 chips（「最新」默认 + 历史版本，点击即切换）；「全选维度/清空选择」全组切换；汇总卡片 chips 显示所选版本
- 版本语义：「最新」= draft_system_prompt（Prompt 管理的编辑立即生效，不依赖版本行）；钉住版本 = 该版本 system_prompt；版本丢失自动回退「最新」
- 持久化：WorkbenchPrefs v3 增量字段 `promptVersionChoices`（promptId → 'latest' | versionId）
- 版本沉淀：PUT /api/prompts/[id] 保存草稿时调用 `createOrReusePromptVersion`（内容哈希去重，`note='保存快照'`，versionType=manual）——内容不变不产生新版本
- matrix API：`PromptInput` 增加 `promptVersionId?`；钉住版本校验归属后用该版本内容并记 `prompt_version_id`；缺省（最新）用 draft 并沉淀 `run_snapshot`（空内容不沉淀）保证每个 run 可追溯
- 验证：tsc 通过、build 通过、/workbench 200；DB 冒烟 4/4（哈希去重复用同版本、新内容新版本、v-/run-snapshot- 自动命名、版本归属校验）后清理

### Phase 15: 自定义模型 per-model API 配置（URL / API Key）+ 移除批量导入 - complete
- 背景：全局「API 配置」保存后会盖住之前已有的 API 配置；下方自定义模型无法单独修改 url / apikey 之类的配置；批量导入功能不需要
- CustomModel 扩展 `baseUrl? / apiKey?`：每个自定义模型可携带独立 API 地址与 Key，调用时模型自带配置优先、缺省回退全局配置
- 写入层同 id 更新改「字段级合并」（`old || new`），只改展示名不再覆盖 URL/Key；空串 = 清除该字段
- API：normalizeCustomModels 保留 baseUrl/apiKey；GET/PUT 响应对 per-model Key 脱敏
- 前端：自定义模型行内可编辑 URL / API Key（保存走增量合并）；删除批量导入（bulkOpen / bulkText / bulkImportCustomModels + UI 块）
- 回归：扩展 test-model-merge 断言（同 id 更新保留 URL/Key、空串清除）并跑通

### Phase 16: 评测工作台多版本 Prompt 展示优化（去缓存 + 布局）- complete
- 背景：用户要求「多版本 prompt 那块不需要缓存 prompt，只同步展示 prompt 列表有的内容；多个维度的 prompt 左边名字、右边版本（命名很短，如 1.0 / 2.3）；顶部摘要卡展示 prompt 大类名字和版本」
- 去缓存 prompt：版本区不再展示 `run_snapshot` 运行快照（运行时缓存 prompt）；`/api/runs/matrix` 不再沉淀 run_snapshot（最新 = 直接用 draft_system_prompt）；前端 `promptVersions` 改为 PromptVersionLite（仅 id/名称），prompt 正文不再进前端状态
- 布局：维度 Prompt 行改为单行「左边名字、右边版本」——checkbox + Prompt 名居左，版本 chips（最新 + 历史版本）居右紧凑排列，短名（1.0/2.3）原样展示
- 顶部摘要卡：「评测模型的 Prompt」chips 改为展示 `大类名（groupName）· 版本`，prompt 名收进 title 提示
- 验证：tsc / build 通过、/workbench /models /prompts 全 200、dev-server.log 无报错、prompt_versions 表确认仅手动版本行

### Phase 17: 工作台 Prompt 展示纠正（左边大类、右边子类，删除版本 chips）- complete
- 背景：用户纠正 Phase 16 布局——「期望是左边大类，右边子类」，且「最新」和「v2611」版本 chips 令人困惑，直接删掉
- 术语澄清：大类 = Prompt 分组（如「05｜死循环」）；子类 = Prompt 名（如「1.0」）；「v2611」= 自动版本名 `v-2026...` 被 `formatVersionChipLabel` 截断的产物
- 维度 Prompt 行重排：两列布局，左列 = 大类名（groupName + 数量），右列 = 子类行（checkbox + Prompt 名 + 当前徽章）；删除「最新」/历史版本按钮
- 顶部摘要卡 chips：`大类名 · 子类名`（groupName · prompt.name），删除版本后缀「最新」
- 移除死代码：`formatVersionChipLabel`、`promptVersions`/`promptVersionChoices` 状态、版本拉取、`setPromptVersionChoice`、prefs 字段；运行提交始终 `{ promptId }`（最新草稿）
- 验证：tsc / build 通过、/workbench 200、编辑完成后的 dev-server.log 无新报错（热重载中途的 promptVersionChoices 引用错误为中间态残留）

### Phase 18: 子类 Prompt 小 tag 交互 + 评测模型输入输出与原因展示 - complete
- 背景：用户要求「1.0/2.0 放在同一排、每个 tag 小一点；不要对勾，点对应版本 tag 就选中并高亮；评测模型只能看到第一个模型的输入和输出 + 原本的 case 信息（要把评测模型的输入输出也展示出来）；评测结果里 prompt 输出的原因之类的信息也要展示」
- 子类 tag：右列子类行由「每行一个 checkbox」改为一行小 tag（`flex flex-wrap gap-1`，10px 紧凑 chip）；删除 `<input type="checkbox">` 与「当前」徽章
- tag 交互：点击 tag 切换 `selectedPromptIds`（选中 = 蓝底高亮，再点取消），新选中同时设为当前 `selectedPromptId`；「全选维度/清空选择」保留；提示文案改「点击 tag 选中（高亮 = 已选）」
- 评测模型输入输出（run 详情 CaseConversation + RetestResult）：第二步区块补「评测模型输入」（`buildJudgeInput` 重建的用户消息，`/api/runs/[id]` 按 case 数据重建、single-case-eval 直接返回 `judgeInput`）与「评测模型输出」显式分块展示，与第一步生成模型的输入输出对称可见
- 原因展示：`parseJudgeVerdict` 扩展返回 `reason`——JSON 键（reason/reasoning/rationale/explanation/comment/feedback/原因/理由/说明/评价/点评/分析 等）优先，正文「原因：…」行回退；第二步区块顶部结构化「评测结论：通过/不通过 · score · 原因」，RetestResult 同步展示原因
- 验证：`parseJudgeVerdict` 冒烟 5/5（JSON reason、中文多键合并、关键词行回退、纯结论无原因、comment 键）；tsc / build 通过；/workbench /runs/[id] /analytics 全 200；dev-server.log 无报错

### Phase 19: 评测模型输入配置 + 输入限制 - complete
- 背景：用户问「怎么配置评测模型的输入，比如还想加评测模型的输入限制之类的」——第二步 judge 的输入目前由 `buildJudgeInput` 写死（历史对话+用户输入+模型输出），无配置入口
- JudgeFieldVisibility：逐模块可见开关（历史对话/用户输入默认可见；当前错的输出/期望输出/问题类型/严重程度/标注备注/轮次备注默认隐藏；模型输出 = 评判对象恒可见、不进开关）；与 GeneratorFieldVisibility 同构（meta/normalize/describe）
- 输入限制 `judgeInputMaxChars`：judge 用户消息总长度上限（0/空 = 不限制）；超限时先截「输入参考区」、保「模型输出区」完整，加截断标记
- 落库：migration `20261116220000_judge_field_visibility.sql` 加 `judge_field_visibility jsonb` + `judge_input_max_chars integer`；run 落库、单 case 重测自动沿用（与 generator 可见性同语义）
- API：runs / runs/matrix / runs/single-case-eval 接受 judgeFieldVisibility + judgeInputMaxChars 并校验；/api/runs/[id] 返回配置并按 run 配置重建 judgeInput
- 工作台 UI：「评测模型配置（第二步）」下加「评测模型输入配置」面板（8 开关 + 长度上限 + 一键重置）；prefs 持久化
- Run 详情：头部展示评测输入可见/隐藏清单 + 长度上限徽章；重测沿用 run 的评测输入配置
- 验证：`scripts/test-judge-input.ts` 54/54；`test-generator-visibility` 23/23、`test-judge-verdict` 全过；db:init 落列确认；tsc / build 通过；页面全 200、dev-server.log 无新报错

### Phase 20: 生成模型输入输出进评测输入配置 + 是否经过生成模型开关 - complete
- 背景：用户要求「评测模型应该也能看到生成模型的输入输出，这些要加到输入配置里面；case 信息（全部上下文 + 错误轮次的模型输出 + 错误 tag）已满足评测模型测试标准；要根据 case 信息单独测试评测模型和评测 prompt 的效果，这种情况不需要经过生成模型，需要一个开关控制是否经过生成模型」
- JudgeFieldVisibility 扩展 2 模块：`generatorInput`（生成模型输入 = 第一步收到的完整输入，默认隐藏）、`generatorOutput`（生成模型输出，默认可见）；META/normalize/describe 同步
- 「是否经过生成模型」`useGenerator`（run 级开关，默认 true）：
  - true：两步流程不变（生成 → 评审生成输出）
  - false：跳过第一步生成，直接用 case `target_turn.original_text`（错误轮次的模型输出）作为唯一评判对象，单独测试评测模型 + 评测 Prompt；`matched` 只取评审结论（无文本比回退）
- `buildJudgeInput`：参考区新增【生成模型输入】块（generatorInput 开关）；评判对象区按 useGenerator 切换标题（【生成模型输出（唯一评判对象）】/【待评输出（唯一评判对象，取自 case 错误轮次输出）】）；校验：经过生成模型时「生成模型输出」必须开启（= 评判对象）
- 落库：migration 加 `use_generator boolean not null default true`；老 run 按 true 解释
- API：runs / runs/matrix / runs/single-case-eval 接受 useGenerator；关闭时 generatorModel 非必填；/api/runs/[id] 按 run 配置重建 judgeInput（含生成模型输入块、评判对象来源切换）
- 工作台 UI：「是否经过生成模型」开关（关 = 直接用 case 错误输出评测）+ 评测模型输入配置自动多出 2 个开关（关闭生成时「生成模型输出」置灰）；prefs 持久化
- Run 详情：头部流程徽章（两步 / 直接评测）；关闭时第一步区块显示「未经过生成模型」；重测沿用 run 的 useGenerator
- 回归：扩展 `scripts/test-judge-input.ts`（生成输入块、useGenerator 评判对象切换、校验）

### Phase 21: 工作台布局优化（方案 A 手风琴 + 右列 1234）- complete
- 背景：用户反馈「评测工作台界面感觉有点不太好了左列特别长，右列 caselist 也会出现展示不完全的情况」，要求先出方案；给出方案 A（手风琴分组）/ B（抽屉）+ 右列 4 项优化的概念图后，用户拍板「你先按照 a+1234 直接改吧我看看效果」
- 方案 A（左列「运行配置」卡 ~1700px 竖排过高）：拆成 4 组可折叠手风琴 `ConfigSection`（标题 + 折叠态摘要行 + 展开内容），① Prompt 与 Dataset / ② 模型与流程 / ③ 输入配置 / ④ 运行参数；①②默认展开、③④默认收起；折叠行摘要：`评测 Prompt N 个 · 生成 xxx · Dataset`、`流程 两步/直接评测 · 生成 xxx · 评测 N 个`、`生成 n/8 · 评测 n/10 · ≤N 字`、`并发 n · 重试 n · 思考 x`
- 长提示折叠：开关行 hint 保留单行 truncate + title tooltip；「评测 Prompt 规则 / 生成可见规则 / 评测输入规则」长段落收进 `RuleHint`（「规则说明 ▸」点击展开）；生成 Prompt 与 useGenerator 的说明压缩为单行 + title
- 右列优化 1234：①「说明」列响应式隐藏（`min-[1600px]:table-cell`，右列 <900px 时不占宽，保留 选择/sample_id/类型/严重度/状态/操作）；② 说明列 truncate + `title` tooltip；③ case 表 `thead` sticky（`max-h-[70vh] overflow-auto` 表格滚动容器 + `sticky top-0`）；④ 顶部 3 张摘要卡压成单行紧凑 chips（Prompt/生成 Prompt/Dataset/模型/并发/重试/思考 一段式）
- 表格 `min-w-[760px]` 降为 `min-w-[560px]`，常规分辨率下不再横向截断
- 验证：tsc / build 通过、/workbench /runs /models 全 200、dev-server.log 无新报错；标签配平（ConfigSection 4/4、RuleHint 3/3）

### Phase 22: 小屏说明列可见 + 手风琴默认全收起 + 开关状态按使用者记录 - complete
- 背景：用户反馈「屏幕小的时候都看不到 caselist 中的说明列了（Phase 21 的 `min-[1600px]` 隐藏在小屏上把整列藏掉）；左边的默认全部堆叠起来（手风琴默认全收起），但会随不同使用者的使用情况改变，记录不同使用者的开关情况」
- 说明列小屏可见：去掉 `hidden min-[1600px]:table-cell`（th/td），所有屏宽都渲染；td 改 `max-w-[180px] truncate` + `title` tooltip，窄屏挤压时截断而不是隐藏
- 手风琴默认全收起：`openSections` 初值改 4 组全 `false`（①Prompt/②模型/③输入/④参数全部堆叠）
- 按使用者记录开关状态：`WorkbenchPrefs` 增加 `openSections` 字段；偏好存储键按登录用户分键（`prompteval.workbench.prefs.v3.u:<userId>`，未识别用户用共享键）；`readWorkbenchPrefs(userId)` 用户键缺失时回退共享键（一次性认领旧数据）；等 `useCurrentUser` 身份解析完成后再恢复偏好（`userLoading` 门闩 + `prefsRestoredRef` 防重复恢复），`openSections` 随各使用者的 prefs 保存/恢复（`normalizeOpenSections` 非 true 一律收起）
- 验证：tsc / build 通过、/workbench 200、dev-server.log / rum-events.log 无新报错

### Phase 23: Prompt 数据模型重构（分组→Prompt 单元+内置版本）- complete
- 背景：用户要求「prompt 那块以 prompt 为单位，然后内置不同版本；现在以分组为单位、分组里包含不同版本，其实每个分组就代表了一个 prompt；改成以 prompt 为单位，prompt 信息界面可切换不同版本信息、可新增删除版本」——即「分组→组下 prompts（1.0/2.0）」旧模型升格为「Prompt 单元→内置版本」
- 数据模型重构（真数据迁移 Option B）：分组升格为 `jotl97ayswo1_prompts` 单元行（group_id 恒 null 遗留兼容）；组下旧 prompts 降为 `jotl97ayswo1_prompt_versions` 显式版本（version_type=manual）；旧自动快照升格 run_snapshot 隐藏版本；`evaluation_runs` 全量重映射（prompt_id→单元、prompt_version_id→版本、generator_prompt_id→单元、generator_prompt_version_id→版本）；无内容哈希去重（相同内容允许再建版本）；`syncPromptDraft` 单元 draft_system_prompt 镜像 = 最新 manual 版本内容
- 迁移：`supabase/migrations/20261117150000_prompt_unit_version_refactor.sql`（`jotl97ayswo1_schema_flags` key='prompt_unit_version_refactor' 幂等标记）+ `supabase/full-schema.sql` 同步幂等升级段；迁移后数据核对：15 单元（「其他」0 版本为旧空分组产物、05｜死循环 2 版本、13 个问题类型各 1 版、通用｜评审模板 1 版）/ 15 manual + 14 run_snapshot 版本 / 29 runs 全保留
- 数据层与 API：`lib/prompt-store.ts`（hashPromptContent / mapPromptVersion / mapPromptUnit / fetchPromptVersions / fetchPromptUnitsWithVersions / fetchPromptUnitWithVersions / createPromptVersion / syncPromptDraft）；`/api/prompts`（GET 单元列表、POST 建单元+可选首版本）、`/api/prompts/[id]`（GET/PUT 单元字段/DELETE 级联返回 deletedRuns）、`/api/prompts/[id]/versions`（GET ?includeSnapshots / POST 显式创建无去重）、`/api/prompts/[id]/versions/[vid]`（PUT 同步 draft / DELETE 只解除关联返回 detachedRuns）；import-yaml 自动按问题类型建单元
- 评测链路钉版：runs / runs/matrix / runs/single-case-eval 支持 `promptVersionId` + `generatorPromptVersionId`；内容解析优先级「显式 systemPrompt > 钉住版本内容 > 单元最新草稿」（judge 与 generator 同规则）；run 落库钉版可追溯
- UI：`app/prompts/page.tsx` 整页重写（左列单元列表+「N 版」徽章；右列单元信息 + 版本 tag 切换高亮 + 版本编辑 + 新增版本对话框（预填当前内容另存）+ 删除版本（提示运行记录仅解除关联、展示 detachedRuns）+ 删除 Prompt（提示级联删 run）+ 新建 Prompt 自带版本 1.0）；工作台选择粒度 = 版本条目（id=版本id/groupId=单元id/groupName=单元名/name=版本名，无版本单元不可评测）；运行页展示「Prompt 单元 / Prompt 版本（含 manual/run_snapshot 徽章、未钉版显示用最新草稿）」+ Retest 默认选原 Run 钉版；analytics 增加版本名展示与版本号倒序
- 验证：tsc 干净；`scripts/test-prompt-store.ts` 12/12（列表映射、无哈希去重、draft 镜像/回退、manual-only、清理）；test-judge-input 82/82、test-judge-verdict、test-generator-visibility 23/23、test-yaml-parse 全过；/prompts /workbench /analytics /runs/[id] 全 200、API 401 鉴权正常；迁移数据核对 15 单元/29 runs 保留

### Phase 24: Prompt 管理页自定义排序（sort_order + 调序 UI）- complete
- 背景：用户要求「这个 prompt 管理页面我想可以自己调顺序」——目前列表排序写死为 `updated_at desc, created_at desc`（单元）/ `created_at asc, version_name asc`（版本），需要用户可自定义顺序并持久化
- 数据模型：`jotl97ayswo1_prompts.sort_order` + `jotl97ayswo1_prompt_versions.sort_order`（integer default 0）；迁移回填保留当前展示顺序（单元按 updated_at desc, created_at desc 编号；版本按 created_at asc, version_name asc 编号），schema_flags key='prompt_sort_order' 幂等保护回填（避免重跑打乱用户已调顺序）
- 数据层：`mapPromptUnit`/`mapPromptVersion` 暴露 sortOrder；`fetchPromptUnitsWithVersions`/`fetchPromptVersions` 按 `sort_order asc` + 原 tiebreak；`createPromptVersion` 新版本追加到单元末尾（max+1）；新增 `reorderPromptUnits(orderedIds)` / `reorderPromptVersions(promptId, orderedVersionIds)` 整单重排；draft 镜像语义不变（= 最新创建版本内容，与展示顺序无关）
- API：`PUT /api/prompts/reorder`（body `{ ids }` 整序单元，guardAdmin）；`PUT /api/prompts/[id]/versions/reorder`（body `{ ids }` 整序该单元版本，guardAdmin）；POST /api/prompts 新单元置顶（min(sort_order)-1），import-yaml 自动建单元同步置顶
- UI：左列单元行加 ↑/↓ 调序按钮（搜索过滤时隐藏，避免歧义；乐观更新 + 失败回拉）；版本区选中版本加「← 左移 / 右移 →」按钮调整版本 tag 顺序；提示文案补充「可自定义顺序」
- 验证：扩展 `scripts/test-prompt-store.ts`（reorder 单元/版本、新版本追加末尾）；tsc / build 通过；/prompts 200、dev-server.log 无报错

### Phase 25: 判定术语统一 + Case 基础信息标注问题 - complete
- 术语统一：判定码展示标签 `1 没问题 → 1 通过`、`0 有问题 → 0 不通过`；矩阵「是否有问题」列 → 「是否通过」；「只看有问题的 case」→「只看不通过的 case」；全站 `准确率` → `通过率`（workbench、style-preview、preview-ui 等补齐）
- 单一来源：`lib/verdict.ts` VERDICT_META 的 label/hint 更新为通过/不通过；`coerceVerdictCode` 与 `lib/run-utils` 解析器继续兼容历史「没问题/有问题/是否有问题」词表，历史 run 解析不受影响
- Case 基础信息：原「描述」（实为问题类型）改名「标注问题类型」，新增「标注问题描述」（label.comment 标注备注）完整换行展示；副标题同步更新
- 涉及文件：lib/verdict.ts、components/RunItemDetail.tsx、components/CaseDimensionMatrix.tsx、app/analytics/page.tsx、app/runs/[id]/page.tsx、app/workbench/page.tsx、app/style-preview/page.tsx、app/api/preview-ui/route.ts
- 验证：`tsc --noEmit` 0 error、`pnpm run build` Compiled successfully、/workbench /analytics /style-preview /runs 全 200、dev-server.log 无新报错、rum-events.log 无运行时报错

## Recommended Result View
- 主入口：`/runs` 运行历史列表
- 详情方式：点击单条 Run 打开详情页，或从工作台最近运行入口跳转
- 头部摘要：provider、model、prompt version、dataset、总数、可测试数、命中数、失败数、准确率、并发、重试、开始/结束时间
- 明细表：按 case 展示输入 case_id、CSV 正确答案、模型输出、解析标签、是否命中、耗时、错误信息
- 工作台补充：在 `/workbench` 增加最近运行记录和“查看结果”入口，方便跑完后直接回看

## Decisions
- 用户明确要求集成登录认证与权限控制，按系统规范必须使用对应 workflow/API，不手动实现。
- 当前平台数据需要长期保存，使用 Next.js 全栈 + Supabase 数据库是正确方向。
- 运行结果必须可追溯到 prompt 版本、dataset、provider 和 model。
- 结果展示优先采用“运行历史列表 + 详情页”的结构，避免把所有信息堆在工作台导致操作混乱。

## Errors Encountered
| Error | Attempt | Resolution |
|-------|---------|------------|
| 项目内 `.claude/skills/planning-with-files/SKILL.md` 不存在 | 读取项目内 skill | 使用现有 `.planning` 文件继续执行规划流程 |
| 登录 workflow 首次失败：Dev server process exited unexpectedly | 在空项目中直接调用 workflow | 先 scaffold `nextjs-fullstack` 模板并安装依赖 |
| Next.js dev 启动失败：Turbopack native bindings 不可用 / GLIBC_2.29 缺失 | 使用默认 Next dev/build | 修改 package.json dev/build 脚本为 webpack 模式 |

### Phase 26: 全局视觉与交互简洁化 - complete
- 目标：统一整个系统的视觉语言，让页面更整洁简单（用户偏好：清爽、紧凑、层次分明、轻量卡片、单一强调色）
- 审计结论：
  - 灰色家族分裂：页面主体用 slate（900+ 次），侧边栏 AppSidebar 用 zinc（~50 次）→ 统一到 slate
  - 强调色分裂：主按钮用 blue-600，侧边栏用 indigo-600 → 统一到 blue（单一强调色）
  - 页头三种样式：5 页用「全宽白底+下边框」头（workbench/models/datasets/prompts/runs），2 页用「无边框浮动」头（analytics/members）→ 统一为前者
  - h1 字体两种：`text-2xl font-bold tracking-tight` vs `text-xl font-black`+装饰图标 → 统一为前者、去掉装饰图标
  - 圆角偏大：`rounded-2xl`(1rem) 共 50 处 → 统一收紧为 `rounded-xl`(0.75rem)
  - 缺全局字体：未指定中文无衬线字体栈 → 加 PingFang SC 等
  - layout `html lang="en"` → `zh-CN`（中文站正确语言标记）
- 改动清单：
  1. app/globals.css：body 字体栈 + antialiasing + 全局 :focus-visible 焦点环
  2. app/layout.tsx：lang="en" → lang="zh-CN"
  3. components/AppSidebar.tsx：zinc→slate、indigo→blue
  4. app/analytics/page.tsx：根容器/页头转 Pattern A、h1 统一、去 BarChart3 图标、rounded-2xl→rounded-xl
  5. app/members/page.tsx：同上（去 Users 图标）
  6. app/datasets/page.tsx：h1 统一、去 Database 头图（列表项图标保留）、rounded-2xl→rounded-xl
  7. app/prompts/page.tsx：h1 统一、去 TerminalSquare 图标、rounded-2xl→rounded-xl
  8. 其余文件 rounded-2xl→rounded-xl：workbench/models/runs[id]/RunItemDetail/CaseDimensionMatrix
  9. 验证：tsc + build + 页面 200 + dev-server.log/rum-events.log 无新报错

### Phase 27: 运行详情/结果汇总交互微调 - complete
- 结果汇总（analytics）行内「查看详情」按钮加 whitespace-nowrap，不再折成两行
- 运行详情（runs/[id]）「运行模型与配置」「Prompt / Dataset」两张说明卡改为默认收起（metaOpen state），点击标题行展开/收起，标题右侧带 Chevron 指示
- Case 结果列表行内「查看详情」按钮加 whitespace-nowrap
- 验证：tsc 0 错误（应用代码）、修复了一次中间态 JSX 结构错误（models 卡多出一个 </div>，已用 python div 平衡校验确认 101/101 平衡）、/runs /analytics /runs/x 全 200、page-health 通过（HMR open、无全局改写）、无 RUM 错误

### Phase 28: 模型配置重构为「API 接入点」列表 - complete
- 背景：用户问「API 配置」与「自定义模型」有什么区别、为什么分两块、两个 API 各带多个模型怎么配。现状：全局只有一份 API 配置（地址+Key，/models 自动拉取），独立地址/Key 挂在**单个自定义模型**上——第二个 API 有 N 个模型就要重复填 N 次地址和 Key，换 Key 要改 N 处，看不出模型归属。用户确认改为「API 接入点」方案。
- 数据模型（expand-only 迁移 `20261125130000_model_api_endpoints.sql`，平台部署时自动应用到 dev/main）：`model_settings.api_endpoints jsonb`，元素 `{ id, name, baseUrl, apiKey, models?: [{id,name?}], createdAt? }`；`models` 非空 = 手动清单（该接入点不调 /models），空 = 自动发现。旧列 `base_url/api_key/custom_models` **保留不删**（回滚安全 + 旧代码兼容），由写入层做「新结构 → 旧结构投影」兼容映射。
- 通用数据迁移（不假设 dev 库现状，线上 custom_models 可能不同；schema_flags key=`model_api_endpoints` 幂等保护）：① 全局配置 → 接入点「默认接入点」；② 自定义模型按 `(baseUrl, apiKey)` 归一化后分组，有独立地址或 Key 的组 → 独立接入点（手动清单），仅继承全局的 → 并入「默认接入点」手动清单（保留展示名）；分类 `model_categories` 不动。
- 网关 `lib/model-gateway.ts`：`ModelApiSettings` 改为 `{ endpoints, disabledModels, modelCategories, envFallback }`；`resolveApiConfigForModel` = 显式手动模型优先 → 按接入点 baseUrl 前缀匹配（模型 ID 以接入点 baseUrl 路径片段开头）→ 默认接入点；`listAvailableModels` 对**每个**接入点并行拉 /models（单接入点失败不拖垮整体，缓存按接入点），合并去重；`testModelConnection` 支持 `endpointId` + 未保存值合并；限流桶 id = 接入点 id、tier 按接入点 `rateLimitTier`。
- 写入层 `lib/model-settings-store.ts` + `/api/model-settings`：`apiEndpoints` 合并语义（按 id 字段级合并，`models` 传了整包替换该接入点的清单）、`apiEndpointsRemove`、`apiEndpointsReplace`；同步把默认接入点投影回旧列 `base_url/api_key`，`custom_models` = 所有接入点手动模型的扁平投影（旧字段 `customModels/customModelsRemove` 仍兼容写入并映射到接入点）。
- 前端 `/models`：卡片 1「API 接入点」列表（名称 / 地址 / Key 脱敏 / 自动发现 N 个模型 / 测试 / 编辑 / 删除 + 添加）；卡片 2「模型列表」统一表：模型 ID / 展示名 / **所属 API** / 分类 / 状态 / 操作，行内可改展示名与所属接入点、可在指定接入点下手动添加模型；保留行内编辑 + 增量保存交互。
- 验证：新增 `scripts/test-model-endpoints.ts`（解析路由、合并语义、旧字段兼容、迁移幂等）；现有 test-model-merge / test-model-settings / test-include-hidden / test-rate-limiter / test-url-normalize / test-connection-probe 不回归；tsc + build + 真实网关端到端（/models 合并、ai-call 走 nlp、评测模型走 model 网关）。
- 实际落地与上述设计的差异：`models` 语义改为「手动清单与 /models 自动发现取**并集**」（非空清单不再关掉自动发现）；`rateLimitTier`（global 50/min · dedicated 240/min）成为接入点字段；写入层单事务 + 行锁合并（`lib/model-settings-store.ts`），纯合并在 `lib/model-endpoints.ts`；旧参数自动新建的接入点带 `autoCreated` 标记，迁空后自动清理；前端只发用户明确操作产生的增量 PUT，**没有任何 effect 自动保存**。
- 收尾（11/26）：逻辑层端到端 90+ 项全通过

### Phase 29: 「运行失败」独立成第 5 个判定码 `!` - done（11/26）
- 背景：`/ 无法评测` 现在混装两类性质完全不同的事：① 评测模型按评测标准判定「无法评测」（模型没有足够信息做判断，是评审的正式结论）；② 生成/评审 API 调用失败、评审无输出、解析失败等外部原因。用户要求拆开，已确认表示方式。
- 已确认的口径（用户「可以的」）：
  - 新增第 5 个顶层判定码 **`! · 运行失败`**，由系统产生，评审模型永不输出 `!`。
  - **解析失败归 `!`**：评审有输出但解析不出判定码。
  - **评判对象为空归 `/`**：生成模型无输出 / case 无原始回复 → 没有可评的内容，属于「无法评测」，不是运行失败。
  - 完整分类：`!` = 生成模型调用失败、评测模型调用失败、评审返回空内容、解析失败；`/` = 评审判定不可评测、无可评对象；`1 / 0 / -1` 不变；`-1`、`/`、`!` 均不计入通过率。
- 存储：`judge_verdict` CHECK 约束扩展 `'!'`（expand-only 迁移 `20261126090000_judge_verdict_run_failed.sql`）；新失败行写 `judge_verdict='!'`；读路径按 `status` / `judge_output` / 评判对象读时推导。迁移额外幂等回填：`status=failed`（judge_verdict NULL 或 /）与 `parse_failed 且评审无输出` 的历史行写 `!`；`parse_failed 且评审有输出` 的不动（读时用当前解析器重判，避免把能救回的数据写死）。dev 库已执行（195 + 34 = 229 行回填）。
- 读路径（`lib/run-utils.ts`）：新增统一的原因解析 `resolveItemAiVerdict`（`resolveItemVerdict` 在其上叠加人工核验优先），带 `RunItemContext { useGenerator }` 让「评判对象为空」按 run 的 use_generator 判断；`resolveItemVerdict` / `resolveItemAiVerdict` / `mapRunItem` / `summarizeRunItems` 共用；返回 `{ code, unscorableReason | runFailedReason }`。`summarizeRunItems` 新增 `runFailedCases` 及构成计数，不变式 `actualCases = 1 + 0 + -1 + / + !`。
- API：`/api/runs`、`/api/analytics` 的明细查询补 `generator_output` / `raw_model_output`、`use_generator`（判定「评判对象为空」）；`/api/runs/[id]`、`/api/analytics` 响应新增 `runFailedCases` 与构成；`case-matrix` 单元格新增 `runFailedReason`；`progress` 新增 `runFailed`；`overwrite` 路由与单 case 评测同步新口径。
- UI：运行详情（顶部卡片 / 筛选 / 提示条）、结果汇总（构成行 + 列）、Case 弹窗原因徽章、矩阵单元格与图例、工作台进度与说明文案。
- 注意：`coerceVerdictCode` **不得**把任何评审文本解析成 `!`；`JUDGE_PROMPT_TEMPLATE` 仍是四态；人工核验可选值仍为四态（`!` 是系统态，不作为人工选项）。
- 涉及文件：lib/verdict.ts、lib/run-utils.ts、lib/prompt-eval-types.ts、app/api/runs/route.ts、app/api/runs/[id]/route.ts、app/api/runs/[id]/progress/route.ts、app/api/runs/[id]/case/[caseId]/overwrite/route.ts、app/api/analytics/route.ts、app/api/analytics/case-matrix/route.ts、app/runs/[id]/page.tsx、app/analytics/page.tsx、app/workbench/page.tsx、components/RunItemDetail.tsx、components/CaseDimensionMatrix.tsx、supabase/migrations + full-schema.sql、scripts/test-verdict-readpath.ts（鉴权 / 增改删 / 设默认 / 清单整包替换 / 跨接入点移动 / 分类 / 隐藏 / 9 类非法参数 / 测试连接），结束后配置逐字节还原；全量回归 + tsc + eslint + build 全绿。

### Phase 30: 结果汇总重命名与追加评测数据/模型
- **背景**：
  1. 结果汇总中的任务批次需要支持重命名，以便用户可以更容易识别已执行的评测批次（以 batch_key 作为唯一标识，重命名时同步修改该批次内所有 runs 的 `name` 字段）。
  2. 支持在已经执行过的任务中添加新的评测数据（Case）和评测模型（Judge）。
- **设计**：
  - **数据库 schema 变更**：
    - 在 `jotl97ayswo1_evaluation_runs` 表中新增 `name` 文本列（可空），以记录自定义的任务批次重命名。
    - 运行 DDL 迁移并同步更新 `supabase/full-schema.sql`。
  - **结果汇总重命名（Rename）**：
    - 编写后端 PATCH `app/api/run-batches/[id]/route.ts` 接口，接收 `name` 并更新所有 `coalesce(matrix_batch_id, id) = id` 的 runs 的 `name` 字段。
    - 在结果汇总 API `app/api/analytics/route.ts` 响应中读取 `r.name`，将其暴露在批次级别。
    - 前端在 `app/analytics/page.tsx` 的批次卡片和 `app/runs/[id]/page.tsx` 的页头处增加行内编辑输入框或重命名图标，实现即时更新与刷新。
  - **追加测试数据（Append Cases）**：
    - 提供 POST `/api/run-batches/[id]/append` 接口，接收 `{ caseIds: string[] }`。
    - 对于该批次中的每个已运行 Run，获取其数据集、模型、可见性等配置，找到该批次目前没有评测过的 Case 列表，将这些新 Case 以 `pending` 状态插入到 `evaluation_run_items` 中，并且修改 Run 的 `status` 为 `pending`/`running`，触发后台 `processEvaluationRun`（在后台运行）。
  - **追加评测模型（Append Models）**：
    - 提供 POST `/api/run-batches/[id]/append` 接口，接收 `{ models: string[] }`（可能还有对应模型设置）。
    - 找到该批次内的模板 Run，针对每一个追加的模型，克隆该模板 Run 的设置（包括 `prompt_id`、`prompt_version_id`、`dataset_id`、`use_generator`、可见性、输入长度限制等配置），创建一个关联同 `matrix_batch_id` 的新 Run。
    - 对于新 Run，插入该数据集下所有测试 Case 作为 pending 状态 items，且如果是两步流（`useGenerator = true`），我们可以尝试从批次内其他已执行完毕的同 Case 记录中复用第一步的 `generator_output`/`raw_model_output`，避免重新调用生成模型导致额外开销，直接开始第二步评测逻辑。
    - 启动后台评测过程，将 Run 状态改为 pending 并触发 `processEvaluationRun`。
- **涉及文件**：
  - `lib/prompt-eval-types.ts` (添加 `name?: string | null` 等属性)
  - `lib/run-utils.ts` (转换与存储 runs 数据，后台复用生成结果)
  - `app/api/run-batches/[id]/route.ts` (实现 PATCH 重命名以及 POST 追加操作)
  - `app/api/analytics/route.ts` (汇总接口中透出 name)
  - `app/analytics/page.tsx` (汇总页行内重命名 UI，追加 Case/Model 模态框入口)
  - `app/runs/[id]/page.tsx` (详情页重命名 UI，追加 Case/Model 模态框入口)
  - `components/AppendModal.tsx` (新增追加数据与模型的复用弹窗)
- **验证**：
  - `pnpm run build` 通过，接口联调测试全正常。

---

# 任务：重跑状态修正 + 运行所有失败 case 按钮（2026-11-27）

## 背景
用户截图：case 状态 `pending` 却显示「! 运行失败」；点「重新运行」被 409「该运行仍在进行中」拦截。

## 根因
1. `mapRunItem` 里 `aiVerdictCode: aiRes.code || '!'`：pending/running 明细没有任何评审输出，`resolveItemAiVerdict` 走到第 6 步返回 `!`，被前端渲染成「运行失败」。
2. rerun / rerun-failed 路由在 `run.status === 'running'` 时直接 409。但 dev server 重启会杀掉后台 `processEvaluationRun`（内存中的 Promise），run 永远停在 running、明细永远 pending（僵尸 run），用户无法重跑。
3. 重跑期间明细状态没有先标 running，前端看到旧行。

## Phases
### Phase A: mapRunItem 对 in-flight 明细返回 null 判定码 - in_progress
### Phase B: 僵尸 run 自动收尾 + 重跑时明细标 running + 允许对僵尸 run 重跑 - pending
### Phase C: 前端徽标（待运行/运行中/重试中）+ 「运行所有失败 case」按钮 + 重跑期间轮询 - pending
### Phase D: 验证（脚本真实跑通、build、日志） - pending
