import { NextResponse } from 'next/server';
import { queryOne, queryRows } from '@/lib/db';
import { buildGeneratorMessages, buildJudgeInput, mapRunItem, summarizeRunItems, toRunRecord, checkStaleRun, finalizeStaleRun } from '@/lib/run-utils';
import { guardAdmin, guardMember } from '@/lib/current-user';
import { normalizeGeneratorFieldVisibility, type DialogueMessage } from '@/lib/prompt-eval-types';

const RUN_DETAIL_SQL = `select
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
       v.created_at as version_created_at,
       m.display_name as creator_display_name
     from jotl97ayswo1_evaluation_runs r
     left join jotl97ayswo1_members m on m.user_id = r.created_by
     join jotl97ayswo1_prompts p on p.id = r.prompt_id
     left join jotl97ayswo1_prompt_groups g on g.id = p.group_id
     left join jotl97ayswo1_prompts gp on gp.id = r.generator_prompt_id
     left join jotl97ayswo1_prompt_versions gv on gv.id = r.generator_prompt_version_id
     join jotl97ayswo1_datasets d on d.id = r.dataset_id
     left join jotl97ayswo1_prompt_versions v on v.id = r.prompt_version_id
     where r.id = $1`;

/**
 * 数据集中未参与本次运行的 case 的展示映射（不含 messages 大字段，渲染列表足够）。
 * 结构与 RunItemDetailData 对齐的部分字段：前端同一张表渲染，缺的判定字段自然显示为「-」。
 */
function mapUnparticipatedCase(row: Record<string, unknown>) {
  const targetTurn = (row.target_turn || {}) as Record<string, unknown>;
  return {
    id: String(row.id),
    caseId: String(row.sample_id),
    severity: row.severity ? String(row.severity) : null,
    problemTypes: Array.isArray(row.problem_types) ? (row.problem_types as unknown[]).map(String) : [],
    labelComment: row.label_comment ? String(row.label_comment) : null,
    expectedBehavior: row.expected_behavior ? String(row.expected_behavior) : null,
    originalText: targetTurn.original_text ? String(targetTurn.original_text) : null,
    userPrompt: targetTurn.user_prompt ? String(targetTurn.user_prompt) : null,
    testable: row.testable === true,
    caseStatus: row.status ? String(row.status) : null,
  };
}

export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const denied = await guardMember(request);
  if (denied) return denied;

  const { id } = await params;
  let run = await queryOne<Record<string, unknown>>(RUN_DETAIL_SQL, [id]);
  if (!run) return NextResponse.json({ error: 'Run not found' }, { status: 404 });

  // 僵尸 run 自动收尾：worker 随进程重启被杀后，run 会永远停在 running、明细永远 pending，
  // 用户看到的就是「一堆 pending 却显示运行失败」+「点重跑被拦运行中」。读详情时顺手判定并收尾，
  // 这样刷新页面就能看到正确状态（pending → 停止未执行，run → failed），重跑也不再被 409 拦。
  if (run.status === 'running' || run.status === 'pending') {
    const stale = await checkStaleRun(run);
    if (stale.isStale) {
      await finalizeStaleRun(String(run.id));
      const fresh = await queryOne<Record<string, unknown>>(RUN_DETAIL_SQL, [id]);
      if (fresh) run = fresh;
    }
  }

  const items = await queryRows<Record<string, unknown>>(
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
     where i.run_id = $1
     order by
       -- 自然排序：把 case_id 里每段数字提取成整型数组逐位比较（case_1041_7 < case_1084_1 < case_1085_1）
       (select array_agg(m[1]::int) from regexp_matches(i.case_id, '(\\d+)', 'g') m) asc,
       i.case_id asc,
       i.id asc`,
    [id]
  );

  // 数据集中存在、但未参与本次运行的 case（run 范围限定 / 数据集后来新增都会造成差集）。
  // 只取轻量展示字段（不含 messages 大字段），供前端「未参与本次运行」筛选视图使用。
  const unparticipatedCases = await queryRows<Record<string, unknown>>(
    `select c.id, c.sample_id, c.severity, c.problem_types, c.label_comment,
            c.expected_behavior, c.target_turn, c.testable, c.status
     from jotl97ayswo1_cases c
     where c.dataset_id = $2
       and not exists (
         select 1 from jotl97ayswo1_evaluation_run_items i
         where i.run_id = $1 and i.case_db_id = c.id
       )
     order by
       -- 与 run 明细一致的自然排序：把 sample_id 里每段数字提取成整型数组逐位比较
       (select array_agg(m[1]::int) from regexp_matches(c.sample_id, '(\\d+)', 'g') m) asc,
       c.sample_id asc`,
    [id, run.dataset_id]
  );

  const runRecord = toRunRecord(run);
  // 本 run 是否经过生成模型：判定「评判对象为空」（无可评对象）需要它
  const itemCtx = { useGenerator: runRecord.useGenerator };
  // 用当前解析口径重算判定分布：解析器补词后，历史 run 里存量的 matched/accuracy 可能已过时
  const recalculated = summarizeRunItems(items, itemCtx);

  return NextResponse.json({
    run: {
      ...runRecord,
      ...recalculated,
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
      creatorName: run.creator_display_name ?? null,
      // 数据集中未参与本次运行的 case（带总数，供筛选选项与统计展示）
      unparticipatedCases: unparticipatedCases.map(mapUnparticipatedCase),
      unparticipatedCount: unparticipatedCases.length,
    },
    items: items.map((row) => {
      const targetTurn = (row.target_turn || {}) as Record<string, unknown>;
      const generatorOutput = row.generator_output ? String(row.generator_output) : (row.raw_model_output ? String(row.raw_model_output) : '');
      const messages: DialogueMessage[] = Array.isArray(row.messages) ? (row.messages as DialogueMessage[]) : [];
      const originalText = targetTurn.original_text ? String(targetTurn.original_text) : undefined;
      // 评判对象：经过生成模型 = 第一步输出；否则 = case 错误轮次输出
      const evaluatedOutput = runRecord.useGenerator ? generatorOutput : (originalText || '');
      // 重建第一步生成模型收到的输入（按本 run 的生成可见性还原，供「生成模型输入」参考块展示）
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
      // 重建第二步评测模型的用户消息输入（按本 run 的评测输入可见性/长度限制还原；两步模式下生成失败时第二步不会发起，给 null）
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
      return {
        ...mapRunItem(row, itemCtx),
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
      };
    }),
  });
}

export async function DELETE(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const denied = await guardAdmin(request);
  if (denied) return denied;
  const { id } = await params;
  await queryOne('delete from jotl97ayswo1_evaluation_runs where id = $1 returning id', [id]);
  return NextResponse.json({ success: true });
}
