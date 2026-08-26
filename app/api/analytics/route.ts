import { NextResponse } from 'next/server';
import { queryRows } from '@/lib/db';
import { guardMember } from '@/lib/current-user';

function accuracy(matched: number, mismatched: number): number | null {
  const denom = matched + mismatched;
  if (denom <= 0) return null;
  return matched / denom;
}

// 结果汇总（按批次组织）：
// 先按「运行批次」分组（batch = coalesce(matrix_batch_id, run id)），
// 再在批次内按 Prompt / 模型逐条列出每个 run 的表现。
// 不做跨批次的总数聚合（概览卡片、全局混淆矩阵等）。
export async function GET(request: Request) {
  const denied = await guardMember(request);
  if (denied) return denied;

  const { searchParams } = new URL(request.url);
  const datasetId = searchParams.get('datasetId');
  const promptId = searchParams.get('promptId');
  const model = searchParams.get('model'); // 形如 "claude:xxx" 的 provider:model 组合
  const batchKey = searchParams.get('batchKey'); // 某一次运行/批次：matrix_batch_id 或单次 run id

  // 统一构建过滤条件
  // 注意：run_scope = 'single' 是「case 结果列表」里针对单个 case 的即时重测，
  // 结果只在 case 详情内联展示，不计入结果汇总。这里显式排除。
  const params: string[] = [];
  const conditions: string[] = ["r.status = 'completed'", "r.run_scope <> 'single'"];
  const add = (build: (i: number) => string, value: string) => {
    params.push(value);
    conditions.push(build(params.length));
  };
  if (datasetId) add((i) => `r.dataset_id = $${i}`, datasetId);
  if (promptId) add((i) => `r.prompt_id = $${i}`, promptId);
  if (model) add((i) => `(r.provider || ':' || r.model) = $${i}`, model);
  if (batchKey) add((i) => `coalesce(r.matrix_batch_id, r.id) = $${i}`, batchKey);

  try {
    // 每个已完成 run 一行，带批次键、Prompt / 分组 / 模型 / 数据集信息
    const rows = await queryRows<Record<string, unknown>>(
      `select r.id,
              coalesce(r.matrix_batch_id, r.id) as batch_key,
              r.prompt_id,
              p.name as prompt_name,
              g.name as group_name,
              r.provider,
              r.model,
              r.dataset_id,
              d.name as dataset_name,
              r.matched_cases,
              r.mismatched_cases,
              r.parse_failed_cases,
              r.api_failed_cases,
              r.actual_run_cases,
              r.started_at,
              r.finished_at
       from jotl97ayswo1_evaluation_runs r
       join jotl97ayswo1_prompts p on p.id = r.prompt_id
       left join jotl97ayswo1_prompt_groups g on g.id = p.group_id
       join jotl97ayswo1_datasets d on d.id = r.dataset_id
       where ${conditions.join(' and ')}
       order by r.started_at desc, r.id desc`,
      params
    );

    // 逐 run 统计混淆矩阵单元格（仅统计已完成、且期望/预测都是 good/bad 的明细）
    const matrixRows = await queryRows<Record<string, unknown>>(
      `select i.run_id,
              i.expected_label,
              i.predicted_label,
              count(*)::int as cnt
       from jotl97ayswo1_evaluation_run_items i
       join jotl97ayswo1_evaluation_runs r on r.id = i.run_id
       where ${conditions.join(' and ')}
         and i.status = 'completed'
         and i.expected_label in ('goodcase', 'badcase')
         and i.predicted_label in ('goodcase', 'badcase')
       group by i.run_id, i.expected_label, i.predicted_label`,
      params
    );

    const confusionByRun = new Map<string, { tp: number; fn: number; fp: number; tn: number }>();
    for (const m of matrixRows) {
      const runId = String(m.run_id);
      let cell = confusionByRun.get(runId);
      if (!cell) {
        cell = { tp: 0, fn: 0, fp: 0, tn: 0 };
        confusionByRun.set(runId, cell);
      }
      const expected = m.expected_label as string;
      const predicted = m.predicted_label as string;
      const cnt = Number(m.cnt);
      if (expected === 'goodcase' && predicted === 'goodcase') cell.tp += cnt;
      else if (expected === 'goodcase' && predicted === 'badcase') cell.fn += cnt;
      else if (expected === 'badcase' && predicted === 'goodcase') cell.fp += cnt;
      else if (expected === 'badcase' && predicted === 'badcase') cell.tn += cnt;
    }

    // 二分类混淆矩阵：以 goodcase 为正类。
    // tp=期望 good 且预测 good；fn=期望 good 预测 bad；fp=期望 bad 预测 good；tn=期望 bad 且预测 bad。
    type ConfusionMatrix = { tp: number; fn: number; fp: number; tn: number };

    type RunRow = {
      runId: string;
      promptId: string;
      promptName: string;
      groupName: string | null;
      provider: string;
      model: string;
      matched: number;
      mismatched: number;
      parseFailed: number;
      apiFailed: number;
      actualCases: number;
      accuracy: number | null;
      confusion: ConfusionMatrix;
      startedAt: string | null;
      finishedAt: string | null;
    };

    type Batch = {
      batchKey: string;
      datasetId: string;
      datasetName: string | null;
      startedAt: string | null;
      finishedAt: string | null;
      promptCount: number;
      modelCount: number;
      runCount: number;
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
          datasetId: String(row.dataset_id),
          datasetName: (row.dataset_name as string) || null,
          startedAt: null,
          finishedAt: null,
          promptCount: 0,
          modelCount: 0,
          runCount: 0,
          runs: [],
        };
        map.set(key, b);
      }
      b.runs.push({
        runId: String(row.id),
        promptId: String(row.prompt_id),
        promptName: (row.prompt_name as string) || '未命名 Prompt',
        groupName: (row.group_name as string) || null,
        provider: row.provider as string,
        model: row.model as string,
        matched: Number(row.matched_cases),
        mismatched: Number(row.mismatched_cases),
        parseFailed: Number(row.parse_failed_cases),
        apiFailed: Number(row.api_failed_cases),
        actualCases: Number(row.actual_run_cases),
        accuracy: accuracy(Number(row.matched_cases), Number(row.mismatched_cases)),
        confusion: confusionByRun.get(String(row.id)) || { tp: 0, fn: 0, fp: 0, tn: 0 },
        startedAt: row.started_at ? String(row.started_at) : null,
        finishedAt: row.finished_at ? String(row.finished_at) : null,
      });
    }

    // 计算每个批次的元信息，批次内 run 按 Prompt 名 + 模型排序
    const batches = Array.from(map.values()).map((b) => {
      const promptIds = new Set(b.runs.map((r) => r.promptId));
      const modelKeys = new Set(b.runs.map((r) => `${r.provider}:${r.model}`));
      b.promptCount = promptIds.size;
      b.modelCount = modelKeys.size;
      b.runCount = b.runs.length;
      b.startedAt = b.runs.reduce<string | null>((min, r) => (min === null || recency(r.startedAt) < recency(min) ? r.startedAt : min), null);
      b.finishedAt = b.runs.reduce<string | null>((max, r) => (max === null || recency(r.finishedAt) > recency(max) ? r.finishedAt : max), null);
      return b;
    });

    // 批次按最近运行时间倒序（最新的批次排最上面）
    batches.sort((a, b) => recency(b.startedAt) - recency(a.startedAt));

    return NextResponse.json({ batches });
  } catch (error) {
    console.error('[api/analytics] GET failed:', error);
    return NextResponse.json(
      { error: error instanceof Error ? error.message : '加载结果汇总失败' },
      { status: 500 }
    );
  }
}
