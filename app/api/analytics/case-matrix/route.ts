import { NextResponse } from 'next/server';
import { queryRows } from '@/lib/db';
import { guardMember } from '@/lib/current-user';
import { resolveItemVerdict, resolveItemAiVerdict } from '@/lib/run-utils';
import { coerceVerdictCode, type RunFailedReason, type UnscorableReason, type VerdictCode } from '@/lib/verdict';

/**
 * 结果汇总 · 按 Case 视图（单 case × 多维度）
 *
 * 与 /api/analytics（按 run 聚合）互补：这里把「一个 case 在各个维度（Prompt / 版本）上的判定结果」
 * 横向铺开，回答的是「这个 case 在哪些维度上有问题」，而不是「这个维度下多少 case 有问题」。
 *
 * 维度定义：一个 run = 一个维度组合（Prompt 名 + 版本 + 评测模型）。同一 case 在每个 run 里最多一条明细。
 * 参数：batchKey（可选，缺省取最近一个已完成的批次）
 */

type DimensionMeta = {
  key: string;
  runId: string;
  promptName: string;
  versionName: string | null;
  model: string;
  /** 该维度在本批次内的序号（用于表头紧凑展示） */
  index: number;
  /** 该维度覆盖的 case 数（不是所有 case 都一定跑过这个维度） */
  coverage: number;
  passed: number;
  failed: number;
  /** 无法判断（-1） */
  undecided: number;
  /** 无法评测（/） */
  unscorable: number;
  /** 运行失败（!） */
  runFailed: number;
};

type CaseCell = {
  runId: string;
  /** 五态判定码：1 没问题 / 0 有问题 / -1 无法判断 / / 无法评测 / ! 运行失败 */
  verdict: VerdictCode;
  /** 判定为 `/` 时的原因：judge 评审判定无法评测 / no_eval_target 无可评对象 */
  unscorableReason: UnscorableReason | null;
  /** 判定为 `!` 时的原因：generator_api_failed / judge_api_failed 调用失败 / judge_empty_output 评审无输出 / parse_failed 解析失败 */
  runFailedReason: RunFailedReason | null;
  status: string;
  judgeScore: number | null;
  judgeReason: string | null;
  /** 评审原始输出（结构化原因解析不到时兜底展示） */
  judgeOutput: string | null;
  latencyMs: number | null;
  errorMessage: string | null;
  /** 人工核验判定码（如有） */
  manualVerdictCode?: VerdictCode | null;
};

type CaseRow = {
  caseId: string;
  /** case 自身标注的问题类型（来自数据集标注，不是评测结论） */
  problemTypes: string[];
  severity: string | null;
  labelComment: string | null;
  /** 通过的维度数 / 判定的维度数 */
  passed: number;
  failed: number;
  undecided: number;
  unscorable: number;
  runFailed: number;
  /** 全维度是否都通过（true = 无问题） */
  allPassed: boolean;
  /** caseId → 维度 runId → cell */
  cells: Record<string, CaseCell>;
};

type MatrixResponse = {
  batchKey: string | null;
  datasetId: string | null;
  datasetName: string | null;
  startedAt: string | null;
  finishedAt: string | null;
  dimensions: DimensionMeta[];
  cases: CaseRow[];
  summary: {
    /** case 总数 */
    caseCount: number;
    /** 维度（run）总数 */
    dimensionCount: number;
    /** 所有跑过的维度都没问题的 case 数 */
    cleanCases: number;
    /** 至少一个维度有问题的 case 数 */
    problemCases: number;
    /** 其中「有问题」里全部是确定不通过（无异常）的 case 数 */
    failedCases: number;
    /** 其中「有问题」里包含无法判断 / 无法评测的 case 数 */
    abnormalCases: number;
    /** 判定格总数 = Σ 每个 case 实际跑过的维度数 */
    totalCells: number;
    passCells: number;
    failCells: number;
    /** 无法判断（-1）的判定格数 */
    undecidedCells: number;
    /** 无法评测（/）的判定格数 */
    unscorableCells: number;
    /** 运行失败（!）的判定格数 */
    runFailedCells: number;
    /** case 级通过率 = cleanCases / caseCount（0~1，无数据为 null） */
    casePassRate: number | null;
    /** 判定格级通过率 = passCells / 有效判定格数（不含无法判断 / 无法评测） */
    cellPassRate: number | null;
  };
};

