import { NextResponse } from 'next/server';
import { queryOne } from '@/lib/db';
import { refreshRunCounts, mapRunItem } from '@/lib/run-utils';
import { guardAdmin } from '@/lib/current-user';

/**
 * 重新运行单个case，覆盖原有结果
 */
export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string; caseId: string }> }
) {
  try {
    const denied = await guardAdmin(request);
    if (denied) return denied;

    const { id: runId, caseId } = await params;

    // 判断caseId是UUID格式(对应case_db_id)还是普通文本(对应case_id)
    const uuidRegex = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
    const isUuid = uuidRegex.test(caseId);

    // 查询run的基本信息
    const run = await queryOne<Record<string, unknown>>(
      `select * from jotl97ayswo1_evaluation_runs where id = $1`,
      [runId]
    );
    if (!run) return NextResponse.json({ error: 'Run not found' }, { status: 404 });

    // 查询case的运行记录
    const item = await queryOne<Record<string, unknown>>(
      isUuid
        ? `select i.*, c.dataset_id, c.sample_id as case_id from jotl97ayswo1_evaluation_run_items i
        left join jotl97ayswo1_cases c on c.id = i.case_db_id
        where i.run_id = $1 and i.case_db_id = $2 limit 1`
        : `select i.*, c.dataset_id, c.sample_id as case_id from jotl97ayswo1_evaluation_run_items i
        left join jotl97ayswo1_cases c on c.id = i.case_db_id
        where i.run_id = $1 and i.case_id = $2 limit 1`,
      [runId, caseId]
    );
    if (!item) return NextResponse.json({ error: '该 run 下没有这个 case 的明细' }, { status: 404 });

    // 第一步：调用single-case-eval重新运行
    const evalResponse = await fetch(new URL('/api/runs/single-case-eval', request.url), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        datasetId: run.dataset_id,
        promptId: run.prompt_id,
        promptVersionId: run.prompt_version_id,
        caseId: item.case_db_id,
        model: run.model,
        generatorModel: run.generator_model || '',
        useGenerator: run.use_generator !== false,
        retryCount: run.retry_count ?? 1,
        generatorFieldVisibility: run.generator_field_visibility || null,
        judgeFieldVisibility: run.judge_field_visibility || null,
        judgeInputMaxChars: run.judge_input_max_chars ?? null,
      }),
    });

    const evalData = await evalResponse.json();
    if (!evalResponse.ok) throw new Error(evalData.error || '重测失败');

    if (!evalData.result) {
      return NextResponse.json({ error: '重测未返回结果' }, { status: 500 });
    }

    // 第二步：调用overwrite接口覆盖结果
    const overwriteResponse = await fetch(new URL(`/api/runs/${runId}/case/${item.case_db_id}/overwrite`, request.url), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        result: evalData.result,
      }),
    });

    const overwriteData = await overwriteResponse.json();
    if (!overwriteResponse.ok) throw new Error(overwriteData.error || '覆盖结果失败');

    // 刷新统计
    await refreshRunCounts(runId);

    return NextResponse.json({
      success: true,
      run: overwriteData.run,
      item: overwriteData.item,
    });
  } catch (error) {
    console.error('Rerun error:', error);
    return NextResponse.json({
      error: error instanceof Error ? error.message : '重新运行失败'
    }, { status: 500 });
  }
}