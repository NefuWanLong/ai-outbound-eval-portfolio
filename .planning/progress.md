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
