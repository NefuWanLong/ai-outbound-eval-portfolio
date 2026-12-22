# 进度日志
场景评测：预览库事务回滚测试通过，模拟模型验证加微事件、画像隔离、裁判和复核。未登录接口 401。
外呼末段 composeGenerator 回归通过：JSON、列表、表格、缺失、空标题。
参数、可见性、自身样本排除与最后一轮消息断言通过。未登录预览 API 返回 401，未发送付费请求。

## 2026-12-11 Actual generation snapshots

Implemented gateway allowlisted body capture with durable prepared state before dispatch, HTTP-response/transport-uncertain lifecycle, token retry attempts; batch/shared cache and append clone provenance; single-case temporary evidence stored server-side and overwrite resolves evidence by case/output rather than accepting client snapshots. Historical NULL stays unavailable. Added actual-request detail section and explicit opt-in force regeneration on saved-config rerun; default output reuse unchanged. Existing member/admin guards preserved.

Applied both 20261211090000 and 20261211090100 additive migrations successfully through configured USER_POSTGRESQL_URL. This confirms the connected database only, not a separate production environment/deployment. full-schema synchronized.

Validation: pnpm build passed (including TypeScript); test-generation-snapshots passed; test-output-escalation passed (8 assertions); test-generator-visibility passed (23 assertions); extended test-append-reuse passed (16 assertions including shared evidence, historical NULL, default reuse and force generation). All model requests mocked; no production model calls. Initial append test failed before migration, rerun passed afterward; leftover fixture from that failed attempt cleaned explicitly (one test dataset).

Health: localhost:8000 home 200, unauthenticated /api/runs 401. Inspected .next/dev/logs/next-development.log: existing middleware deprecation and pg SSL warning; no snapshot runtime/client error recorded. Dedicated dev-server.log and rum-events.log not present. Browser automation unavailable in exposed tools; interactive expand/click verification not claimed. No git commits or deployment.

## 2026-12-22 模型页统计修复
- `app/models/page.tsx`：测试结果绑定当前地址/Key 配置指纹；编辑或重测先清除旧值；未保存配置的测试只显示临时结果，不写入当前模型列表统计；保存配置测试成功后强制刷新 `/api/models?includeHidden=1&refresh=1`。
- 已保留服务端既有自动发现/手动/去重及主动移除语义，未改数据库 schema、权限或生产数据。
- `pnpm run build` 通过；`rum-events.log` 不存在属正常；未使用浏览器工具，未声称页面交互验证。


## 2026-12-04 会话

### 已完成
1. Migration `20261204120000_add_run_baseline.sql`：evaluation_runs.is_baseline（dev 库已执行验证），full-schema.sql 已同步
2. 新 API `app/api/run-batches/[id]/baseline/route.ts`：GET 查询基准 / POST 事务内切换（批次唯一）
3. append 路由：
   - Prompt（裁判调优）分支重写：克隆来源 = 显式 id > 批次基准 run > 明细最多 run；所有 模型×Prompt 组合统一克隆基准 run 的 generator_output + manual_verdict
   - Models 分支：baseRunId 未传时回退批次基准 run
   - GET existingRuns 带 isBaseline
4. analytics API：RunRow 带 isBaseline
5. 按维度表格：评测次数后新增「基准」列（框选位置）：非基准 = 「设为基准」按钮，基准 = 绿色徽标；展开行 colSpan 7→8；设完自动刷新
6. AppendModal：默认选中基准 run；Prompt 页移除每模型基准下拉 → 顶部「克隆基准运行」提示条；payload 统一发 baseRunId
7. 【收尾轮】移除全部自定义基准选择（用户确认：追加和裁判调优都不可以自定义选择，都走基准）：
   - AppendModal：删除 baseRunId 状态与 Judge 页计算基准下拉 → 两页统一只读「克隆基准运行」提示条；payload 不再携带任何基准 ID
   - append 路由：Models/Prompt 两分支均强制取批次 is_baseline=true 的 run，前端传入的 baseRunId/promptBaseRunIds 一律忽略（兼容旧客户端不报错）；未设基准回退明细最多 run

### 验证
- dev 编译无新增报错；RUM 无运行时错误
- pnpm run build ✓ Compiled successfully（31/31 pages）
- 真实批次数据端到端验证基准切换事务语义：唯一性 ✓、切换 ✓、清理 ✓
- baseline/append API 未登录 401 预期拦截，代码编译执行正常

### 待线上生效
- 重新发布（migrations 平台会自动应用到线上库）

## 2026-12-04 会话（追加评测支持重选评测模型输入内容）

### 已完成
1. append GET（app/api/run-batches/[id]/append/route.ts）：existingRuns 每项带出 judgeFieldVisibility（normalize 后）
2. append POST：解析 body.judgeFieldVisibility（缺省/非法回退克隆来源原配置，兼容旧前端）；
   validateJudgeFieldVisibility 同新建运行规则校验（messages/userPrompt 至少一个 + generatorOutput 恒开）；
   models / prompts 两分支的落库列与 RunInput 均用 resolveJudgeVisibility 生效值
3. AppendModal.tsx：
   - 新增 judgeVisibility state + 可折叠「评测模型输入配置」区（10 个开关、敏感标签、评判对象恒开置灰、一键重置、
     收起态展示当前开启模块摘要），嵌入 model / prompt 两标签页提示条底部
   - 打开弹窗后回显基准 run（无基准则首个 run）的当前配置作为起点
   - payload 在 model/prompt 分支携带 judgeFieldVisibility（case 分支不带）
   - 提交按钮校验 messages/userPrompt 至少开一个
4. 顺手修复历史遗留 build 阻断：app/api/debug/judge-input-update/route.ts 漏 import queryOne

### 验证
- dev-server.log / rum-events.log 无新增错误（日志中的 analytics Syntax Error 为历史遗留，文件与 HEAD 一致、tsc 无错、页面 200）
- pnpm run build ✓（3.0s，type check 通过）
