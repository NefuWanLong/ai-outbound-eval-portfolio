import { NextResponse } from 'next/server';
import { query, queryOne, queryRows } from '@/lib/db';
import { guardMember, getCurrentMember } from '@/lib/current-user';
import { processEvaluationRun, validateJudgeFieldVisibility, type GenerationCache } from '@/lib/run-utils';
import {
  enforceJudgeRequiredFields,
  normalizeGeneratorFieldVisibility,
  normalizeJudgeFieldVisibility,
  normalizeJudgeInputMaxChars,
  normalizeUseGenerator,
  upgradeLegacyJudgeVisibility,
  type JudgeFieldVisibility
} from '@/lib/prompt-eval-types';

export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const denied = await guardMember(request);
    if (denied) return denied;

    const { id } = await params;
    const uuidRegex = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
    if (!uuidRegex.test(id)) {
      return NextResponse.json({ error: '无效的评测批次 ID' }, { status: 400 });
    }

    // 1. 查询所有的 models
    const modelRows = await queryRows<{ model: string }>(
      `select distinct model from jotl97ayswo1_evaluation_runs
       where coalesce(matrix_batch_id, id) = $1::uuid`,
      [id]
    );

    // 2. 查询所有的 case_db_id
    const caseRows = await queryRows<{ case_db_id: string }>(
      `select distinct case_db_id from jotl97ayswo1_evaluation_run_items
       where run_id in (
         select id from jotl97ayswo1_evaluation_runs
         where coalesce(matrix_batch_id, id) = $1::uuid
       )`,
      [id]
    );

    // 3. 查询所有的 prompts
    const promptRows = await queryRows<{ prompt_id: string; prompt_version_id: string | null }>(
      `select distinct prompt_id, prompt_version_id from jotl97ayswo1_evaluation_runs
       where coalesce(matrix_batch_id, id) = $1::uuid`,
      [id]
    );

    // 4. 查询所有的已有的运行基准（兼容线上库可能没有 name 列的情况，并过滤掉没有用例数据的空 run）
    //    带出 Prompt 名称与版本号：run 的 name 几乎总是空的，下拉选项必须靠「Prompt 名 + 版本」才能被认出来
    let existingRuns: any[] = [];
    const runsSelect = `select r.id, r.name, r.model, r.started_at, r.is_baseline, r.judge_field_visibility,
      p.name as prompt_name, v.version_name
      from jotl97ayswo1_evaluation_runs r
      left join jotl97ayswo1_prompts p on p.id = r.prompt_id
      left join jotl97ayswo1_prompt_versions v on v.id = r.prompt_version_id
      where coalesce(r.matrix_batch_id, r.id) = $1::uuid
        and (select count(*) from jotl97ayswo1_evaluation_run_items i where i.run_id = r.id) > 0
      order by r.started_at asc`;
    try {
      const runs = await queryRows(runsSelect, [id]);
      existingRuns = runs.map(r => ({
        id: String(r.id),
        name: String(r.name || "未命名"),
        model: String(r.model),
        promptName: r.prompt_name ? String(r.prompt_name) : null,
        versionName: r.version_name ? String(r.version_name) : null,
        isBaseline: r.is_baseline === true,
        judgeFieldVisibility: normalizeJudgeFieldVisibility(r.judge_field_visibility),
        startedAt: r.started_at ? String(r.started_at) : null
      }));
    } catch (e: any) {
      if (e.message && e.message.includes('column "name" does not exist')) {
        const runs = await queryRows(`select r.id, r.model, r.started_at, r.is_baseline, r.judge_field_visibility,
          p.name as prompt_name, v.version_name
          from jotl97ayswo1_evaluation_runs r
          left join jotl97ayswo1_prompts p on p.id = r.prompt_id
          left join jotl97ayswo1_prompt_versions v on v.id = r.prompt_version_id
          where coalesce(r.matrix_batch_id, r.id) = $1::uuid
            and (select count(*) from jotl97ayswo1_evaluation_run_items i where i.run_id = r.id) > 0
          order by r.started_at asc`, [id]);
        existingRuns = runs.map(r => ({
          id: String(r.id),
          name: "未命名",
          model: String(r.model),
          promptName: r.prompt_name ? String(r.prompt_name) : null,
          versionName: r.version_name ? String(r.version_name) : null,
          isBaseline: r.is_baseline === true,
          judgeFieldVisibility: normalizeJudgeFieldVisibility(r.judge_field_visibility),
          startedAt: r.started_at ? String(r.started_at) : null
        }));
      } else {
        throw e;
      }
    }

    return NextResponse.json({
      existingModels: modelRows.map((r) => String(r.model)),
      existingCases: caseRows.map((r) => r.case_db_id ? String(r.case_db_id) : '').filter(Boolean),
      existingPrompts: promptRows.map(r => `${r.prompt_id}:${r.prompt_version_id || ''}`),
      existingRuns
    });
  } catch (error: any) {
    console.error('GET /api/run-batches/[id]/append error:', error);
    return NextResponse.json({ error: error.message || '获取追加评测信息失败' }, { status: 500 });
  }
}

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const denied = await guardMember(request);
  if (denied) return denied;

  try {
    const { id } = await params; // the batch Key
    const uuidRegex = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
    if (!uuidRegex.test(id)) {
      return NextResponse.json({ error: '无效的评测批次 ID' }, { status: 400 });
    }

    // 实际操作人：追加产生的新 run 应记录「谁在点追加」，而不是沿用原 run 的创建人
    //（否则 A 建批次、B 追加时，新 run 的运行人会错标成 A）
    const actor = await getCurrentMember(request);
    const actorId = actor?.userId || null;

    const body = await request.json();
    const caseIds = Array.isArray(body.caseIds) ? body.caseIds.map(String).filter((id: string) => id && id !== 'null') : [];
    const models = Array.isArray(body.models) ? body.models.map(String).filter((m: string) => m && m !== 'null') : [];
    const prompts = Array.isArray(body.prompts) ? body.prompts.map(String).filter(Boolean) : [];
    const promptModels = Array.isArray(body.promptModels) ? body.promptModels.map(String).filter(Boolean) : [];

    // 评测模型输入内容范围（judge_field_visibility）：追加评测时允许重选，
    // 修正此前配置有误的输入范围（生成模型结果仍照常克隆，不受影响）。
    // 仅 models / prompts 分支消费；缺省或非法字段时回退克隆来源 run 的原配置（兼容旧前端）。
    const submittedJudgeVisibility = body.judgeFieldVisibility != null && typeof body.judgeFieldVisibility === 'object'
      ? normalizeJudgeFieldVisibility(body.judgeFieldVisibility)
      : null;

    if (caseIds.length === 0 && models.length === 0 && prompts.length === 0) {
      return NextResponse.json({ error: '请提供需要追加的内容' }, { status: 400 });
    }

    // 1. 查询该批次所有的 runs
    const runs = await queryRows<Record<string, unknown>>(
      `select r.*, (select count(*) from jotl97ayswo1_evaluation_run_items i where i.run_id = r.id) as item_count
       from jotl97ayswo1_evaluation_runs r
       where coalesce(r.matrix_batch_id, r.id) = $1::uuid`,
      [id]
    );
    if (runs.length === 0) {
      return NextResponse.json({ error: '未找到该评测批次' }, { status: 404 });
    }

    // 克隆来源（计算基准）一律 = 批次 is_baseline=true 的基准 run（用户在结果汇总「设为基准」的运行），
    // 不再接受前端自定义选择；批次从未设置基准时回退第一个有明细的 run。
    // 旧前端传的 body.baseRunId 已忽略。
    let templateRun = runs.find((r) => r.is_baseline === true && Number(r.item_count) > 0)
      || runs.find((r) => Number(r.item_count) > 0)
      || runs[0];

    // 评测模型输入内容范围校验（与新建运行同规则）：生成模型输入/输出为必选材料
    if (submittedJudgeVisibility) {
      const visibilityError = validateJudgeFieldVisibility(
        submittedJudgeVisibility,
        normalizeUseGenerator((templateRun as Record<string, unknown>).use_generator)
      );
      if (visibilityError) {
        return NextResponse.json({ error: visibilityError }, { status: 400 });
      }
    }

    // 本次实际生效的评测输入可见性：优先用前端提交值（重选输入范围）；
    // 未提交则回退克隆来源 run 的原配置——必选材料归真 + 旧默认识别升级
    // （老 run 落库的还是历史版默认：一代「历史对话+用户输入开」/ 二代「标注参考全关」，
    // 直接克隆既过不了必选校验、也和新默认口径不一致）
    const resolveJudgeVisibility = (source: Record<string, unknown>): JudgeFieldVisibility =>
      submittedJudgeVisibility
        ? enforceJudgeRequiredFields(submittedJudgeVisibility)
        : enforceJudgeRequiredFields(upgradeLegacyJudgeVisibility(normalizeJudgeFieldVisibility(source.judge_field_visibility)));

    // 2. 如果是追加 Cases
    if (caseIds.length > 0) {
      // 2.1 查询这些 case 的基本信息
      const casesToAppend = await queryRows<Record<string, unknown>>(
        `select * from jotl97ayswo1_cases where id = any($1::uuid[]) and dataset_id = $2`,
        [caseIds, templateRun.dataset_id]
      );
      if (casesToAppend.length === 0) {
        return NextResponse.json({ error: '未找到符合条件的候选 Cases' }, { status: 400 });
      }

      // 对于批次内的每一个 Run，将尚未包含的 Case 追加进去。
      // 同一批次共享生成缓存：同一生成配置 + case 只生成一次，
      // 多个评测模型 run 复用同一份生成结果（延用生成模型结果，只对评测模型追加）。
      const generationCache: GenerationCache = new Map();
      for (const run of runs) {
        const runId = String(run.id);

        // 找出当前 run 已经有哪些 case
        const existingCaseIdsRows = await queryRows<{ case_db_id: string }>(
          `select case_db_id from jotl97ayswo1_evaluation_run_items where run_id = $1`,
          [runId]
        );
        const existingCaseIds = new Set(existingCaseIdsRows.map((r) => r.case_db_id ? String(r.case_db_id) : '').filter(Boolean));

        // 过滤出未追加的 cases
        const newCases = casesToAppend.filter((c) => !existingCaseIds.has(String(c.id)));
        if (newCases.length === 0) continue;

        // 插入 pending run items
        for (const item of newCases) {
          const targetTurn = (item.target_turn || {}) as any;
          await query(
            `insert into jotl97ayswo1_evaluation_run_items
             (run_id, case_db_id, case_id, expected_label, status, retry_attempts)
             values ($1, $2, $3, $4, 'pending', 0)`,
            [runId, item.id, item.sample_id, targetTurn.original_text || '']
          );
        }

        // 更新 runs 的统计属性
        await query(
          `update jotl97ayswo1_evaluation_runs set
            status = 'running',
            testable_cases = (select count(*) from jotl97ayswo1_evaluation_run_items where run_id = $1),
            finished_at = null
           where id = $1`,
          [runId]
        );

        // 解析 system_prompt 和 generatorSystemPrompt
        let systemPrompt = '';
        if (run.prompt_version_id) {
          const pv = await queryOne<{ system_prompt: string }>(
            'select system_prompt from jotl97ayswo1_prompt_versions where id = $1',
            [run.prompt_version_id]
          );
          systemPrompt = pv?.system_prompt || '';
        } else {
          const p = await queryOne<{ draft_system_prompt: string }>(
            'select draft_system_prompt from jotl97ayswo1_prompts where id = $1',
            [run.prompt_id]
          );
          systemPrompt = p?.draft_system_prompt || '';
        }

        let generatorSystemPrompt = '';
        if (run.generator_prompt_version_id) {
          const pv = await queryOne<{ system_prompt: string }>(
            'select system_prompt from jotl97ayswo1_prompt_versions where id = $1',
            [run.generator_prompt_version_id]
          );
          generatorSystemPrompt = pv?.system_prompt || '';
        } else if (run.generator_prompt_id) {
          const p = await queryOne<{ draft_system_prompt: string }>(
            'select draft_system_prompt from jotl97ayswo1_prompts where id = $1',
            [run.generator_prompt_id]
          );
          generatorSystemPrompt = p?.draft_system_prompt || '';
        }

        // 构建 RunInput
        const input = {
          promptId: String(run.prompt_id),
          promptVersionId: run.prompt_version_id ? String(run.prompt_version_id) : null,
          matrixBatchId: run.matrix_batch_id ? String(run.matrix_batch_id) : null,
          datasetId: String(run.dataset_id),
          model: String(run.model),
          generatorModel: run.generator_model ? String(run.generator_model) : '',
          generatorPromptId: run.generator_prompt_id ? String(run.generator_prompt_id) : null,
          generatorPromptVersionId: run.generator_prompt_version_id ? String(run.generator_prompt_version_id) : null,
          generatorSystemPrompt,
          generatorFieldVisibility: normalizeGeneratorFieldVisibility(run.generator_field_visibility),
          judgeFieldVisibility: normalizeJudgeFieldVisibility(run.judge_field_visibility),
          judgeInputMaxChars: normalizeJudgeInputMaxChars(run.judge_input_max_chars),
          useGenerator: normalizeUseGenerator(run.use_generator),
          systemPrompt,
          createdBy: run.created_by ? String(run.created_by) : null,
          runScope: run.run_scope as any,
          concurrency: Number(run.concurrency),
          retryCount: Number(run.retry_count),
          reasoningEffort: run.reasoning_effort as any,
          generationCache,
        };

        // 启动后台处理
        void processEvaluationRun(runId, input, newCases).catch((error) => {
          console.error('[evaluation-run] background append-case processing failed', error);
        });
      }
    }

    // 3. 如果是追加 Models
    if (models.length > 0) {
      const templateRunId = String(templateRun.id);

      // 查询模版 Run 所有的运行 items（以克隆/复用 generator_output）
      const templateItems = await queryRows<Record<string, unknown>>(
        `select generation_snapshot, case_db_id, case_id, expected_label, generator_output, raw_model_output, generator_matched, manual_verdict, manual_comment
         from jotl97ayswo1_evaluation_run_items
         where run_id = $1`,
        [templateRunId]
      );

      if (templateItems.length === 0) {
        return NextResponse.json({ error: '所选的计算基准没有任何用例数据，无法进行克隆追加' }, { status: 400 });
      }

      const caseDbIds = templateItems.map((ti) => ti.case_db_id ? String(ti.case_db_id) : '').filter(Boolean);
      const casesToRun = caseDbIds.length > 0
        ? await queryRows<Record<string, unknown>>(
            `select * from jotl97ayswo1_cases where id = any($1::uuid[])`,
            [caseDbIds]
          )
        : [];

      for (const newModel of models) {
        // 允许重复追加同模型，所以不再拦截 modelExists

        // 本次生效的评测输入可见性：前端提交了就用提交值（重选输入范围），否则克隆基准 run 原配置
        const effectiveJudgeVisibility = resolveJudgeVisibility(templateRun as Record<string, unknown>);

        // 3.1 创建新 Run
        const matrixBatchId = templateRun.matrix_batch_id ? String(templateRun.matrix_batch_id) : String(templateRun.id);
        const newRun = await queryOne<Record<string, unknown>>(
          `insert into jotl97ayswo1_evaluation_runs
           (prompt_id, prompt_version_id, matrix_batch_id, dataset_id, model, generator_model, generator_prompt_id, generator_prompt_version_id, generator_field_visibility, judge_field_visibility, judge_input_max_chars, use_generator, created_by, run_scope, concurrency, retry_count, reasoning_effort, status, total_cases, testable_cases, actual_run_cases, skipped_cases, skipped_summary, name)
           values ($1,$2,$3,$4,$5,$6,$7,$8,$9::jsonb,$10::jsonb,$11,$12,$13,$14,$15,$16,$17,'running',$18,$19,0,$20,$21::jsonb,$22)
           returning *`,
          [
            templateRun.prompt_id,
            templateRun.prompt_version_id,
            matrixBatchId,
            templateRun.dataset_id,
            newModel,
            templateRun.generator_model,
            templateRun.generator_prompt_id,
            templateRun.generator_prompt_version_id,
            templateRun.generator_field_visibility ? JSON.stringify(templateRun.generator_field_visibility) : null,
            JSON.stringify(effectiveJudgeVisibility),
            templateRun.judge_input_max_chars,
            templateRun.use_generator,
            actorId, // 运行人 = 实际执行追加的操作人（不是原 run 创建人）
            templateRun.run_scope,
            templateRun.concurrency,
            templateRun.retry_count,
            templateRun.reasoning_effort,
            templateRun.total_cases,
            templateRun.testable_cases,
            templateRun.skipped_cases,
            templateRun.skipped_summary ? JSON.stringify(templateRun.skipped_summary) : '{}',
            templateRun.name
          ]
        );

        if (!newRun) continue;
        const newRunId = String(newRun.id);

        // 3.2 批量插入并复用模版的 generator_output 和 manual_verdict
        for (const ti of templateItems) {
          await query(
            `insert into jotl97ayswo1_evaluation_run_items
             (run_id, case_db_id, case_id, expected_label, status, retry_attempts, generator_output, raw_model_output, generator_matched, manual_verdict, manual_comment, generation_snapshot)
             values ($1, $2, $3, $4, 'pending', 0, $5, $6, $7, $8, $9, $10::jsonb)`,
            [
              newRunId,
              ti.case_db_id,
              ti.case_id,
              ti.expected_label,
              ti.generator_output,
              ti.raw_model_output,
              ti.generator_matched,
              ti.manual_verdict,
              ti.manual_comment,
              ti.generation_snapshot ? JSON.stringify({ ...(ti.generation_snapshot as object), reused: true }) : null,
            ]
          );
        }

        // 解析 system_prompt 和 generatorSystemPrompt
        let systemPrompt = '';
        if (templateRun.prompt_version_id) {
          const pv = await queryOne<{ system_prompt: string }>(
            'select system_prompt from jotl97ayswo1_prompt_versions where id = $1',
            [templateRun.prompt_version_id]
          );
          systemPrompt = pv?.system_prompt || '';
        } else {
          const p = await queryOne<{ draft_system_prompt: string }>(
            'select draft_system_prompt from jotl97ayswo1_prompts where id = $1',
            [templateRun.prompt_id]
          );
          systemPrompt = p?.draft_system_prompt || '';
        }

        let generatorSystemPrompt = '';
        if (templateRun.generator_prompt_version_id) {
          const pv = await queryOne<{ system_prompt: string }>(
            'select system_prompt from jotl97ayswo1_prompt_versions where id = $1',
            [templateRun.generator_prompt_version_id]
          );
          generatorSystemPrompt = pv?.system_prompt || '';
        } else if (templateRun.generator_prompt_id) {
          const p = await queryOne<{ draft_system_prompt: string }>(
            'select draft_system_prompt from jotl97ayswo1_prompts where id = $1',
            [templateRun.generator_prompt_id]
          );
          generatorSystemPrompt = p?.draft_system_prompt || '';
        }

        // 构建 RunInput
        const input = {
          promptId: String(templateRun.prompt_id),
          promptVersionId: templateRun.prompt_version_id ? String(templateRun.prompt_version_id) : null,
          matrixBatchId: matrixBatchId,
          datasetId: String(templateRun.dataset_id),
          model: newModel,
          generatorModel: templateRun.generator_model ? String(templateRun.generator_model) : '',
          generatorPromptId: templateRun.generator_prompt_id ? String(templateRun.generator_prompt_id) : null,
          generatorPromptVersionId: templateRun.generator_prompt_version_id ? String(templateRun.generator_prompt_version_id) : null,
          generatorSystemPrompt,
          generatorFieldVisibility: normalizeGeneratorFieldVisibility(templateRun.generator_field_visibility),
          judgeFieldVisibility: effectiveJudgeVisibility,
          judgeInputMaxChars: normalizeJudgeInputMaxChars(templateRun.judge_input_max_chars),
          useGenerator: normalizeUseGenerator(templateRun.use_generator),
          systemPrompt,
          createdBy: actorId, // 运行人 = 实际执行追加的操作人
          runScope: templateRun.run_scope as any,
          concurrency: Number(templateRun.concurrency),
          retryCount: Number(templateRun.retry_count),
          reasoningEffort: templateRun.reasoning_effort as any,
        };

        // Ensure matrixBatchId is updated on the template run too if it was single
        if (!templateRun.matrix_batch_id) {
          await query(
            `update jotl97ayswo1_evaluation_runs
             set matrix_batch_id = $1
             where id = $2`,
            [matrixBatchId, templateRunId]
          );
        }

        // 启动后台处理
        void processEvaluationRun(newRunId, input, casesToRun).catch((error) => {
          console.error('[evaluation-run] background append-model processing failed', error);
        });
      }
    }

    // 4. 如果是追加 Prompts（裁判调优模式）
    if (prompts.length > 0) {
      // 新 Prompt 版本要对批次内「选中的评测模型」各跑一遍。
      // 生成数据维度：所有新 Run 统一克隆「批次基准 run」的生成结果与人工标注
      // （基准 = 用户在结果汇总点「设为基准」的那次运行；保证同一汇总里生成数据一致），
      // 不再按模型克隆各自的旧生成数据，也不接受前端自定义基准（旧 promptBaseRunIds 已忽略）。
      // 回退：批次从未设置基准时用明细最多的 run（明细数相同取更早的，保证确定性）。
      let cloneSource: Record<string, unknown> | null =
        runs.find((r) => r.is_baseline === true && Number(r.item_count) > 0) || null;

      if (!cloneSource) {
        // 回退：明细最多的 run（历史批次从未设置过基准时仍可用）
        for (const r of runs) {
          if (Number(r.item_count) <= 0) continue;
          if (!cloneSource) { cloneSource = r; continue; }
          const curCount = Number(r.item_count) || 0;
          const bestCount = Number(cloneSource.item_count) || 0;
          if (curCount > bestCount) cloneSource = r;
        }
      }
      if (!cloneSource) {
        return NextResponse.json({ error: '该批次没有任何已评测的运行，无法克隆生成数据；请先在结果汇总里把一次完整运行「设为基准」' }, { status: 400 });
      }

      const cloneSourceId = String(cloneSource.id);

      // 基准 run 的明细（生成结果 + 人工标注）只取一次，所有模型 × Prompt 组合共用
      const sourceItems = await queryRows<Record<string, unknown>>(
        `select generation_snapshot, case_db_id, case_id, expected_label, generator_output, raw_model_output, generator_matched, manual_verdict, manual_comment
         from jotl97ayswo1_evaluation_run_items
         where run_id = $1`,
        [cloneSourceId]
      );
      if (sourceItems.length === 0) {
        return NextResponse.json({ error: '基准运行没有任何用例数据，无法克隆生成数据' }, { status: 400 });
      }
      const sourceCaseDbIds = sourceItems.map((ti) => ti.case_db_id ? String(ti.case_db_id) : '').filter(Boolean);
      const sourceCases = sourceCaseDbIds.length > 0
        ? await queryRows<Record<string, unknown>>(
            `select * from jotl97ayswo1_cases where id = any($1::uuid[])`,
            [sourceCaseDbIds]
          )
        : [];

      // 生成 Prompt 文案（从基准 run 解析一次）
      let generatorSystemPrompt = '';
      if (cloneSource.generator_prompt_version_id) {
        const pv = await queryOne<{ system_prompt: string }>('select system_prompt from jotl97ayswo1_prompt_versions where id = $1', [String(cloneSource.generator_prompt_version_id)]);
        generatorSystemPrompt = pv?.system_prompt || '';
      } else if (cloneSource.generator_prompt_id) {
        const p = await queryOne<{ draft_system_prompt: string }>('select draft_system_prompt from jotl97ayswo1_prompts where id = $1', [String(cloneSource.generator_prompt_id)]);
        generatorSystemPrompt = p?.draft_system_prompt || '';
      }

      // 非矩阵运行回填 matrix_batch_id，确保新 Run 归入同一批次
      if (!cloneSource.matrix_batch_id) {
        await query(`update jotl97ayswo1_evaluation_runs set matrix_batch_id = $1 where id = $2`, [cloneSourceId, cloneSourceId]);
      }

      // 要重跑的评测模型：用户勾选的；未勾选任何模型时回退为「基准 run 的模型」
      const targetModels = promptModels.length > 0
        ? promptModels
        : [String(cloneSource.model)];

      for (const newPromptStr of prompts) {
        const [pId, pvId] = newPromptStr.split(':');

        // 解析 systemPrompt（每个 prompt 版本只解析一次）
        let systemPrompt = '';
        if (pvId) {
          const pv = await queryOne<{ system_prompt: string }>('select system_prompt from jotl97ayswo1_prompt_versions where id = $1', [pvId]);
          systemPrompt = pv?.system_prompt || '';
        } else {
          const p = await queryOne<{ draft_system_prompt: string }>('select draft_system_prompt from jotl97ayswo1_prompts where id = $1', [pId]);
          systemPrompt = p?.draft_system_prompt || '';
        }

        for (const targetModel of targetModels) {
          // 检查当前批次是否已有该「模型 + prompt 版本」组合的运行，避免重复追加
          const promptExists = runs.some((r) =>
            String(r.model) === String(targetModel) &&
            String(r.prompt_id) === pId &&
            (r.prompt_version_id ? String(r.prompt_version_id) : '') === (pvId || '') &&
            Number(r.item_count) > 0
          );
          if (promptExists) continue;

          const matrixBatchId = cloneSource.matrix_batch_id ? String(cloneSource.matrix_batch_id) : cloneSourceId;

          // 本次生效的评测输入可见性：前端提交了就用提交值（重选输入范围），否则克隆基准 run 原配置
          const effectiveJudgeVisibility = resolveJudgeVisibility(cloneSource);

          // 4.1 创建新 Run：评测模型 = targetModel，生成配置全部沿用基准 run
          const newRun = await queryOne<Record<string, unknown>>(
            `insert into jotl97ayswo1_evaluation_runs
             (prompt_id, prompt_version_id, matrix_batch_id, dataset_id, model, generator_model, generator_prompt_id, generator_prompt_version_id, generator_field_visibility, judge_field_visibility, judge_input_max_chars, use_generator, created_by, run_scope, concurrency, retry_count, reasoning_effort, status, total_cases, testable_cases, actual_run_cases, skipped_cases, skipped_summary, name)
             values ($1,$2,$3,$4,$5,$6,$7,$8,$9::jsonb,$10::jsonb,$11,$12,$13,$14,$15,$16,$17,'running',$18,$19,0,$20,$21::jsonb,$22)
             returning *`,
            [
              pId,
              pvId || null,
              matrixBatchId,
              cloneSource.dataset_id,
              targetModel,
              cloneSource.generator_model,
              cloneSource.generator_prompt_id,
              cloneSource.generator_prompt_version_id,
              cloneSource.generator_field_visibility ? JSON.stringify(cloneSource.generator_field_visibility) : null,
              JSON.stringify(effectiveJudgeVisibility),
              cloneSource.judge_input_max_chars,
              cloneSource.use_generator,
              actorId, // 运行人 = 实际执行追加的操作人（不是原 run 创建人）
              cloneSource.run_scope,
              cloneSource.concurrency,
              cloneSource.retry_count,
              cloneSource.reasoning_effort,
              cloneSource.total_cases,
              cloneSource.testable_cases,
              cloneSource.skipped_cases,
              cloneSource.skipped_summary ? JSON.stringify(cloneSource.skipped_summary) : '{}',
              cloneSource.name
            ]
          );

          if (!newRun) continue;
          const newRunId = String(newRun.id);

          // 4.2 批量插入并克隆基准 run 的 generator_output 和 manual_verdict（生成模型不会被重新调用）
          for (const ti of sourceItems) {
            await query(
              `insert into jotl97ayswo1_evaluation_run_items
               (run_id, case_db_id, case_id, expected_label, status, retry_attempts, generator_output, raw_model_output, generator_matched, manual_verdict, manual_comment, generation_snapshot)
               values ($1, $2, $3, $4, 'pending', 0, $5, $6, $7, $8, $9, $10::jsonb)`,
              [
                newRunId,
                ti.case_db_id,
                ti.case_id,
                ti.expected_label,
                ti.generator_output,
                ti.raw_model_output,
                ti.generator_matched,
                ti.manual_verdict,
                ti.manual_comment,
              ti.generation_snapshot ? JSON.stringify({ ...(ti.generation_snapshot as object), reused: true }) : null,
              ]
            );
          }

          const input = {
            promptId: pId,
            promptVersionId: pvId || null,
            matrixBatchId: matrixBatchId,
            datasetId: String(cloneSource.dataset_id),
            model: String(targetModel),
            generatorModel: cloneSource.generator_model ? String(cloneSource.generator_model) : '',
            generatorPromptId: cloneSource.generator_prompt_id ? String(cloneSource.generator_prompt_id) : null,
            generatorPromptVersionId: cloneSource.generator_prompt_version_id ? String(cloneSource.generator_prompt_version_id) : null,
            generatorSystemPrompt,
            generatorFieldVisibility: normalizeGeneratorFieldVisibility(cloneSource.generator_field_visibility),
            judgeFieldVisibility: effectiveJudgeVisibility,
            judgeInputMaxChars: normalizeJudgeInputMaxChars(cloneSource.judge_input_max_chars),
            useGenerator: normalizeUseGenerator(cloneSource.use_generator),
            systemPrompt,
            createdBy: actorId, // 运行人 = 实际执行追加的操作人
            runScope: cloneSource.run_scope as any,
            concurrency: Number(cloneSource.concurrency),
            retryCount: Number(cloneSource.retry_count),
            reasoningEffort: cloneSource.reasoning_effort as any,
          };

          void processEvaluationRun(newRunId, input, sourceCases).catch((error) => {
            console.error('[evaluation-run] background append-prompt processing failed', error);
          });
        }
      }
    }

    return NextResponse.json({ success: true });
  } catch (err: any) {
    console.error('[append-api] Error:', err);
    return NextResponse.json({ error: err.message || '内部服务错误' }, { status: 500 });
  }
}
