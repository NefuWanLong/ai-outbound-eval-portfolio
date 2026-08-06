import { NextResponse } from 'next/server';
import { queryOne, queryRows } from '@/lib/db';
import { executeEvaluationRun } from '@/lib/run-utils';
import type { Provider } from '@/lib/model-gateway';

type MatrixModelInput = {
  provider: Provider;
  model: string;
};

type PromptVersionInput = {
  promptId: string;
  promptVersionId: string;
};

function isProvider(value: unknown): value is Provider {
  return value === 'claude' || value === 'codex';
}

export async function POST(request: Request) {
  const body = await request.json();
  const datasetId = String(body.datasetId || '');
  const promptVersions = Array.isArray(body.promptVersions) ? (body.promptVersions as PromptVersionInput[]) : [];
  const models = Array.isArray(body.models) ? (body.models as MatrixModelInput[]) : [];

  if (!datasetId) return NextResponse.json({ error: 'datasetId is required' }, { status: 400 });
  if (promptVersions.length === 0) return NextResponse.json({ error: 'promptVersions is required' }, { status: 400 });
  if (models.length === 0) return NextResponse.json({ error: 'models is required' }, { status: 400 });

  const normalizedVersions = promptVersions
    .map((item) => ({ promptId: String(item.promptId || ''), promptVersionId: String(item.promptVersionId || '') }))
    .filter((item) => item.promptId && item.promptVersionId);
  const normalizedModels = models
    .map((item) => ({ provider: item.provider, model: String(item.model || '') }))
    .filter((item): item is MatrixModelInput => isProvider(item.provider) && Boolean(item.model));

  if (normalizedVersions.length === 0) return NextResponse.json({ error: 'No valid prompt versions selected' }, { status: 400 });
  if (normalizedModels.length === 0) return NextResponse.json({ error: 'No valid models selected' }, { status: 400 });

  const totalRuns = normalizedVersions.length * normalizedModels.length;
  if (totalRuns > 24) {
    return NextResponse.json({ error: '一次最多运行 24 个 Prompt Version × Model 组合，请减少选择数量' }, { status: 400 });
  }

  const concurrency = Math.max(1, Math.min(10, Number(body.concurrency || 3)));
  const retryCount = Math.max(0, Math.min(2, Number(body.retryCount ?? 1)));
  const runScope = body.runScope || 'all';
  const caseIds = Array.isArray(body.caseIds) ? body.caseIds.map(String) : undefined;
  const filters = body.filters || undefined;

  const runs = [];
  for (const versionInput of normalizedVersions) {
    const version = await queryOne<Record<string, unknown>>(
      `select v.*, p.id as prompt_id
       from jotl97ayswo1_prompt_versions v
       join jotl97ayswo1_prompts p on p.id = v.prompt_id
       where v.id = $1 and p.id = $2`,
      [versionInput.promptVersionId, versionInput.promptId]
    );
    if (!version) {
      return NextResponse.json({ error: `Prompt version not found: ${versionInput.promptVersionId}` }, { status: 404 });
    }

    for (const modelInput of normalizedModels) {
      const run = await executeEvaluationRun({
        promptId: versionInput.promptId,
        promptVersionId: versionInput.promptVersionId,
        datasetId,
        provider: modelInput.provider,
        model: modelInput.model,
        systemPrompt: String(version.system_prompt || ''),
        runScope,
        caseIds,
        filters,
        concurrency,
        retryCount,
        versionMode: 'existing',
      });
      runs.push(run);
    }
  }

  const ids = runs.map((run) => run.id);
  const detailRows = ids.length
    ? await queryRows<Record<string, unknown>>(
        `select r.*, p.name as prompt_name, d.name as dataset_name, v.version_name
         from jotl97ayswo1_evaluation_runs r
         join jotl97ayswo1_prompts p on p.id = r.prompt_id
         join jotl97ayswo1_datasets d on d.id = r.dataset_id
         join jotl97ayswo1_prompt_versions v on v.id = r.prompt_version_id
         where r.id = any($1::uuid[])
         order by r.started_at desc, r.id desc`,
        [ids]
      )
    : [];

  return NextResponse.json({ runs, details: detailRows }, { status: 201 });
}
