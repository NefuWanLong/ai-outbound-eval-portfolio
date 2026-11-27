import { NextResponse } from 'next/server';
import { queryOne, query } from '@/lib/db';
import { refreshRunCounts, toRunRecord } from '@/lib/run-utils';
import { guardAdmin } from '@/lib/current-user';

/**
 * 批量重新运行当前run下所有失败的case
 */
export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const denied = await guardAdmin(request);
    if (denied) return denied;

    const { id: runId } = await params;

    // 查询run的基本信息
    const run = await queryOne<Record<string, unknown>>(
      `select * from jotl97ayswo1_evaluation_runs where id = $1`,
      [runId]
    );
    if (!run) return NextResponse.json({ error: 'Run not found' }, { status: 404 });

    const runRecord = toRunRecord(run);

    // 查询所有运行失败的case
    const failedItemsResult = await query<Record<string, unknown>[]>(
      `select i.*, c.input, c.expected, c.id as case_db_id, c.sample_id as case_id
     from jotl97ayswo1_evaluation_run_items i
     left join jotl97ayswo1_cases c on c.id = i.case_db_id
     where i.run_id = $1 and (i.status = 'failed' or i.status = 'parse_failed' or i.error_message is not null)`,
      [runId]
    );

    const failedItemsList = Array.isArray(failedItemsResult) ? failedItemsResult : failedItemsResult.rows || [];

    if (failedItemsList.length === 0) {
      return NextResponse.json({
        success: true,
        message: '没有找到失败的用例',
        rerunCount: 0,
      });
    }

    // 批量重新运行
    const results = [];
    let successCount = 0;
    let failCount = 0;

    for (const item of failedItemsList) {
      try {
        // 调用single-case-eval重新运行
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
          throw new Error('重测未返回结果');
        }

        // 调用overwrite接口覆盖结果
        const overwriteResponse = await fetch(new URL(`/api/runs/${runId}/case/${item.case_db_id}/overwrite`, request.url), {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            result: evalData.result,
          }),
        });

        if (!overwriteResponse.ok) {
          const overwriteData = await overwriteResponse.json();
          throw new Error(overwriteData.error || '覆盖结果失败');
        }

        results.push({
          caseId: item.case_id,
          caseDbId: item.case_db_id,
          success: true,
          status: evalData.result.status,
          matched: evalData.result.matched,
        });
        successCount++;
      } catch (e) {
        results.push({
          caseId: item.case_id,
          caseDbId: item.case_db_id,
          success: false,
          error: e instanceof Error ? e.message : String(e),
        });
        failCount++;
      }
    }

    // 刷新run的统计数据
    await refreshRunCounts(runId);

    return NextResponse.json({
      success: true,
      message: `批量重新运行完成：成功 ${successCount} 个，失败 ${failCount} 个`,
      rerunCount: failedItemsList.length,
      successCount,
      failCount,
      results,
    });
  } catch (error) {
    console.error('Batch rerun error:', error);
    return NextResponse.json({
      error: error instanceof Error ? error.message : '批量重新运行失败'
    }, { status: 500 });
  }
}