import { NextResponse } from 'next/server';
import { queryRows } from '@/lib/db';
import { executeEvaluationRun, toRunRecord } from '@/lib/run-utils';
import type { Provider } from '@/lib/model-gateway';

export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  const datasetId = searchParams.get('datasetId');
  const params: string[] = [];
  const where = datasetId ? 'where r.dataset_id = $1' : '';
  if (datasetId) params.push(datasetId);

  const rows = await queryRows<Record<string, unknown>>(
    `select r.*, p.name as prompt_name, g.name as group_name, d.name as dataset_name, v.version_name
     from jotl97ayswo1_evaluation_runs r
     join jotl97ayswo1_prompts p on p.id = r.prompt_id
     left join jotl97ayswo1_prompt_groups g on g.id = p.group_id
     join jotl97ayswo1_datasets d on d.id = r.dataset_id
     left join jotl97ayswo1_prompt_versions v on v.id = r.prompt_version_id
     ${where}
     order by r.started_at desc, r.id desc limit 50`,
    params
  );
  return NextResponse.json({ runs: rows.map((row) => ({ ...toRunRecord(row), promptName: row.prompt_name, promptGroupName: row.group_name, datasetName: row.dataset_name, versionName: row.version_name })) });
}

export async function POST(request: Request) {
  const body = await request.json();
  const provider = body.provider as Provider;
  if (provider !== 'claude' && provider !== 'codex') return NextResponse.json({ error: 'provider must be claude or codex' }, { status: 400 });
  if (!body.promptId || !body.datasetId || !body.systemPrompt) return NextResponse.json({ error: 'promptId, datasetId and systemPrompt are required' }, { status: 400 });

  const run = await executeEvaluationRun({
    promptId: String(body.promptId),
    datasetId: String(body.datasetId),
    provider,
    model: String(body.model || ''),
    systemPrompt: String(body.systemPrompt),
    runScope: body.runScope || 'single',
    caseIds: Array.isArray(body.caseIds) ? body.caseIds.map(String) : undefined,
    filters: body.filters || undefined,
    concurrency: Math.max(1, Math.min(10, Number(body.concurrency || 3))),
    retryCount: Math.max(0, Math.min(2, Number(body.retryCount ?? 1))),
  });
  return NextResponse.json({ run }, { status: 201 });
}
