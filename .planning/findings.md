# 场景评测
独立表、单步执行与版本快照；复用模型网关和手动 Prompt 版本。

# 外呼
本地 case_1036_15 缺少背景字段，生产请求未登录 401。原逻辑全篇匹配导致示例误报。

# 生成预览
按版本读取系统 Prompt，使用 target_turn.user_prompt。历史过滤用 sample_id 而非 case_db_id。预览与请求共用 composeGenerator。

# Generation snapshot findings

Existing detail inputs are reconstructed from mutable case/config; they are not historical evidence. Batch generation has per-request shared Promise cache; append clones existing output. Single-case rerun defaults to prefilled output reuse. Capture must happen inside gateway body assembly, not by rebuilding inputs later. Snapshot stores only body and lifecycle metadata, never endpoint configuration, headers, credentials or upstream error text.

Read supabase/README.md (migration-first + full-schema sync), existing .planning/task_plan.md, approved plan and installed Next 16.2.12 route-handler docs. Existing planning files describe earlier work and are preserved.

## 2026-12-22 模型页统计修复证据
检查了 `app/models/page.tsx`、`app/api/model-settings/test/route.ts`、`app/api/models/route.ts`、`lib/model-gateway.ts` 与 `lib/model-endpoints.ts`。现有服务端已对自动发现/手动清单做去重合并，并持久化主动移除的自动发现模型；本次只修正客户端测试统计与刷新语义，未推断未观察到的根因。API Key 始终只在服务端使用，页面仅保存脱敏状态。
