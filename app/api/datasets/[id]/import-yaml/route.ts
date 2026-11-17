import { NextResponse } from 'next/server';
import { queryOne, queryRows } from '@/lib/db';
import { parseYamlDataset, computeCaseState, normalizeSeverity, normalizeProblemTypes, parseProblemTypeKey, hasTargetTurnContent, type YamlSample } from '@/lib/case-utils';
import { guardAdmin } from '@/lib/current-user';

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const denied = await guardAdmin(request);
  if (denied) return denied;
  const { id } = await params;

  let yamlText = '';
  let fileName: string | null = null;
  let duplicateStrategy = 'overwrite';

  const contentType = request.headers.get('content-type') || '';
  if (contentType.includes('multipart/form-data')) {
    // 文件上传
    const formData = await request.formData();
    const file = formData.get('file') as File | null;
    if (!file) return NextResponse.json({ error: 'No file uploaded' }, { status: 400 });
    yamlText = await file.text();
    fileName = file.name;
    duplicateStrategy = String(formData.get('duplicateStrategy') || 'overwrite');
  } else {
    // JSON body（文本粘贴）
    const body = await request.json();
    yamlText = String(body.yamlText || '');
    duplicateStrategy = String(body.duplicateStrategy || 'overwrite');
    if (!yamlText.trim()) return NextResponse.json({ error: 'yamlText is empty' }, { status: 400 });
  }

  const { samples, errors } = parseYamlDataset(yamlText);
  if (samples.length === 0 && errors.length > 0) {
    return NextResponse.json({ error: 'YAML 解析失败', details: errors }, { status: 400 });
  }

  // 记录导入批次
  const batch = await queryOne<Record<string, unknown>>(
    `insert into jotl97ayswo1_import_batches (dataset_id, import_type, duplicate_strategy, total_count, report)
     values ($1, $2, $3, $4, $5::jsonb) returning *`,
    [id, fileName ? 'yaml' : 'yaml_text', duplicateStrategy, samples.length, JSON.stringify({ fileName, parseErrors: errors })]
  );

  let successCount = 0;
  let errorCount = 0;
  const results: Array<{ sampleId: string; action: string; error?: string }> = [];
  const seenProblemTypes = new Set<string>();

  for (const sample of samples) {
    try {
      const sampleId = String(sample.sample_id || '').trim();
      if (!sampleId) {
        errorCount++;
        results.push({ sampleId: '(missing)', action: 'error', error: 'sample_id is empty' });
        continue;
      }

      const messages = Array.isArray(sample.messages) ? sample.messages : [];
      const targetTurn = sample.target_turn ?? {};
      const state = computeCaseState({
        hasMessages: messages.length > 0,
        hasTargetTurn: hasTargetTurnContent(targetTurn),
      });

      const problemTypes = normalizeProblemTypes(sample.label?.problem_types ?? []);
      for (const item of problemTypes) seenProblemTypes.add(item);
      const severity = normalizeSeverity(sample.label?.severity);
      const labelComment = sample.label?.comment || null;
      const expectedBehavior = sample.label?.expected_behavior || null;
      const contextMode = sample.context_range?.mode || 'full';
      const meta = sample.meta ?? {};
      const sessionId = meta.session_id ? String(meta.session_id) : null;
      const annotator = meta.annotator ? String(meta.annotator) : null;
      const reviewStatus = meta.review ? String(meta.review) : null;

      const existing = await queryOne<Record<string, unknown>>(
        `select id, version_no from jotl97ayswo1_cases where dataset_id = $1 and sample_id = $2 order by version_no desc limit 1`,
        [id, sampleId]
      );

      if (existing && duplicateStrategy === 'skip') {
        results.push({ sampleId, action: 'skipped' });
        continue;
      }

      if (existing && duplicateStrategy === 'version') {
        const nextVersion = Number(existing.version_no || 1) + 1;
        await queryOne(
          `insert into jotl97ayswo1_cases (dataset_id, sample_id, messages, target_turn, problem_types, severity, label_comment, expected_behavior, context_mode, meta, session_id, annotator, review_status, status, testable, version_no)
           values ($1,$2,$3::jsonb,$4::jsonb,$5,$6,$7,$8,$9,$10::jsonb,$11,$12,$13,$14,$15,$16)`,
          [id, sampleId, JSON.stringify(messages), JSON.stringify(targetTurn), problemTypes, severity, labelComment, expectedBehavior, contextMode, JSON.stringify(meta), sessionId, annotator, reviewStatus, state.status, state.testable, nextVersion]
        );
        results.push({ sampleId, action: 'version_created' });
        successCount++;
        continue;
      }

      if (existing) {
        // overwrite
        await queryOne(
          `update jotl97ayswo1_cases set messages = $2::jsonb, target_turn = $3::jsonb, problem_types = $4, severity = $5, label_comment = $6, expected_behavior = $7, context_mode = $8, meta = $9::jsonb, session_id = $10, annotator = $11, review_status = $12, status = $13, testable = $14, updated_at = now() where id = $1`,
          [existing.id, JSON.stringify(messages), JSON.stringify(targetTurn), problemTypes, severity, labelComment, expectedBehavior, contextMode, JSON.stringify(meta), sessionId, annotator, reviewStatus, state.status, state.testable]
        );
        results.push({ sampleId, action: 'updated' });
      } else {
        await queryOne(
          `insert into jotl97ayswo1_cases (dataset_id, sample_id, messages, target_turn, problem_types, severity, label_comment, expected_behavior, context_mode, meta, session_id, annotator, review_status, status, testable)
           values ($1,$2,$3::jsonb,$4::jsonb,$5,$6,$7,$8,$9,$10::jsonb,$11,$12,$13,$14,$15)`,
          [id, sampleId, JSON.stringify(messages), JSON.stringify(targetTurn), problemTypes, severity, labelComment, expectedBehavior, contextMode, JSON.stringify(meta), sessionId, annotator, reviewStatus, state.status, state.testable]
        );
        results.push({ sampleId, action: 'created' });
      }
      successCount++;
    } catch (error) {
      errorCount++;
      results.push({ sampleId: sample.sample_id || '(unknown)', action: 'error', error: error instanceof Error ? error.message : String(error) });
    }
  }

  // 更新批次统计
  await queryOne(
    `update jotl97ayswo1_import_batches set success_count = $2, error_count = $3, report = $4::jsonb where id = $1`,
    [batch?.id, successCount, errorCount, JSON.stringify({ fileName, parseErrors: errors, results })]
  );

  // 新问题类型自动入字典，并按"一个类型一个 Prompt"建 Prompt 单元
  for (const display of Array.from(seenProblemTypes)) {
    const { code, name } = parseProblemTypeKey(display);
    try {
      if (code) {
        await queryOne(
          `insert into jotl97ayswo1_problem_type_dict (code, name, display, sort_order)
           values ($1, $2, $3, $4)
           on conflict (code) do update set name = excluded.name, display = excluded.display`,
          [code, name, display, Number(code) || 0]
        );
      }
      await queryOne(
        `insert into jotl97ayswo1_prompts (name, description, sort_order)
         select $1, $2, coalesce((select min(sort_order) - 1 from jotl97ayswo1_prompts), 0)
         where not exists (select 1 from jotl97ayswo1_prompts where name = $1)`,
        [display, `问题类型「${display}」的 Prompt`]
      );
    } catch {
      // 字典 / Prompt 注册失败不阻塞导入结果
    }
  }

  return NextResponse.json({
    success: true,
    total: samples.length,
    successCount,
    errorCount,
    parseErrors: errors,
    results,
    batchId: batch?.id,
    problemTypes: Array.from(seenProblemTypes),
  });
}
