import { NextResponse } from 'next/server';
import { query, queryOne, queryRows } from '@/lib/db';
import { guardMember, getCurrentMember } from '@/lib/current-user';
import { processEvaluationRun, type GenerationCache } from '@/lib/run-utils';
import {
  normalizeGeneratorFieldVisibility,
  normalizeJudgeFieldVisibility,
  normalizeJudgeInputMaxChars,
  normalizeUseGenerator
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
    const runsSelect = `select r.id, r.name, r.model, r.started_at,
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
        startedAt: r.started_at ? String(r.started_at) : null
      }));
    } catch (e: any) {
      if (e.message && e.message.includes('column "name" does not exist')) {
        const runs = await queryRows(`select r.id, r.model, r.started_at,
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

    const baseRunId = body.baseRunId ? String(body.baseRunId) : null;
    let templateRun = runs[0];
    if (baseRunId) {
      const found = runs.find(r => String(r.id) === baseRunId);
      if (found) templateRun = found;
    }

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
        `select case_db_id, case_id, expected_label, generator_output, raw_model_output, generator_matched, manual_verdict, manual_comment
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
            templateRun.judge_field_visibility ? JSON.stringify(templateRun.judge_field_visibility) : null,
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
             (run_id, case_db_id, case_id, expected_label, status, retry_attempts, generator_output, raw_model_output, generator_matched, manual_verdict, manual_comment)
             values ($1, $2, $3, $4, 'pending', 0, $5, $6, $7, $8, $9)`,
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
          judgeFieldVisibility: normalizeJudgeFieldVisibility(templateRun.judge_field_visibility),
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
      // 新 Prompt 版本要对批次内「选中的评测模型」各跑一遍，而不是只跑计算基准选中的那一个。
      // 每个新 Run 从对应模型自己的 Run 克隆明细：保留该模型已有的原始回复与人工标注，只重跑评测。
      // 同一模型可能有多个不同 Prompt 版本的 Run（model × prompt 矩阵），按模型去重：
      // 优先用用户显式指定的计算基准（promptBaseRunIds，裁判调优模式新增的选择），
      // 没指定的模型自动挑明细最多的 Run 作为克隆来源（明细数相同取更早的，保证确定性）。
      const promptBaseRunIds: string[] = Array.isArray(body.promptBaseRunIds)
        ? body.promptBaseRunIds.map(String).filter(Boolean)
        : [];
      const modelRunsMap = new Map<string, Record<string, unknown>>();
      for (const r of runs) {
        if (Number(r.item_count) <= 0) continue;
        const model = String(r.model);
        if (promptModels.length > 0 && !promptModels.includes(model)) continue;
        // 用户显式为该模型指定的基准优先（同一模型选了多个基准时取第一个）
        const explicitBase = promptBaseRunIds.find((rid) => String(r.id) === rid);
        if (explicitBase) {
          if (!modelRunsMap.has(model)) modelRunsMap.set(model, r);
          continue;
        }
        const existing = modelRunsMap.get(model);
        if (!existing) {
          modelRunsMap.set(model, r);
          continue;
        }
        const existingCount = Number(existing.item_count) || 0;
        const currentCount = Number(r.item_count) || 0;
        if (currentCount > existingCount) {
          modelRunsMap.set(model, r);
        } else if (currentCount === existingCount) {
          const existingStart = existing.started_at ? new Date(String(existing.started_at)).getTime() : 0;
          const currentStart = r.started_at ? new Date(String(r.started_at)).getTime() : 0;
          if (currentStart < existingStart) modelRunsMap.set(model, r);
        }
      }
      const modelRuns = Array.from(modelRunsMap.values());
      if (modelRuns.length === 0) {
        return NextResponse.json({ error: '该批次没有任何已评测的模型运行，无法进行克隆追加' }, { status: 400 });
      }

      // 逐模型预取其运行明细、对应 case 行与生成 Prompt，避免嵌套循环里重复查询
      const perModelData = new Map<string, { items: Record<string, unknown>[]; cases: Record<string, unknown>[]; generatorSystemPrompt: string }>();
      for (const modelRun of modelRuns) {
        const modelRunId = String(modelRun.id);
        const items = await queryRows<Record<string, unknown>>(
          `select case_db_id, case_id, expected_label, generator_output, raw_model_output, generator_matched, manual_verdict, manual_comment
           from jotl97ayswo1_evaluation_run_items
           where run_id = $1`,
          [modelRunId]
        );
        const caseDbIds = items.map((ti) => ti.case_db_id ? String(ti.case_db_id) : '').filter(Boolean);
        const cases = caseDbIds.length > 0
          ? await queryRows<Record<string, unknown>>(
              `select * from jotl97ayswo1_cases where id = any($1::uuid[])`,
              [caseDbIds]
            )
          : [];

        let generatorSystemPrompt = '';
        if (modelRun.generator_prompt_version_id) {
          const pv = await queryOne<{ system_prompt: string }>('select system_prompt from jotl97ayswo1_prompt_versions where id = $1', [String(modelRun.generator_prompt_version_id)]);
          generatorSystemPrompt = pv?.system_prompt || '';
        } else if (modelRun.generator_prompt_id) {
          const p = await queryOne<{ draft_system_prompt: string }>('select draft_system_prompt from jotl97ayswo1_prompts where id = $1', [String(modelRun.generator_prompt_id)]);
          generatorSystemPrompt = p?.draft_system_prompt || '';
        }

        perModelData.set(modelRunId, { items, cases, generatorSystemPrompt });

        // 非矩阵运行回填 matrix_batch_id，确保新 Run 归入同一批次
        if (!modelRun.matrix_batch_id) {
          await query(`update jotl97ayswo1_evaluation_runs set matrix_batch_id = $1 where id = $2`, [modelRunId, modelRunId]);
        }
      }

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

        for (const modelRun of modelRuns) {
          const modelRunId = String(modelRun.id);
          const { items, cases, generatorSystemPrompt } = perModelData.get(modelRunId) || { items: [], cases: [], generatorSystemPrompt: '' };
          if (items.length === 0) continue;

          // 检查当前批次是否已有该「模型 + prompt 版本」组合的运行，避免重复追加
          const promptExists = runs.some((r) =>
            String(r.model) === String(modelRun.model) &&
            String(r.prompt_id) === pId &&
            (r.prompt_version_id ? String(r.prompt_version_id) : '') === (pvId || '') &&
            Number(r.item_count) > 0
          );
          if (promptExists) continue;

          const matrixBatchId = modelRun.matrix_batch_id ? String(modelRun.matrix_batch_id) : modelRunId;

          // 4.1 创建新 Run（沿用该模型 Run 的生成配置，仅替换评测 Prompt）
          const newRun = await queryOne<Record<string, unknown>>(
            `insert into jotl97ayswo1_evaluation_runs
             (prompt_id, prompt_version_id, matrix_batch_id, dataset_id, model, generator_model, generator_prompt_id, generator_prompt_version_id, generator_field_visibility, judge_field_visibility, judge_input_max_chars, use_generator, created_by, run_scope, concurrency, retry_count, reasoning_effort, status, total_cases, testable_cases, actual_run_cases, skipped_cases, skipped_summary, name)
             values ($1,$2,$3,$4,$5,$6,$7,$8,$9::jsonb,$10::jsonb,$11,$12,$13,$14,$15,$16,$17,'running',$18,$19,0,$20,$21::jsonb,$22)
             returning *`,
            [
              pId,
              pvId || null,
              matrixBatchId,
              modelRun.dataset_id,
              modelRun.model,
              modelRun.generator_model,
              modelRun.generator_prompt_id,
              modelRun.generator_prompt_version_id,
              modelRun.generator_field_visibility ? JSON.stringify(modelRun.generator_field_visibility) : null,
              modelRun.judge_field_visibility ? JSON.stringify(modelRun.judge_field_visibility) : null,
              modelRun.judge_input_max_chars,
              modelRun.use_generator,
              actorId, // 运行人 = 实际执行追加的操作人（不是原 run 创建人）
              modelRun.run_scope,
              modelRun.concurrency,
              modelRun.retry_count,
              modelRun.reasoning_effort,
              modelRun.total_cases,
              modelRun.testable_cases,
              modelRun.skipped_cases,
              modelRun.skipped_summary ? JSON.stringify(modelRun.skipped_summary) : '{}',
              modelRun.name
            ]
          );

          if (!newRun) continue;
          const newRunId = String(newRun.id);

          // 4.2 批量插入并复用该模型自己的 generator_output 和 manual_verdict
          for (const ti of items) {
            await query(
              `insert into jotl97ayswo1_evaluation_run_items
               (run_id, case_db_id, case_id, expected_label, status, retry_attempts, generator_output, raw_model_output, generator_matched, manual_verdict, manual_comment)
               values ($1, $2, $3, $4, 'pending', 0, $5, $6, $7, $8, $9)`,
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
              ]
            );
          }

          const input = {
            promptId: pId,
            promptVersionId: pvId || null,
            matrixBatchId: matrixBatchId,
            datasetId: String(modelRun.dataset_id),
            model: String(modelRun.model),
            generatorModel: modelRun.generator_model ? String(modelRun.generator_model) : '',
            generatorPromptId: modelRun.generator_prompt_id ? String(modelRun.generator_prompt_id) : null,
            generatorPromptVersionId: modelRun.generator_prompt_version_id ? String(modelRun.generator_prompt_version_id) : null,
            generatorSystemPrompt,
            generatorFieldVisibility: normalizeGeneratorFieldVisibility(modelRun.generator_field_visibility),
            judgeFieldVisibility: normalizeJudgeFieldVisibility(modelRun.judge_field_visibility),
            judgeInputMaxChars: normalizeJudgeInputMaxChars(modelRun.judge_input_max_chars),
            useGenerator: normalizeUseGenerator(modelRun.use_generator),
            systemPrompt,
            createdBy: actorId, // 运行人 = 实际执行追加的操作人
            runScope: modelRun.run_scope as any,
            concurrency: Number(modelRun.concurrency),
            retryCount: Number(modelRun.retry_count),
            reasoningEffort: modelRun.reasoning_effort as any,
          };

          void processEvaluationRun(newRunId, input, cases).catch((error) => {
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
