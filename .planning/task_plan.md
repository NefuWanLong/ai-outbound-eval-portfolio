# 任务：批次基准运行（设为基准）——统一裁判调优 / 追加评测的生成数据来源

## 用户需求（原始）
1. 裁判调优模式 (Prompt) 重跑已有模型时，**不需要重跑自己已有的那套生成模型数据**
2. 在「按维度」表格框选位置（评测次数与操作列之间）加一个**「设为基准」按钮**
3. 所有的裁判调优、追加评测**直接调用基准的生成模型数据**

## 设计决策
- 基准是**批次级**的：每个批次（matrix_batch_id）可以指定一个 run 作为基准
- 持久化：`evaluation_runs.is_baseline boolean`（批次内唯一基准，切换 = 事务内先清后设）
- 前端「按维度」每行操作列前加「设为基准」按钮 + 已是基准时显示「基准」徽标
- AppendModal：
  - Judge 页：全局计算基准下拉默认选中批次基准 run（保留可手动切换）
  - Prompt 页（裁判调优）：**移除每模型基准下拉**，改为顶部显示「将克隆基准运行：xxx」；
    后端不再按模型克隆各自数据，**统一克隆基准 run 的生成结果 + 人工标注**
- append 路由：Prompt 分支的 modelRunsMap 逻辑替换为「批次基准 run」（显式传的 promptBaseRunIds 兼容保留，但前端不再发）

## Phase 1: 调查（complete）
- [x] 按维度表格：app/analytics/page.tsx BatchCard，行 key=r.runId，操作列在最后
- [x] analytics API：app/api/analytics/route.ts 需带 is_baseline
- [x] append 路由：app/api/run-batches/[id]/append/route.ts
- [x] AppendModal：components/AppendModal.tsx
- [x] schema：full-schema.sql L166 evaluation_runs（需加 is_baseline）

## Phase 2: 数据库迁移（status: in_progress）
- [ ] supabase/migrations/20261204120000_add_run_baseline.sql：`alter table ... add column if not exists is_baseline boolean not null default false`
- [ ] 执行迁移（node pg 直连 .env.local USER_POSTGRESQL_URL）
- [ ] 同步 full-schema.sql（is_baseline 列）

## Phase 3: 基准 API（pending）
- [ ] 新建 app/api/run-batches/[id]/baseline/route.ts：
  - POST { runId }：事务内 `update ... set is_baseline = (id = $runId) where coalesce(matrix_batch_id,id)=$batch`
  - GET：返回当前基准 runId
  - guardMember 鉴权；校验 runId 属于该批次

## Phase 4: 后端克隆逻辑（pending）
- [ ] analytics/route.ts：select 带 r.is_baseline，RunRow 输出 isBaseline
- [ ] append 路由 POST：
  - Prompt 分支：克隆来源 = baseRunId(显式) > 批次 is_baseline=true 的 run > 明细最多的 run；
    明细克隆统一用该基准 run 的 items（不再按模型分）
  - models 分支不变（已用 baseRunId）

## Phase 5: 前端（pending）
- [ ] analytics/page.tsx RunRow 类型 +isBaseline；按维度表格「评测次数」列后加一列（框选位置）：
  - 非基准行：「设为基准」按钮（点击调 baseline API → 刷新）
  - 基准行：「基准」徽标
- [ ] AppendModal：
  - Judge 页：默认选基准 run（existingRuns 里 isBaseline）
  - Prompt 页：移除每模型下拉，顶部说明「统一克隆基准运行的生成数据」；payload 不再发 promptBaseRunIds
  - GET append 接口 existingRuns 带 isBaseline

## Phase 6: 自检（pending）
- [ ] dev-server.log 无新增报错；触发编译
- [ ] rum-events.log 无新增运行时错误
- [ ] pnpm run build 0 error

## 发现 / 备注
- dev 库迁移直接跑；线上库由平台部署时自动应用 migrations（按账本），无需手动
- run 删除时如果是基准 run：is_baseline 随行删除自然消失，批次无基准 → 回退「明细最多」默认逻辑，无需特殊处理
- AppendModal Prompt 页仍保留「选择需要重跑的模型」多选（哪些模型要用新 Prompt 跑）
