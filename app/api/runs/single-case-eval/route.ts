import { NextResponse } from 'next/server';
import { queryOne } from '@/lib/db';
import { runSingleCaseEvaluation } from '@/lib/run-utils';
import { isReasoningEffort, type CaseLabel, type Provider } from '@/lib/model-gateway';
import { guardAdmin } from '@/lib/current-user';

function isProvider(value: unknown): value is Provider {
  return value === 'claude' || value === 'codex';
}

// 单 case 临时重测：只跑模型返回结果，不落库（不产生 evaluation_runs / run_items 记录）。
export async function POST(request: Request) {
  const denied = await guardAdmin(request);
  if (denied) return denied;

  const body = await request.json();
  const datasetId = String(body.datasetId || '');
  const promptId = String(body.promptId || '');
  const caseId = String(body.caseId || '');
  const model = String(body.model || '');
  const provider = body.provider;
  const retryCount = Math.max(0, Math.min(2, Number(body.retryCount ?? 1)));
  const reasoningEffort = isReasoningEffort(body.reasoningEffort) ? body.reasoningEffort : null;

  if (!datasetId) return NextResponse.json({ error: 'datasetId is required' }, { status: 400 });
  if (!promptId) return NextResponse.json({ error: 'promptId is required' }, { status: 400 });
  if (!caseId) return NextResponse.json({ error: 'caseId is required' }, { status: 400 });
  if (!isProvider(provider)) return NextResponse.json({ error: 'invalid provider' }, { status: 400 });
  if (!model) return NextResponse.json({ error: 'model is required' }, { status: 400 });

  const prompt = await queryOne<{ draft_system_prompt: string | null }>(
    'select draft_system_prompt from jotl97ayswo1_prompts where id = $1',
    [promptId]
  );
  if (!prompt) return NextResponse.json({ error: 'Prompt not found' }, { status: 404 });

  const caseRow = await queryOne<{ case_json: unknown; csv_label: string | null; testable: boolean }>(
    `select case_json, csv_label, testable
     from jotl97ayswo1_cases
     where dataset_id = $1 and case_id = $2
     order by version_no desc
     limit 1`,
    [datasetId, caseId]
  );
  if (!caseRow) return NextResponse.json({ error: 'Case not found' }, { status: 404 });
  if (caseRow.testable !== true) return NextResponse.json({ error: '该 case 数据不完整，无法测试' }, { status: 400 });

  const result = await runSingleCaseEvaluation({
    provider,
    model,
    systemPrompt: String(prompt.draft_system_prompt || ''),
    caseJson: caseRow.case_json,
    expectedLabel: (caseRow.csv_label as CaseLabel | null) ?? null,
    reasoningEffort,
    retryCount,
  });

  return NextResponse.json({
    result: {
      caseId,
      expectedLabel: caseRow.csv_label ?? null,
      ...result,
    },
  });
}
