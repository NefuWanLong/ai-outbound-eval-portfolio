# 场景评测二级目录（2026-12-22）
- complete 拆分 /scenarios（场景）与 /scenarios/runs（评测结果）两个页面，侧边栏「场景评测」内嵌二级目录，所在页自动展开
- complete 历史统计评估：与评测结果对比表重复度高，降级为评测结果页折叠区，不再单独立页
- complete /scenarios/compare 与 ?tab=run 旧链接兼容跳转；tsc、build、页面体检通过

# 单轮评测二级目录（2026-12-22）
- complete 侧边栏「单轮评测」内嵌可展开二级目录（评测任务/结果汇总/Dataset 管理），所在页自动展开，/runs、/analytics 归入结果汇总高亮
- complete 删除 app/workbench/layout.tsx 顶部横向目录；Tasks/Results 标题改为「单轮评测 · 评测任务/结果汇总」
- complete 全局「单论」改「单轮」；Dataset/Prompt 页「返回工作台」改指 /workbench/tasks

# 预览排错
- complete 日志确认旧菜单引用及入口移动期间的错误，当前源码已恢复
- complete 重启后两个页签与场景页体检、tsc 通过

# 合并入口
- in_progress 场景对比内嵌
- pending 单论评测汇总与构建

# 场景评测
- complete 独立存储与类别
- complete 导演、演绎、评分与页面
- complete 隔离测试与类型检查

# 外呼注入
- in_progress 兼容 Markdown 标题并统一提示
- pending 回归、构建
- complete 核查本地案例格式
- complete 限定末段注入
- complete 回归
- in_progress 构建

# 模型列表统计一致性
- complete：检查测试与列表链路，统一统计，提示未保存配置和重复地址。
- complete：实现并验证生产构建及日志。

# 生成闭环
- complete Case 参数与历史样本注入
- complete 工作台预览与实际生成接线
- in_progress 测试构建

# 任务：追加评测支持重选评测模型输入内容（judgeFieldVisibility）

## 用户需求
评测模型输入的内容配置范围之前可能配置有误。追加评测（跑评测模型）时保留生成模型的结果，
但允许重新选择评测模型的输入内容范围（如之前配的是「【输入（仅供参考）】【当前错的输出】」，
后续可能要改成其他组合）。在追加评测功能里加这个配置模块。

## 现状分析
- 评测输入内容范围 = `judge_field_visibility`（JSONB，10 个开关）+ `judge_input_max_chars`，随 Run 落库
- 追加评测（AppendModal：追加评测模型 Judge / 裁判调优 Prompt 两标签页）克隆基准 run 的生成结果，
  但 `judge_field_visibility` 等配置一律原样克隆基准 run —— 用户无法修正错误的输入范围配置
- workbench 页已有同款 UI（JUDGE_FIELD_VISIBILITY_META 开关列表 + VisibilitySwitch），可参考样式
- `lib/prompt-eval-types.ts` 的类型/常量/normalize 是纯模块，客户端组件可直接 import

## 设计决策
- **UI**：AppendModal 的 model / prompt 两标签页顶部提示条内加「评测模型输入配置」折叠区，
  列出 10 个模块开关（含敏感标签、评判对象恒开置灰）+ 一键重置；默认展开为基准 run 当前配置
- **基准当前配置回显**：append GET 的 existingRuns 元素带出 `judgeFieldVisibility`
  （SQL 多带一列 r.judge_field_visibility；前后端类型定义同步）
- **payload**：新增 `judgeFieldVisibility`（仅在 model / prompt 分支随请求发送）
- **后端**：POST 的 models / prompts 两分支，body 合法时用提交值覆盖 `judge_field_visibility`
  落库列与 RunInput（非法/缺省回退克隆基准 run 原配置，兼容旧前端）；judge_input_max_chars 不动
- 不改 use_generator / generator_field_visibility / 生成结果克隆逻辑

## Phase 1: 后端 append 路由（pending）
- [ ] GET：existingRuns 带 judgeFieldVisibility
- [ ] POST：解析 body.judgeFieldVisibility，models / prompts 两分支合法时覆盖落库 + RunInput

## Phase 2: 前端 AppendModal（pending）
- [ ] 引入 JUDGE_FIELD_VISIBILITY_META / normalize，新增折叠配置区（两标签页共用）
- [ ] 打开弹窗后用基准 run（无基准则明细最多 run）的配置初始化
- [ ] payload 在 model / prompt 分支携带 judgeFieldVisibility

## Phase 3: 自检（pending）
- [ ] dev 日志 / RUM 无新增错误
- [ ] pnpm run build 通过
