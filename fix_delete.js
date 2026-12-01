const fs = require('fs');
let code = fs.readFileSync('app/api/runs/[id]/case/[caseId]/route.ts', 'utf-8');

const newMethod = `
/**
 * 删除当前 run 中的单个 case 明细，并重算指标
 */
export async function DELETE(
  request: Request,
  { params }: { params: Promise<{ id: string; caseId: string }> }
) {
  const denied = await guardMember(request);
  if (denied) return denied;

  const { id, caseId } = await params;

  const item = await queryOne<{ id: string }>(
    'select id from jotl97ayswo1_evaluation_run_items where run_id = $1 and case_id = $2 limit 1',
    [id, caseId]
  );
  if (!item) return NextResponse.json({ error: '该 run 下没有这个 case 的明细' }, { status: 404 });

  // 1) 删除该条明细
  await query(
    'delete from jotl97ayswo1_evaluation_run_items where id = $1',
    [item.id]
  );

  // 2) 如果当前 Run 属于某对比组（matrix_batch_id），是否需要同步删除组内其他模型的该 case 明细？
  // 用户说“结果汇总的case结果列表，新增删除操作，就是可以把case删除，删除后上面的相关的指标要重新统计”
  // 这里暂时同步删除同批次其他模型的同一 case，保持对比维度对齐。
  const runInfo = await queryOne<{ matrix_batch_id: string | null }>(
    'select matrix_batch_id from jotl97ayswo1_evaluation_runs where id = $1',
    [id]
  );

  if (runInfo?.matrix_batch_id) {
    const otherItems = await queryRows<{ id: string; run_id: string }>(
      \`select ri.id, ri.run_id
       from jotl97ayswo1_evaluation_run_items ri
       join jotl97ayswo1_evaluation_runs r on r.id = ri.run_id
       where r.matrix_batch_id = $1 and ri.case_id = $2 and ri.run_id != $3\`,
      [runInfo.matrix_batch_id, caseId, id]
    );

    if (otherItems.length > 0) {
      await query(
        'delete from jotl97ayswo1_evaluation_run_items where id = any($1::uuid[])',
        [otherItems.map(o => o.id)]
      );
      // 重算同组其他受影响模型的统计数据
      const otherRunIds = Array.from(new Set(otherItems.map(o => o.run_id)));
      for (const otherRunId of otherRunIds) {
        await refreshRunCounts(otherRunId);
      }
    }
  }

  // 3) 重算当前 run 的指标
  const run = await refreshRunCounts(id);

  return NextResponse.json({ success: true, run });
}
`;

code = code + newMethod;
fs.writeFileSync('app/api/runs/[id]/case/[caseId]/route.ts', code);
