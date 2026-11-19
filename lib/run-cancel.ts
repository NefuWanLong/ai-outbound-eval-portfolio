/**
 * 运行取消登记表（进程内）。
 *
 * 评测任务是 fire-and-forget 的（startEvaluationRun 里 void processEvaluationRun(...)），
 * 同一个 Node 进程里跑。用户点「停止运行」时，通过这里打一个取消标记，
 * 批处理循环在每处理一个 case 前检查该标记，命中就跳过剩余 case。
 *
 * 说明：已经在途的模型调用无法中断，会自然结算；本标记只负责不再发起后续 case。
 * 数据库层面另外会把 run 状态置为 cancelled，跨进程也能体现在结果里。
 */
const cancelledRuns = new Set<string>();

export function requestRunCancel(runId: string) {
  if (!runId) return;
  cancelledRuns.add(runId);
}

export function isRunCancelRequested(runId: string) {
  return cancelledRuns.has(runId);
}

export function clearRunCancel(runId: string) {
  cancelledRuns.delete(runId);
}
