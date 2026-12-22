# Progress

## 2026-12-22 方案三
- 已确认运行链路集中在 `lib/run-utils.ts`，system prompt 由 `resolveGeneratorSystemPrompt` 统一合并。
- 新增 `FailureSampleInjectionConfig` / `FailureSample` 类型与默认关闭配置。
- 新增 `lib/failure-sample-injection.ts`：信号过滤、样本数/字符数限制、显式参考块格式化。
- `RunInput` 支持可选 `failureSampleInjection`，并在 system prompt 合并时注入；未传时完全保持旧行为。
- `pnpm run build` 通过。
- `dev-server.log` 无本次新增编译错误；`rum-events.log` 不存在，视为无可读取的运行时错误日志。

## 未完成
- 尚未接入失败样本数据库查询、配置 API 和 workbench UI；当前提交的是方案三的安全注入基础能力，调用方需要传入已筛选的样本生成注入块。
