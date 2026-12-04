# 任务：旗标图标 + 结果置顶（按用户隔离）

## 用户需求
1. 基准图标从图钉(Pin)换成旗标(Flag) —— ✅ 已完成
2. ~~结果展示界面每个结果增加置顶功能~~ → 【修正】用户澄清：置顶对象是「汇总结果集」（批次汇总卡片），不是单条 run
3. 置顶按用户隔离：不同用户可以设置不同置顶，互不冲突

## 设计决策（v2：批次级置顶，替代早期 run 级方案）
- 置顶对象 = 结果汇总页的批次汇总卡片（结果集，batch_key = coalesce(matrix_batch_id, run id)）
- 持久化：`evaluation_batch_pins (batch_key, user_id)` 唯一约束；早期 run 级表 `evaluation_run_pins` 已由 migration 20261204140000 drop 退场
- 排序：置顶的批次卡片排到列表最前，其余保持时间倒序；批次表格内 run 排序恢复原样（准确率降序）
- API：POST/GET /api/run-batches/[id]/pin（切换置顶，服务端 getCurrentMember 取当前用户，不接受指定他人）
- analytics API：按当前登录人查 pins 集合，Batch 带 isPinned，服务端排序置顶优先
- 图标：Pin（图钉）= 批次置顶；Flag（旗标）= 基准运行，互不冲突
- ⚠️ 置顶数据存数据库（跨设备持久 + 按用户隔离），不用 localStorage

## Phase 1: 调查（complete）
- [x] 页面结构：analytics/page.tsx → BatchCard → 按维度表格 rows（展开列后是 Prompt/模型/…/基准/操作）
- [x] 身份：lib/current-user.ts getCurrentMember → member.userId（登录名）
- [x] analytics API：guardMember 只返回 Response，需改用 getCurrentMember/requireMember 拿 userId

## Phase 2: 数据库迁移（complete）
- [x] supabase/migrations/20261204130000_add_run_pins.sql（pk(run_id, user_id) + on delete cascade）
- [x] dev 库执行成功 + 同步 full-schema.sql

## Phase 3: API（complete）
- [x] app/api/runs/[id]/pin/route.ts：POST 切换置顶（delete→insert 原子切换，按当前用户）、GET 查询
- [x] app/api/analytics/route.ts：exists 子查询按 member.userId 带出 isPinned

## Phase 4: 前端（complete）
- [x] RunRow 加 isPinned；rows 排序置顶优先 + localPins 本地覆盖（即时生效）
- [x] 表头新增「置顶」列（展开列后）；行内图钉按钮（实心蓝=已置顶/灰=未置顶/加载中旋转）
- [x] Prompt 名旁「置顶」小徽标 + 置顶行浅蓝高亮；展开行 colSpan 8→9

## Phase 5: 自检（complete）
- [x] dev 编译 200、RUM 无错误、build ✓（修复过 localPins 声明顺序）
- [x] 数据库端到端验证：wanlongbj/wuzhiting 两用户各自置顶互不影响、取消隔离、清理无残留

## 备注
- 置顶按钮图标用 Pin（图钉），与基准 Flag（旗标）区分
- run 删除时 pins 随外键级联清理，无需特殊处理
