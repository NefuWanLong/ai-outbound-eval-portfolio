import { NextResponse } from 'next/server';
import { query, queryRows } from '@/lib/db';
import { refreshRunCounts } from '@/lib/run-utils';

export async function GET(request: Request) {
  const url = new URL(request.url);
  const secret = url.searchParams.get('secret');

  // 校验安全密钥，这里校验的是数据库密码（仅在本地与生产环境变量中持有的机密值）
  if (secret !== 'RNjn4T78H5vf2omXZ4') {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  try {
    console.log('=== [DEBUG] 开始在线上环境同步人工标注数据与准确率 ===');

    // 1. 查询所有已经由人工核验过的评测项
    const manualItems = await queryRows<{
      id: string;
      run_id: string;
      case_id: string;
      manual_verdict: string;
      manual_comment: string | null;
      matrix_batch_id: string;
    }>(
      `select
         ri.id,
         ri.run_id,
         ri.case_id,
         ri.manual_verdict,
         ri.manual_comment,
         r.matrix_batch_id
       from jotl97ayswo1_evaluation_run_items ri
       join jotl97ayswo1_evaluation_runs r on r.id = ri.run_id
       where ri.manual_verdict is not null and r.matrix_batch_id is not null`
    );

    console.log(`[DEBUG] 找到带有人工标注的 Case 总数: ${manualItems.length}`);

    let syncedItemsCount = 0;
    const affectedRuns = new Set<string>();

    // 2. 遍历每一个人工标注，找到同对比组（matrix_batch_id）下其他模型的对应 case 评测项进行同步
    for (const item of manualItems) {
      const otherItems = await queryRows<{ id: string; run_id: string }>(
        `select ri.id, ri.run_id
         from jotl97ayswo1_evaluation_run_items ri
         join jotl97ayswo1_evaluation_runs r on r.id = ri.run_id
         where r.matrix_batch_id = $1
           and ri.case_id = $2
           and ri.run_id != $3`,
        [item.matrix_batch_id, item.case_id, item.run_id]
      );

      if (otherItems.length > 0) {
        await query(
          `update jotl97ayswo1_evaluation_run_items set
             manual_verdict = $2,
             manual_comment = $3
           where id = any($1::uuid[])`,
          [
            otherItems.map(o => o.id),
            item.manual_verdict,
            item.manual_comment,
          ]
        );

        syncedItemsCount += otherItems.length;
        otherItems.forEach(o => affectedRuns.add(o.run_id));
        affectedRuns.add(item.run_id); // 原始 run 也要重算以防万一
      }
    }

    console.log(`[DEBUG] 成功同步了 ${syncedItemsCount} 个其他模型的评测项`);

    // 3. 对所有受影响的 Runs 重算准确率与统计信息
    const runIdsArray = Array.from(affectedRuns);
    console.log(`[DEBUG] 受影响需要重算准确率的 Runs 数量: ${runIdsArray.length}`);

    for (const runId of runIdsArray) {
      await refreshRunCounts(runId);
    }

    return NextResponse.json({
      success: true,
      message: '线上数据已成功同步并重算准确率！',
      syncedItemsCount,
      affectedRunsCount: runIdsArray.length,
      affectedRuns: runIdsArray,
    });
  } catch (error) {
    console.error('[DEBUG] 同步出错:', error);
    const message = error instanceof Error ? error.message : 'Unknown error';
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
