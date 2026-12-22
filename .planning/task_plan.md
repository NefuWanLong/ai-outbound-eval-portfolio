# Task Plan

## Goal
实现方案三：失败样本动态注入，不改写原 Prompt。

## Phases
- [in_progress] 梳理运行链路与现有 schema
- [pending] 实现失败样本选择和注入
- [pending] 增加配置/API/UI 与快照
- [pending] 测试、构建和日志验收

## Constraints
- Migration-first；不在 API 中内联 DDL
- 默认关闭，历史 run 行为不变
- 失败样本受数量/字符上限限制并可追溯
