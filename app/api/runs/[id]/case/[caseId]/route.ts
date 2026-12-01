import { NextResponse } from 'next/server';
import { queryOne, query, queryRows } from '@/lib/db';
import { buildGeneratorMessages, buildJudgeInput, mapRunItem, toRunRecord, refreshRunCounts } from '@/lib/run-utils';
import { guardMember } from '@/lib/current-user';
import { normalizeGeneratorFieldVisibility, type DialogueMessage } from '@/lib/prompt-eval-types';
import { coerceVerdictCode, JUDGE_VERDICT_CODES } from '@/lib/verdict';

/**
 * 运行详情 · 单 case 视图
 *
 * 与 /api/runs/[id]（整个 run 全部 case 明细）互补：结果汇总「按 Case」抽屉里点
 * 「运行详情」时只需要这一个 case 的完整明细（对话、两步评测输入输出），不必把
 * 整个 run 的所有 case 都拉回来（全量加载含大量对话文本，是整页跳转慢的主因）。
 */

export async function GET(
  request: Request,
  { params }: { params: Promise<{ id: string; caseId: string }> }
) {
  const denied = await guardMember(request);
  if (denied) return denied;

  const { id, caseId } = await params;

  const run = await queryOne<Record<string, unknown>>(
    `select
       r.*,
       p.name as prompt_name,
       g.name as group_name,
       p.description as prompt_description,
       gp.name as generator_prompt_name,
       gv.version_name as generator_prompt_version_name,
       d.name as dataset_name,
       d.description as dataset_description,
       v.version_name,
       v.version_type,
       v.note as version_note,
       v.created_at as version_created_at
     from jotl97ayswo1_evaluation_runs r
     join jotl97ayswo1_prompts p on p.id = r.prompt_id
     left join jotl97ayswo1_prompt_groups g on g.id = p.group_id
     left join jotl97ayswo1_prompts gp on gp.id = r.generator_prompt_id
     left join jotl97ayswo1_prompt_versions gv on gv.id = r.generator_prompt_version_id
     join jotl97ayswo1_datasets d on d.id = r.dataset_id
     left join jotl97ayswo1_prompt_versions v on v.id = r.prompt_version_id
     where r.id = $1`,
    [id]
  );
  if (!run) return NextResponse.json({ error: 'Run not found' }, { status: 404 });

  const row = await queryOne<Record<string, unknown>>(
    `select
       i.*,
       c.label_comment,
       c.expected_behavior,
       c.problem_types,
       c.severity,
       c.context_mode,
       c.meta,
       c.target_turn,
       c.messages,
       c.status as case_status,
       c.testable as case_testable
     from jotl97ayswo1_evaluation_run_items i
     left join jotl97ayswo1_cases c on c.id = i.case_db_id
     where i.run_id = $1 and i.case_id = $2
     limit 1`,
    [id, caseId]
  );
  if (!row) return NextResponse.json({ error: '该 run 下没有这个 case 的明细' }, { status: 404 });

  const runRecord = toRunRecord(run);
  const targetTurn = (row.target_turn || {}) as Record<string, unknown>;
  const generatorOutput = row.generator_output ? String(row.generator_output) : (row.raw_model_output ? String(row.raw_model_output) : '');
  const messages: DialogueMessage[] = Array.isArray(row.messages) ? (row.messages as DialogueMessage[]) : [];
  const originalText = targetTurn.original_text ? String(targetTurn.original_text) : undefined;
  const evaluatedOutput = runRecord.useGenerator ? generatorOutput : (originalText || '');
  const generatorInputMessages = buildGeneratorMessages(
    {
      messages,
      userPrompt: String(targetTurn.user_prompt || ''),
      originalText,
      expectedBehavior: row.expected_behavior ? String(row.expected_behavior) : '',
      problemTypes: Array.isArray(row.problem_types) ? (row.problem_types as unknown[]).map(String) : [],
      severity: row.severity ? String(row.severity) : null,
      labelComment: row.label_comment ? String(row.label_comment) : null,
      note: targetTurn.note ? String(targetTurn.note) : '',
    },
    normalizeGeneratorFieldVisibility(runRecord.generatorFieldVisibility)
  );
  const judgeInput = (runRecord.useGenerator ? (generatorOutput.trim() || row.judge_output) : true)
    ? buildJudgeInput(
        {
          messages,
          userPrompt: String(targetTurn.user_prompt || ''),
          generatorOutput: evaluatedOutput,
          originalText,
          expectedBehavior: row.expected_behavior ? String(row.expected_behavior) : undefined,
          problemTypes: Array.isArray(row.problem_types) ? (row.problem_types as unknown[]).map(String) : undefined,
          severity: row.severity ? String(row.severity) : null,
          labelComment: row.label_comment ? String(row.label_comment) : null,
          note: targetTurn.note ? String(targetTurn.note) : undefined,
          generatorInputMessages,
          useGenerator: runRecord.useGenerator,
        },
        runRecord.judgeFieldVisibility,
        runRecord.judgeInputMaxChars
      )
    : null;

  return NextResponse.json({
    run: {
      ...runRecord,
      promptName: run.prompt_name,
      promptGroupName: run.group_name,
      promptDescription: run.prompt_description,
      generatorPromptName: run.generator_prompt_name ?? null,
      generatorPromptVersionName: run.generator_prompt_version_name ?? null,
      datasetName: run.dataset_name,
      datasetDescription: run.dataset_description,
      versionName: run.version_name,
      versionType: run.version_type,
      versionNote: run.version_note,
      versionCreatedAt: run.version_created_at,
    },
    item: {
      ...mapRunItem(row, { useGenerator: runRecord.useGenerator }),
      judgeInput,
      messages: row.messages ?? null,
      targetTurn: row.target_turn ?? null,
      originalText: targetTurn.original_text ? String(targetTurn.original_text) : null,
      labelComment: row.label_comment ? String(row.label_comment) : null,
      expectedBehavior: row.expected_behavior ? String(row.expected_behavior) : null,
      problemTypes: Array.isArray(row.problem_types) ? row.problem_types.map(String) : [],
      severity: row.severity ? String(row.severity) : null,
      contextMode: row.context_mode ? String(row.context_mode) : null,
      meta: (row.meta as Record<string, unknown>) ?? {},
      caseStatus: row.case_status ? String(row.case_status) : null,
      caseTestable: row.case_testable === true,
    },
  });
}

