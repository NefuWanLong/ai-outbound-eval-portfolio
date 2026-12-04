# 进度日志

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
