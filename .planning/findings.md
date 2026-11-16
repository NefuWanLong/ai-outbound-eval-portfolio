# Findings

## 2026-08-05

- planning-with-files Skill 文件在项目目录内不存在，已使用现有 `.planning` 文件继续执行规划流程。
- 当前平台定位已收敛为 Prompt 评测/回归测试平台，且运行结果必须可追溯到 prompt 版本、Dataset、Provider 与 Model。
- 已确认 Dataset、JSON case、CSV 答案、Provider、运行方式、版本和对比逻辑；CSV 采用 `description` 作为正确答案，`case_category` 作为 goodcase/badcase 标签。
- Model 平台接入采用 OpenAI 兼容协议统一调用 Claude/Codex：`MODEL_BASE_URL=https://model.zhenguanyu.com/v1`，密钥通过服务端 `MODEL_API_KEY` 注入，前端不暴露 key。
- 运行结果展示建议采用“运行历史列表 + 运行详情页 + case 明细表”的结构，并在工作台保留最近运行入口，便于跑完后立即查看模型、版本和评分细节。
- 需要新增多模型多 Prompt 版本对比能力：选择多个 Prompt Version + 多个模型，在同一个 Dataset 上按历史 Run 汇总准确率矩阵，并支持 case 级差异分组。
- 对比能力应优先复用已保存的 Run / Run Items，避免在对比页面触发新的模型调用；缺少运行记录的组合显示为"未运行"。

## 2026-11-13 Case 存储结构改造

- 新数据集格式为 YAML 对话标注数据：sample_id / messages(多轮对话) / target_turn(评测目标轮) / label(problem_types+severity+comment+expected_behavior) / context_range / meta。
- 评测逻辑变化：旧为 goodcase/badcase 二分类比对；新为把 messages+user_prompt 喂模型生成回复，与 target_turn.original_text 对比。
- 用户决策：全新替换旧 case 结构（不保留 csv_* 字段和 goodcase/badcase 兼容）。
- 用户决策：problem_types 用 text[] 自由存储 + 字典管理（problem_type_dict 表）。
- 用户决策：导入方式同时支持 YAML 文件上传和文本粘贴。
- cases 表关键字段：sample_id(替代 case_id) / messages(jsonb) / target_turn(jsonb) / problem_types(text[]) / severity / label_comment / expected_behavior / context_mode / meta(jsonb) + 提取列(session_id/annotator/review_status)。

## 2026-11-16 非 OpenAI 网关接入

- 用户接入自建网关（如 `https://host/api/nlp-llm-pro-vision-server/v1/chat/completions`），非 OpenAI 标准形态：往往没有 `GET /models` 列表接口。
- 404 根因：Base URL 填了完整端点 `…/v1/chat/completions`，旧 normalizeBaseUrl 又拼 `/v1` + `/models` → 坏 URL `…/v1/chat/completions/v1/models`。
- 归一化策略：识别端点后缀（/chat/completions、/messages、/completions、/responses、/embeddings）→ 剥后缀得 API 根并原样使用；`/vN` 版本段不追加 /v1；其余按 OpenAI 惯例补 `/v1`。
- 降级策略：/models 404/405/501 时测试连接改探测 /chat/completions（200/400/422 视为端点可达），提示用户用「自定义模型」手动填模型 ID；模型列表在有自定义模型时直接用自定义列表，不因 /models 失败而整体不可用。

## 2026-11-16 结果汇总取数

- `run_scope` 语义陷阱：schema 默认 `'single'`、工作台逐 case「运行」按钮也发 `runScope:'single'`（走 /api/runs/matrix 落库），而 /api/analytics 曾按注释「排除即时重测」过滤 `run_scope <> 'single'`——实际「即时重测」走 single-case-eval 不落库，过滤恰好排除了所有正常单 case 运行，导致结果汇总恒为空。
- 经验：排除类过滤要对准「不落库/临时」数据的来源，而不是按 run_scope 字面值拦截；新两步流水线下 goodcase/badcase 混淆矩阵查询恒为空（expected_label 已改为 original_text 参考文本），遗留视图应随流水线语义同步清理。

## 2026-11-16 生成模型可见性设计

- 防泄漏设计原则：生成模型输入白名单构造（只收明确可见的模块），敏感字段（original_text 参考答案 / expected_behavior / 标注）默认不进输入；「开关打开」表示用户显式同意以「case 参考信息」块注入，且块前标注来源，避免与用户话术混淆。
- 配置随 Run 落库（generator_field_visibility jsonb）保证可追溯：事后能回答「这次 run 生成模型到底看到了什么」；老 run 的 null 按默认（=历史行为 messages+user_prompt）解释，兼容无缝。
- 开关语义：messages/userPrompt 是核心生成输入（至少开一个，API 校验拒绝全关）；其余 6 个模块是可选参考信息。文本比对（original_text）和评审（judge）不受此开关影响——开关只管第一步生成模型的输入面。

## 2026-11-16 Prompt 版本语义（工作台版本切换）

- 「最新」必须解析到 `draft_system_prompt` 而不是「最新版本行」：draft 是可编辑真源，若解析到版本行，（a）编辑 draft 后不落版本就运行会用旧内容，（b）内容回退再保存会复用旧哈希行、使「最新版本行」时间序错乱。版本行只是历史快照（保存快照 / run-snapshot），不承载「最新」语义。
- 版本按 `unique(prompt_id, content_hash)` 去重复用：重复保存同内容不产生新版本；run_snapshot 与 manual 同内容也会复用同一行——`prompt_version_id` 指向「该内容」的版本即达到追溯目的。
- 版本选择状态（promptId → 'latest' | versionId）持久化后需容错：版本被删/换设备不同步时，UI 高亮与提交都按「查无此版本 → 回退最新」处理，不阻塞运行。
- 分组=维度的全维度评测布局：维度行竖排 + 每行版本 chips 把「选哪个维度」和「用哪个版本」两个决策合并到一处；空维度灰显保留（提示该维度缺 Prompt），避免全维度评测时漏维度而不自知。
