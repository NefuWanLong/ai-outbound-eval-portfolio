import { NextResponse } from 'next/server';
import { queryRows } from '@/lib/db';

function accuracy(matched: number, mismatched: number): number | null {
  const denom = matched + mismatched;
  if (denom <= 0) return null;
  return matched / denom;
}

export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  const datasetId = searchParams.get('datasetId');
  const params: string[] = [];
  const runWhere = datasetId ? 'where r.dataset_id = $1' : '';
  if (datasetId) params.push(datasetId);

  try {
    // 概览指标：只统计已完成的 run
    const [overview] = await queryRows<Record<string, unknown>>(
      `select
         count(*)::int as total_runs,
         count(distinct r.prompt_id)::int as prompt_count,
         count(distinct (r.provider || ':' || r.model))::int as model_count,
         count(distinct r.dataset_id)::int as dataset_count,
         coalesce(sum(r.matched_cases), 0)::int as matched,
         coalesce(sum(r.mismatched_cases), 0)::int as mismatched,
         coalesce(sum(r.parse_failed_cases), 0)::int as parse_failed,
         coalesce(sum(r.api_failed_cases), 0)::int as api_failed,
         coalesce(sum(r.actual_run_cases), 0)::int as actual_cases
       from jotl97ayswo1_evaluation_runs r
       ${runWhere ? runWhere + " and r.status = 'completed'" : "where r.status = 'completed'"}`,
      params
    );

    // 按 Prompt 维度汇总
    const promptRows = await queryRows<Record<string, unknown>>(
      `select r.prompt_id,
              p.name as prompt_name,
              g.name as group_name,
              count(*)::int as run_count,
              count(distinct (r.provider || ':' || r.model))::int as model_count,
              coalesce(sum(r.matched_cases), 0)::int as matched,
              coalesce(sum(r.mismatched_cases), 0)::int as mismatched,
              coalesce(sum(r.parse_failed_cases), 0)::int as parse_failed,
              coalesce(sum(r.api_failed_cases), 0)::int as api_failed,
              max(r.finished_at) as last_run_at
       from jotl97ayswo1_evaluation_runs r
       join jotl97ayswo1_prompts p on p.id = r.prompt_id
       left join jotl97ayswo1_prompt_groups g on g.id = p.group_id
       ${runWhere ? runWhere + " and r.status = 'completed'" : "where r.status = 'completed'"}
       group by r.prompt_id, p.name, g.name`,
      params
    );

    // 按模型维度汇总
    const modelRows = await queryRows<Record<string, unknown>>(
      `select r.provider,
              r.model,
              count(*)::int as run_count,
              count(distinct r.prompt_id)::int as prompt_count,
              coalesce(sum(r.matched_cases), 0)::int as matched,
              coalesce(sum(r.mismatched_cases), 0)::int as mismatched,
              coalesce(sum(r.parse_failed_cases), 0)::int as parse_failed,
              coalesce(sum(r.api_failed_cases), 0)::int as api_failed,
              max(r.finished_at) as last_run_at
       from jotl97ayswo1_evaluation_runs r
       ${runWhere ? runWhere + " and r.status = 'completed'" : "where r.status = 'completed'"}
       group by r.provider, r.model`,
      params
    );

    // 按 Prompt × 模型 维度汇总（同一 prompt 在不同模型上的效果）
    const promptModelRows = await queryRows<Record<string, unknown>>(
      `select r.prompt_id,
              p.name as prompt_name,
              g.name as group_name,
              r.provider,
              r.model,
              count(*)::int as run_count,
              coalesce(sum(r.matched_cases), 0)::int as matched,
              coalesce(sum(r.mismatched_cases), 0)::int as mismatched,
              coalesce(sum(r.parse_failed_cases), 0)::int as parse_failed,
              coalesce(sum(r.api_failed_cases), 0)::int as api_failed,
              max(r.finished_at) as last_run_at
       from jotl97ayswo1_evaluation_runs r
       join jotl97ayswo1_prompts p on p.id = r.prompt_id
       left join jotl97ayswo1_prompt_groups g on g.id = p.group_id
       ${runWhere ? runWhere + " and r.status = 'completed'" : "where r.status = 'completed'"}
       group by r.prompt_id, p.name, g.name, r.provider, r.model`,
      params
    );

    // 按 case 维度分析（跨所有 run 的表现）
    const itemWhere = datasetId ? 'where r.dataset_id = $1' : '';
    const caseRows = await queryRows<Record<string, unknown>>(
      `select i.case_id,
              max(i.expected_label) as expected_label,
              max(c.csv_case_category_raw) as category,
              count(*) filter (where i.status = 'completed')::int as scored,
              count(*) filter (where i.matched is true and i.status = 'completed')::int as matched,
              count(*) filter (where i.matched is false and i.status = 'completed')::int as mismatched,
              count(*) filter (where i.status = 'parse_failed')::int as parse_failed,
              count(*) filter (where i.status = 'failed')::int as api_failed,
              count(*)::int as attempts
       from jotl97ayswo1_evaluation_run_items i
       join jotl97ayswo1_evaluation_runs r on r.id = i.run_id
       left join jotl97ayswo1_cases c on c.case_id = i.case_id and c.dataset_id = r.dataset_id
       ${itemWhere}
       group by i.case_id`,
      params
    );

    const prompts = promptRows.map((row) => ({
      promptId: String(row.prompt_id),
      promptName: (row.prompt_name as string) || '未命名 Prompt',
      groupName: (row.group_name as string) || null,
      runCount: Number(row.run_count),
      modelCount: Number(row.model_count),
      matched: Number(row.matched),
      mismatched: Number(row.mismatched),
      parseFailed: Number(row.parse_failed),
      apiFailed: Number(row.api_failed),
      accuracy: accuracy(Number(row.matched), Number(row.mismatched)),
      lastRunAt: row.last_run_at,
    }));
    prompts.sort((a, b) => {
      const av = a.accuracy ?? -1;
      const bv = b.accuracy ?? -1;
      if (bv !== av) return bv - av;
      return b.runCount - a.runCount;
    });

    const models = modelRows.map((row) => ({
      provider: row.provider as string,
      model: row.model as string,
      runCount: Number(row.run_count),
      promptCount: Number(row.prompt_count),
      matched: Number(row.matched),
      mismatched: Number(row.mismatched),
      parseFailed: Number(row.parse_failed),
      apiFailed: Number(row.api_failed),
      accuracy: accuracy(Number(row.matched), Number(row.mismatched)),
      lastRunAt: row.last_run_at,
    }));
    models.sort((a, b) => {
      const av = a.accuracy ?? -1;
      const bv = b.accuracy ?? -1;
      if (bv !== av) return bv - av;
      return b.runCount - a.runCount;
    });

    const promptModels = promptModelRows.map((row) => ({
      promptId: String(row.prompt_id),
      promptName: (row.prompt_name as string) || '未命名 Prompt',
      groupName: (row.group_name as string) || null,
      provider: row.provider as string,
      model: row.model as string,
      runCount: Number(row.run_count),
      matched: Number(row.matched),
      mismatched: Number(row.mismatched),
      parseFailed: Number(row.parse_failed),
      apiFailed: Number(row.api_failed),
      accuracy: accuracy(Number(row.matched), Number(row.mismatched)),
      lastRunAt: row.last_run_at,
    }));
    promptModels.sort((a, b) => {
      // 先按 prompt 名分组稳定，再按准确率降序
      if (a.promptId !== b.promptId) {
        return a.promptName.localeCompare(b.promptName);
      }
      const av = a.accuracy ?? -1;
      const bv = b.accuracy ?? -1;
      if (bv !== av) return bv - av;
      return b.runCount - a.runCount;
    });

    const cases = caseRows.map((row) => ({
      caseId: row.case_id as string,
      expectedLabel: (row.expected_label as string) || null,
      category: (row.category as string) || null,
      scored: Number(row.scored),
      matched: Number(row.matched),
      mismatched: Number(row.mismatched),
      parseFailed: Number(row.parse_failed),
      apiFailed: Number(row.api_failed),
      attempts: Number(row.attempts),
      accuracy: accuracy(Number(row.matched), Number(row.mismatched)),
    }));
    // 命中率低的、错得多的 case 排在前面，便于排查
    cases.sort((a, b) => {
      const av = a.accuracy ?? 2; // null(无评分) 排最后
      const bv = b.accuracy ?? 2;
      if (av !== bv) return av - bv;
      return b.mismatched - a.mismatched;
    });

    return NextResponse.json({
      overview: {
        totalRuns: Number(overview?.total_runs || 0),
        promptCount: Number(overview?.prompt_count || 0),
        modelCount: Number(overview?.model_count || 0),
        datasetCount: Number(overview?.dataset_count || 0),
        matched: Number(overview?.matched || 0),
        mismatched: Number(overview?.mismatched || 0),
        parseFailed: Number(overview?.parse_failed || 0),
        apiFailed: Number(overview?.api_failed || 0),
        actualCases: Number(overview?.actual_cases || 0),
        accuracy: accuracy(Number(overview?.matched || 0), Number(overview?.mismatched || 0)),
      },
      prompts,
      promptModels,
      models,
      cases,
    });
  } catch (error) {
    console.error('[api/analytics] GET failed:', error);
    return NextResponse.json(
      { error: error instanceof Error ? error.message : '加载结果汇总失败' },
      { status: 500 }
    );
  }
}
