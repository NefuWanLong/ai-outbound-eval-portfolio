/**
 * 运行取消登记表（进程内快速通道）。
 *
 * 评测任务是 fire-and-forget 的（startEvaluationRun 里 void processEvaluationRun(...)）。
 * 用户点「停止运行」时，通过这里打一个取消标记，批处理循环在每处理一个 case 前检查该标记。
 *
 * 注意两点：
 * 1. 必须挂在 globalThis 上。Next.js 会把每个 route handler 单独打包，同一份模块
 *    可能被实例化多次；用模块级 `new Set()` 会出现「cancel 路由写 A、worker 读 B」，
 *    标记永远读不到 —— 这正是之前「停止运行没反应」的原因之一。
 * 2. 进程内标记只是快速通道，跨进程/重启后不可靠。真正的权威信号是数据库
 *    `evaluation_runs.status = 'cancelled'`（由 /api/runs/[id]/cancel 写入），
 *    worker 循环每处理一个 case 都会查一次库，见 lib/run-utils.ts。
 */
const REGISTRY_KEY = Symbol.for('jotl97ayswo1.runCancel.registry');

type CancelRegistry = Set<string>;

function registry(): CancelRegistry {
  const holder = globalThis as unknown as Record<symbol, CancelRegistry | undefined>;
  if (!holder[REGISTRY_KEY]) holder[REGISTRY_KEY] = new Set<string>();
  return holder[REGISTRY_KEY] as CancelRegistry;
}

export function requestRunCancel(runId: string) {
  if (!runId) return;
  registry().add(runId);
}

export function isRunCancelRequested(runId: string) {
  if (!runId) return false;
  return registry().has(runId);
}

export function clearRunCancel(runId: string) {
  registry().delete(runId);
}