function toIso(value: unknown): string | null {
  return value ? String(value) : null;
}

export async function GET(request: Request) {
  const denied = await guardMember(request);
  if (denied) return denied;

  const { searchParams } = new URL(request.url);
  const datasetId = searchParams.get('datasetId');
  const promptId = searchParams.get('promptId');
  const model = searchParams.get('model');
  const requestedBatch = searchParams.get('batchKey');

  const params: unknown[] = [];
  // cancelled = 用户中途停止，已跑完的 case 仍有统计价值，一并纳入
  const conditions: string[] = ["r.status in ('completed', 'cancelled')"];
  if (datasetId) {
    params.push(datasetId);
    conditions.push(`r.dataset_id = $${params.length}`);
  }
  if (promptId) {
    params.push(promptId);
    conditions.push(`r.prompt_id = $${params.length}`);
  }
  if (model) {
    params.push(model);
    conditions.push(`r.model = $${params.length}`);
  }
  if (requestedBatch) {
    params.push(requestedBatch);
    conditions.push(`coalesce(r.matrix_batch_id, r.id) = $${params.length}`);
  }

  try {
    // 1) 定位批次：显式 batchKey 优先；否则取最近一个已完成批次
    let batchKey = requestedBatch;
    if (!batchKey) {
      const latest = await queryRows<Record<string, unknown>>(
        `select coalesce(r.matrix_batch_id, r.id) as batch_key
         from jotl97ayswo1_evaluation_runs r
         where ${conditions.join(' and ')}
         order by r.started_at desc, r.id desc
         limit 1`,
        params
      );
      batchKey = latest[0] ? String(latest[0].batch_key) : null;
    }
    if (!batchKey) {
      const empty: MatrixResponse = {
        batchKey: null,
        datasetId: datasetId || null,
        datasetName: null,
        startedAt: null,
        finishedAt: null,
        dimensions: [],
        cases: [],
        summary: {
          caseCount: 0,
          dimensionCount: 0,
          cleanCases: 0,
          problemCases: 0,
          failedCases: 0,
          abnormalCases: 0,
          totalCells: 0,
          passCells: 0,
          failCells: 0,
          undecidedCells: 0,
          unscorableCells: 0,
          runFailedCells: 0,
          casePassRate: null,
          cellPassRate: null,
        },
      };
      return NextResponse.json(empty);
    }

    // 2) 拉批次内全部 run 明细（run = 一个维度）
    //    promptId / model 与结果汇总页的筛选项保持一致：只在筛选后仍有数据的维度列
    const detailParams: unknown[] = [batchKey];
    const detailConditions: string[] = ['coalesce(r.matrix_batch_id, r.id) = $1::uuid'];
    if (promptId) {
      detailParams.push(promptId);
      detailConditions.push(`r.prompt_id = $${detailParams.length}`);
    }
    if (model) {
      detailParams.push(model);
      detailConditions.push(`r.model = $${detailParams.length}`);
    }
    const rows = await queryRows<Record<string, unknown>>(
      `select coalesce(r.matrix_batch_id, r.id) as batch_key,
              r.id as run_id,
              p.name as prompt_name,
              v.version_name,
              r.model,
              r.dataset_id,
              d.name as dataset_name,
              r.started_at,
              r.finished_at,
              i.case_id,
              i.status,
              i.status as item_status,
              i.matched,
              i.judge_verdict,
              i.judge_output, i.manual_verdict, i.manual_comment,
              i.generator_output,
              i.raw_model_output,
              i.judge_score,
              i.latency_ms,
              i.error_message,
              r.use_generator,
              c.target_turn ->> 'original_text' as original_text,
              c.problem_types,
              c.severity,
              c.label_comment
       from jotl97ayswo1_evaluation_run_items i
       join jotl97ayswo1_evaluation_runs r on r.id = i.run_id
       join jotl97ayswo1_prompts p on p.id = r.prompt_id
       left join jotl97ayswo1_prompt_versions v on v.id = r.prompt_version_id
       join jotl97ayswo1_datasets d on d.id = r.dataset_id
       left join jotl97ayswo1_cases c on c.id = i.case_db_id
       where ${detailConditions.join(' and ')}
       order by p.name asc, v.version_name asc, r.model asc, i.case_id asc`,
      detailParams
    );

    // 3) 维度清单（按 Prompt 名 / 版本 / 模型去重，稳定排序）
    const dimensionMap = new Map<string, DimensionMeta>();
    for (const row of rows) {
      const runId = String(row.run_id);
      if (dimensionMap.has(runId)) continue;
      dimensionMap.set(runId, {
        key: runId,
        runId,
        promptName: (row.prompt_name as string) || '未命名 Prompt',
        versionName: row.version_name ? String(row.version_name) : null,
        model: String(row.model || '-'),
        index: dimensionMap.size + 1,
        coverage: 0,
        passed: 0,
        failed: 0,
        undecided: 0,
        unscorable: 0,
        runFailed: 0,
      });
    }
    const dimensions = Array.from(dimensionMap.values());

    // 4) 按 case 归集：一个 case 在每个维度上一条判定
    const caseMap = new Map<string, CaseRow>();
    let datasetIdResolved: string | null = null;
    let datasetName: string | null = null;
    let startedAt: string | null = null;
    let finishedAt: string | null = null;

    for (const row of rows) {
      datasetIdResolved = datasetIdResolved || (row.dataset_id ? String(row.dataset_id) : null);
      datasetName = datasetName || ((row.dataset_name as string) || null);
      const s = toIso(row.started_at);
      const f = toIso(row.finished_at);
      if (s && (!startedAt || s < startedAt)) startedAt = s;
      if (f && (!finishedAt || f > finishedAt)) finishedAt = f;

      const caseId = String(row.case_id);
      const status = String(row.item_status || '');
      // 停止运行后未执行的 case：该维度没有结果，整行跳过（连 case 行也不要新建），
      // 否则停止后的批次会冒出一堆没有任何判定的 case。
      if (status === 'skipped') continue;

      let entry = caseMap.get(caseId);
      if (!entry) {
        entry = {
          caseId,
          problemTypes: Array.isArray(row.problem_types) ? (row.problem_types as unknown[]).map(String) : [],
          severity: row.severity ? String(row.severity) : null,
          labelComment: row.label_comment ? String(row.label_comment) : null,
          passed: 0,
          failed: 0,
          undecided: 0,
          unscorable: 0,
          runFailed: 0,
          allPassed: true,
          cells: {},
        };
        caseMap.set(caseId, entry);
      }

      // 判定口径与运行详情页一致（基于 AI 评测的原始判定）：
      // 优先用当前解析器重新解析评审输出，未给出结论时才回退入库结果。
      // 注意：此处必须使用 resolveItemAiVerdict 以保持模型本身的通过/拒绝不被人工核验所覆盖。
      const resolved = resolveItemAiVerdict(row);
      const judgeOutput = resolved.judgeOutput || '';
      const judgeVerdict = resolved.judgeVerdict;
      const verdict: VerdictCode = resolved.code;
      const manualVerdictCode = row.manual_verdict !== null && row.manual_verdict !== undefined
        ? coerceVerdictCode(row.manual_verdict)
        : null;

      entry.cells[String(row.run_id)] = {
        runId: String(row.run_id),
        verdict,
        unscorableReason: resolved.unscorableReason,
        runFailedReason: resolved.runFailedReason,
        status,
        // 与运行详情页同一口径：入库分数为 null 时用当前解析器补出分数（历史数据也能显示分）
        judgeScore:
          row.judge_score === null || row.judge_score === undefined
            ? (judgeVerdict?.score ?? null)
            : Number(row.judge_score),
        judgeReason: judgeVerdict ? judgeVerdict.reason : null,
        judgeOutput: judgeOutput || null,
        latencyMs: row.latency_ms === null || row.latency_ms === undefined ? null : Number(row.latency_ms),
        errorMessage: row.error_message ? String(row.error_message) : null,
        manualVerdictCode,
      };

      if (verdict === '1') entry.passed += 1;
      else if (verdict === '0') entry.failed += 1;
      else if (verdict === '-1') entry.undecided += 1;
      else if (verdict === '/') entry.unscorable += 1;
      else entry.runFailed += 1;

      // 维度侧统计：每个维度跑到多少 case、其中五态各多少
      const dimStat = dimensionMap.get(String(row.run_id));
      if (dimStat) {
        dimStat.coverage += 1;
        if (verdict === '1') dimStat.passed += 1;
        else if (verdict === '0') dimStat.failed += 1;
        else if (verdict === '-1') dimStat.undecided += 1;
        else if (verdict === '/') dimStat.unscorable += 1;
        else dimStat.runFailed += 1;
      }
    }

    const cases = Array.from(caseMap.values())
      .map((entry) => ({ ...entry, allPassed: entry.failed === 0 && entry.undecided === 0 && entry.unscorable === 0 && entry.runFailed === 0 }))
      .sort((a, b) => {
        // 有问题的 case 排前面；问题维度多的更靠前；再按 caseId 自然序
        const aProblems = a.failed + a.undecided + a.unscorable + a.runFailed;
        const bProblems = b.failed + b.undecided + b.unscorable + b.runFailed;
        if (aProblems !== bProblems) return bProblems - aProblems;
        return a.caseId.localeCompare(b.caseId, 'zh-CN', { numeric: true });
      });

    const payload: MatrixResponse = {
      batchKey,
      datasetId: datasetIdResolved,
      datasetName,
      startedAt,
      finishedAt,
      dimensions,
      cases,
      summary: (() => {
        const cleanCases = cases.filter((item) => item.allPassed).length;
        const problemList = cases.filter((item) => !item.allPassed);
        // 纯「有问题」（0）且没有无法判断 / 无法评测 / 运行失败的 case
        const failedCases = problemList.filter((item) => item.undecided === 0 && item.unscorable === 0 && item.runFailed === 0).length;
        const abnormalCases = problemList.length - failedCases;
        const passCells = cases.reduce((sum, item) => sum + item.passed, 0);
        const failCells = cases.reduce((sum, item) => sum + item.failed, 0);
        const undecidedCells = cases.reduce((sum, item) => sum + item.undecided, 0);
        const unscorableCells = cases.reduce((sum, item) => sum + item.unscorable, 0);
        const runFailedCells = cases.reduce((sum, item) => sum + item.runFailed, 0);
        const totalCells = passCells + failCells + undecidedCells + unscorableCells + runFailedCells;
        const decisiveCells = passCells + failCells;
        return {
          caseCount: cases.length,
          dimensionCount: dimensions.length,
          cleanCases,
          problemCases: problemList.length,
          failedCases,
          abnormalCases,
          totalCells,
          passCells,
          failCells,
          undecidedCells,
          unscorableCells,
          runFailedCells,
          casePassRate: cases.length > 0 ? cleanCases / cases.length : null,
          cellPassRate: decisiveCells > 0 ? passCells / decisiveCells : null,
        };
      })(),
    };
    return NextResponse.json(payload);
  } catch (error) {
    console.error('[api/analytics/case-matrix] GET failed:', error);
    return NextResponse.json(
      { error: error instanceof Error ? error.message : '加载按 Case 结果失败' },
      { status: 500 }
    );
  }
}