/**
 * 人工核验模型评测结果，纠偏通过率
 */
export async function PATCH(
  request: Request,
  { params }: { params: Promise<{ id: string; caseId: string }> }
) {
  const denied = await guardMember(request);
  if (denied) return denied;

  const { id, caseId } = await params;
  const body = await request.json().catch(() => ({}));
  const { manualVerdict, manualComment } = body;

  // 人工核验只能选评审四态（1 / 0 / -1 / /）；`!` 运行失败是系统态，人工不能选
  const manualCode = manualVerdict === undefined || manualVerdict === null ? null : coerceVerdictCode(manualVerdict);
  if (manualCode !== null && !JUDGE_VERDICT_CODES.includes(manualCode)) {
    return NextResponse.json({ error: '人工核验判定码只能是 1 / 0 / -1 / /' }, { status: 400 });
  }
  if (manualVerdict !== undefined && manualVerdict !== null && manualCode === null) {
    return NextResponse.json({ error: '人工核验判定码无法识别，只能是 1 / 0 / -1 / /' }, { status: 400 });
  }

  const item = await queryOne<{ id: string }>(
    'select id from jotl97ayswo1_evaluation_run_items where run_id = $1 and case_id = $2 limit 1',
    [id, caseId]
  );
  if (!item) return NextResponse.json({ error: '该 run 下没有这个 case 的明细' }, { status: 404 });

  await query(
    `update jotl97ayswo1_evaluation_run_items set
       manual_verdict = $2,
       manual_comment = $3
     where id = $1`,
    [
      item.id,
      manualCode,
      manualComment !== undefined && manualComment !== null ? String(manualComment) : null,
    ]
  );

  // 如果当前 Run 属于某对比组（matrix_batch_id），则将标注结论自动同步到该对比组下其他模型该 case 的评测项上
  const runInfo = await queryOne<{ matrix_batch_id: string | null }>(
    'select matrix_batch_id from jotl97ayswo1_evaluation_runs where id = $1',
    [id]
  );

  if (runInfo?.matrix_batch_id) {
    const otherItems = await queryRows<{ id: string; run_id: string }>(
      `select ri.id, ri.run_id
       from jotl97ayswo1_evaluation_run_items ri
       join jotl97ayswo1_evaluation_runs r on r.id = ri.run_id
       where r.matrix_batch_id = $1 and ri.case_id = $2 and ri.run_id != $3`,
      [runInfo.matrix_batch_id, caseId, id]
    );

    if (otherItems.length > 0) {
      // 批量更新同组其他模型的对应 Case 评测项人工标注结论
      await query(
        `update jotl97ayswo1_evaluation_run_items set
           manual_verdict = $2,
           manual_comment = $3
         where id = any($1::uuid[])`,
        [
          otherItems.map(o => o.id),
          manualCode,
          manualComment !== undefined && manualComment !== null ? String(manualComment) : null,
        ]
      );

      // 重算同组其他受影响模型的统计数据与准确率
      const otherRunIds = Array.from(new Set(otherItems.map(o => o.run_id)));
      for (const otherRunId of otherRunIds) {
        await refreshRunCounts(otherRunId);
      }
    }
  }

  // 重算判定分布（由于人工纠偏更新了统计值和通过率）
  const run = await refreshRunCounts(id);

  const updated = await queryOne<Record<string, unknown>>(
    `select i.*, r.use_generator, c.target_turn ->> 'original_text' as original_text
       from jotl97ayswo1_evaluation_run_items i
       join jotl97ayswo1_evaluation_runs r on r.id = i.run_id
       left join jotl97ayswo1_cases c on c.id = i.case_db_id
     where i.id = $1`,
    [item.id]
  );

  return NextResponse.json({
    success: true,
    run,
    item: updated ? { ...mapRunItem(updated, { useGenerator: updated.use_generator === true || updated.use_generator === false ? Boolean(updated.use_generator) : null }) } : null,
  });
}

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
      `select ri.id, ri.run_id
       from jotl97ayswo1_evaluation_run_items ri
       join jotl97ayswo1_evaluation_runs r on r.id = ri.run_id
       where r.matrix_batch_id = $1 and ri.case_id = $2 and ri.run_id != $3`,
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
