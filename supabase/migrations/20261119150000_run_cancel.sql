-- 停止运行：把「取消请求」落库，作为跨进程/跨模块实例的权威信号。
-- 之前只用进程内 Set，Next.js 各 route handler 独立打包，cancel 路由写入的标记
-- worker 读不到，导致「停止运行」没反应。
alter table jotl97ayswo1_evaluation_runs
  add column if not exists cancel_requested boolean not null default false;

comment on column jotl97ayswo1_evaluation_runs.cancel_requested is
  '用户点击「停止运行」后置为 true；批处理 worker 每个 case 前检查该标记，命中则不再发起新调用，剩余 case 标 skipped，run 最终状态置为 cancelled。';
