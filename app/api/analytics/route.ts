import { NextResponse } from 'next/server';
import { queryRows } from '@/lib/db';
import { getCurrentMember, guardMember } from '@/lib/current-user';
import { summarizeRunItems } from '@/lib/run-utils';
import { isLocalMockMode, mockRuns } from '@/lib/mock-data';

function accuracy(matched: number, mismatched: number): number | null {
  const denom = matched + mismatched;
  if (denom <= 0) return null;
  return matched / denom;
}

// 结果汇总（按批次组织）：
// 先按「运行批次」分组（batch = coalesce(matrix_batch_id, run id)），
// 再在批次内按 Prompt / 模型逐条列出每个 run 的表现。
// 不做跨批次的总数聚合（概览卡片、全局指标等）。
export async function GET(request: Request) {
  const denied = await guardMember(request);
  if (denied) return denied;

  if (isLocalMockMode()) {
    const batches = new Map<string, any>();
    for (const run of mockRuns) {
      const item = {
        runId: run.id,
        promptId: run.prompt_id,
        promptName: run.prompt_name,
        groupName: null,
        versionName: run.version_name,
        model: run.model,
        status: run.status,
        createdBy: run.created_by,
        creatorName: run.creator_display_name,
        matched: run.matched_cases,
        mismatched: run.mismatched_cases,
        undecided: 3,
        unscorable: 0,
        judgeUnscorable: 0,
        noEvalTarget: 0,
        runFailed: run.parse_failed_cases + run.api_failed_cases,
        generatorApiFailed: 1,
        judgeApiFailed: 0,
        judgeEmptyOutput: 0,
        parseFailed: run.parse_failed_cases,
        actualCases: run.actual_run_cases,
        accuracy: run.matched_cases / (run.matched_cases + run.mismatched_cases),
        manualMatched: run.matched_cases,
        manualMismatched: run.mismatched_cases,
        manualAccuracy: run.matched_cases / (run.matched_cases + run.mismatched_cases),
        manualAdjustedPassRate: (run.matched_cases + 2) / (run.matched_cases + run.mismatched_cases + 2),
        manualAdjustedDecisive: run.actual_run_cases,
        isBaseline: run.is_baseline,
        startedAt: run.started_at,
        finishedAt: run.finished_at,
      };
      const b = batches.get(run.batch_key) || { batchKey: run.batch_key, name: null, datasetId: run.dataset_id, datasetName: run.dataset_name, startedAt: run.started_at, finishedAt: run.finished_at, promptCount: 0, modelCount: 0, runCount: 0, isPinned: run.batch_key === 'mock-batch-0274', runs: [] };
      b.runs.push(item); b.runCount = b.runs.length; b.promptCount = new Set(b.runs.map((x: any) => x.promptId)).size; b.modelCount = new Set(b.runs.map((x: any) => x.model)).size;
      batches.set(run.batch_key, b);
    }
    return NextResponse.json({ batches: Array.from(batches.values()) });
  }

  // 当前登录人：置顶（pins）是个人视图偏好，isPinned 只按「当前用户自己」的置顶计算，
  // 不同用户各自的置顶互不冲突、互不影响。
  const member = await getCurrentMember(request);

  const { searchParams } = new URL(request.url);
  const datasetId = searchParams.get('datasetId');
  const promptId = searchParams.get('promptId');
  const model = searchParams.get('model'); // 模型 ID
  const batchKey = searchParams.get('batchKey'); // 某一次运行/批次：matrix_batch_id 或单次 run id

  // 统一构建过滤条件。
  // 注：运行详情页的「单 case 临时重测」走 /api/runs/single-case-eval，不落库、
  // 不产生 evaluation_runs 记录，因此这里无需按 run_scope 过滤——
  // 所有已落库的 completed run（含工作台的单 case 运行）都应计入结果汇总。
  const params: string[] = [];
  // cancelled = 用户中途停止，已跑完的 case 仍有统计价值，一并纳入结果汇总
  // running = 运行中任务，也需要显示在结果汇总中
  const conditions: string[] = ["r.status in ('completed', 'cancelled', 'running')"];
  const add = (build: (i: number) => string, value: string) => {
    params.push(value);
    conditions.push(build(params.length));
  };
  if (datasetId) add((i) => `r.dataset_id = $${i}`, datasetId);
  if (promptId) add((i) => `r.prompt_id = $${i}`, promptId);
  if (model) add((i) => `r.model = $${i}`, model);
  if (batchKey) add((i) => `coalesce(r.matrix_batch_id, r.id) = $${i}`, batchKey);

  try {
    // 每个已完成 run 一行，带批次键、Prompt / 分组 / 模型 / 数据集信息
    const rows = await queryRows<Record<string, unknown>>(
      `select r.id,
              coalesce(r.matrix_batch_id, r.id) as batch_key,
              r.name,
              r.prompt_id,
              r.prompt_version_id,
              p.name as prompt_name,
              g.name as group_name,
              v.version_name,
              r.model,
              r.dataset_id,
              d.name as dataset_name,
              r.status,
              r.matched_cases,
              r.mismatched_cases,
              r.parse_failed_cases,
              r.api_failed_cases,
              r.actual_run_cases,
              r.created_by,
              m.display_name as creator_display_name,
              r.is_baseline,
              r.started_at,
              r.finished_at
       from jotl97ayswo1_evaluation_runs r
       join jotl97ayswo1_prompts p on p.id = r.prompt_id
       left join jotl97ayswo1_prompt_groups g on g.id = p.group_id
       left join jotl97ayswo1_prompt_versions v on v.id = r.prompt_version_id
       join jotl97ayswo1_datasets d on d.id = r.dataset_id
       left join jotl97ayswo1_members m on m.user_id = r.created_by
       where ${conditions.join(' and ')}
       order by r.started_at desc, r.id desc`,
      params
    );

    // 当前用户置顶的结果集（批次）：置顶对象是批次汇总卡片，不是单条 run。
    // 只查当前登录人自己的置顶（个人视图偏好，不同用户互不冲突）。
    const pinnedRows = member
      ? await queryRows<{ batch_key: string }>(
          `select batch_key from jotl97ayswo1_evaluation_batch_pins where user_id = $1`,
          [member.userId]
        )
      : [];
    const pinnedBatchKeys = new Set(pinnedRows.map((r) => String(r.batch_key)));

    // 判定分布不用 runs 表里存的存量计数，而是按当前解析口径从明细重算：
    // 解析器补词后（如「有问题/没问题」），历史 run 的评审输出能正确解析，存量计数会与之不一致。
    const runIds = rows.map((row) => String(row.id));
    const items = runIds.length
      ? await queryRows<Record<string, unknown>>(
          `select i.run_id, i.status, i.matched, i.judge_verdict, i.judge_output, i.manual_verdict, i.manual_comment,
                  i.generator_output, i.raw_model_output, i.error_message,
                  r.use_generator,
                  c.target_turn ->> 'original_text' as original_text
           from jotl97ayswo1_evaluation_run_items i
           join jotl97ayswo1_evaluation_runs r on r.id = i.run_id
           left join jotl97ayswo1_cases c on c.id = i.case_db_id
           where i.run_id = any($1::uuid[])`,
          [runIds]
        )
      : [];
    const itemsByRun = new Map<string, Record<string, unknown>[]>();
    for (const item of items) {
      const key = String(item.run_id);
      const bucket = itemsByRun.get(key);
      if (bucket) bucket.push(item);
      else itemsByRun.set(key, [item]);
    }

    type RunRow = {
      runId: string;
      promptId: string;
      promptVersionId: string | null;
      promptName: string;
      groupName: string | null;
      versionName: string | null;
      model: string;
      /** 运行人：优先姓名，回退登录名；历史 run 为空 */
      createdBy: string | null;
      creatorName: string | null;
      matched: number;
      mismatched: number;
      /** 无法判断（-1） */
      undecided: number;
      /** 无法评测（/）：评审判定无法评测 + 无可评对象（按评测标准无法评测，不是失败） */
      unscorable: number;
      /** `/` 中评审明确判定「不可评测」的数（正式结论，不是失败） */
      judgeUnscorable: number;
      /** `/` 中评判对象为空（生成模型无输出 / case 无原始回复）的数 */
      noEvalTarget: number;
      /** 运行失败（!）：模型调用失败 + 评审无输出 + 解析失败 */
      runFailed: number;
      /** `!` 中生成模型调用失败的数 */
      generatorApiFailed: number;
      /** `!` 中评测模型调用失败的数 */
      judgeApiFailed: number;
      /** `!` 中评审没有任何输出的数 */
      judgeEmptyOutput: number;
      /** `!` 中真正的解析失败（评审有输出但解析不出判定码） */
      parseFailed: number;
      actualCases: number;
      accuracy: number | null;
      manualMatched: number;
      manualMismatched: number;
      manualAccuracy: number | null;
      /** 人工核验后通过率：已核验用人工结论、未核验沿用 AI 判定，再按 1/(1+0) 计算 */
      manualAdjustedPassRate: number | null;
      /** 参与人工核验后通过率的 case 数（分母） */
      manualAdjustedDecisive: number;
      /** 批次基准运行：追加评测克隆它的生成数据与人工标注 */
      isBaseline: boolean;
      startedAt: string | null;
      finishedAt: string | null;
    };

    type Batch = {
      batchKey: string;
      name: string | null;
      datasetId: string;
      datasetName: string | null;
      startedAt: string | null;
      finishedAt: string | null;
      promptCount: number;
      modelCount: number;
      runCount: number;
      /** 当前登录用户是否置顶了该结果集（批次汇总卡片，个人偏好按用户隔离） */
      isPinned: boolean;
      runs: RunRow[];
    };

    const recency = (v: unknown): number => {
      if (!v) return 0;
      const t = new Date(String(v)).getTime();
      return Number.isNaN(t) ? 0 : t;
    };

    const map = new Map<string, Batch>();
    for (const row of rows) {
      const key = String(row.batch_key);
      let b = map.get(key);
      if (!b) {
        b = {
          batchKey: key,
          name: row.name ? String(row.name) : null,
          datasetId: String(row.dataset_id),
          datasetName: (row.dataset_name as string) || null,
          startedAt: null,
          finishedAt: null,
          promptCount: 0,
          modelCount: 0,
          runCount: 0,
          isPinned: false,
          runs: [],
        };
        map.set(key, b);
      }
      const stats = summarizeRunItems(itemsByRun.get(String(row.id)) || []);
      b.runs.push({
        runId: String(row.id),
        promptId: String(row.prompt_id),
        promptVersionId: row.prompt_version_id ? String(row.prompt_version_id) : null,
        promptName: (row.prompt_name as string) || '未命名 Prompt',
        groupName: (row.group_name as string) || null,
        versionName: (row.version_name as string) || null,
        model: row.model as string,
        createdBy: row.created_by ? String(row.created_by) : null,
        creatorName: (row.creator_display_name as string | null) || null,
        matched: stats.matchedCases,
        mismatched: stats.mismatchedCases,
        undecided: stats.undecidedCases,
        unscorable: stats.unscorableCases,
        judgeUnscorable: stats.judgeUnscorableCases,
        noEvalTarget: stats.noEvalTargetCases,
        runFailed: stats.runFailedCases,
        generatorApiFailed: stats.generatorApiFailedCases,
        judgeApiFailed: stats.judgeApiFailedCases,
        judgeEmptyOutput: stats.judgeEmptyOutputCases,
        parseFailed: stats.parseFailedCases,
        actualCases: stats.actualCases,
        accuracy: accuracy(stats.matchedCases, stats.mismatchedCases),
        manualMatched: stats.manualMatchedCases,
        manualMismatched: stats.manualMismatchedCases,
        manualAccuracy: stats.manualAccuracy,
        manualAdjustedPassRate: stats.manualAdjustedPassRate,
        manualAdjustedDecisive: stats.manualAdjustedDecisiveCases,
        isBaseline: row.is_baseline === true,
        startedAt: row.started_at ? String(row.started_at) : null,
        finishedAt: row.finished_at ? String(row.finished_at) : null,
      });
    }

    // 计算每个批次的元信息，批次内 run 按 Prompt 名 + 模型排序
    const batches = Array.from(map.values()).map((b) => {
      // 矩阵的 Prompt 组合按 Prompt 单元 + 版本统计；无版本 run 以 Prompt 单元作为 fallback。
      const promptKeys = new Set(b.runs.map((r) => JSON.stringify([r.promptId, r.promptVersionId])));
      const modelKeys = new Set(b.runs.map((r) => r.model));
      b.promptCount = promptKeys.size;
      b.modelCount = modelKeys.size;
      b.runCount = b.runs.length;
      b.startedAt = b.runs.reduce<string | null>((min, r) => (min === null || recency(r.startedAt) < recency(min) ? r.startedAt : min), null);
      b.finishedAt = b.runs.reduce<string | null>((max, r) => (max === null || recency(r.finishedAt) > recency(max) ? r.finishedAt : max), null);
      // 当前用户是否置顶了该结果集（批次卡片）；置顶的批次由前端排到最前
      b.isPinned = pinnedBatchKeys.has(b.batchKey);
      return b;
    });

    // 批次按最近运行时间倒序（最新的批次排最上面）；当前用户置顶的结果集永远排最前
    batches.sort((a, b) => {
      const pa = a.isPinned ? 0 : 1;
      const pb = b.isPinned ? 0 : 1;
      if (pa !== pb) return pa - pb;
      return recency(b.startedAt) - recency(a.startedAt);
    });

    return NextResponse.json({ batches });
  } catch (error) {
    console.error('[api/analytics] GET failed:', error);
    return NextResponse.json(
      { error: error instanceof Error ? error.message : '加载结果汇总失败' },
      { status: 500 }
    );
  }
}
