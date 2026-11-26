import { NextResponse } from 'next/server';
import { query, queryRows } from '@/lib/db';
import { toRunRecord } from '@/lib/run-utils';
import { guardAdmin, guardMember } from '@/lib/current-user';

export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const denied = await guardMember(request);
  if (denied) return denied;

  const { id } = await params;
  const rows = await queryRows<Record<string, unknown>>(
    `select r.*, p.name as prompt_name, g.name as group_name, d.name as dataset_name, v.version_name
     from jotl97ayswo1_evaluation_runs r
     join jotl97ayswo1_prompts p on p.id = r.prompt_id
     left join jotl97ayswo1_prompt_groups g on g.id = p.group_id
     join jotl97ayswo1_datasets d on d.id = r.dataset_id
     left join jotl97ayswo1_prompt_versions v on v.id = r.prompt_version_id
     where coalesce(r.matrix_batch_id, r.id) = $1::uuid
     order by p.name asc, r.model asc, r.started_at desc`,
    [id]
  );

  if (rows.length === 0) {
    return NextResponse.json({ error: 'Batch not found' }, { status: 404 });
  }

  const runs = rows.map((row) => ({
    ...toRunRecord(row),
    promptName: row.prompt_name,
    promptGroupName: row.group_name,
    datasetName: row.dataset_name,
    versionName: row.version_name,
  }));

  const promptNames = Array.from(new Set(runs.map((run) => String(run.promptName || '-'))));
  const models = Array.from(new Set(runs.map((run) => run.model))).map((model) => ({ key: model, model }));
  const totalActual = runs.reduce((sum, run) => sum + run.actualRunCases, 0);
  const totalMatched = runs.reduce((sum, run) => sum + run.matchedCases, 0);
  const accuracy = totalActual > 0 ? totalMatched / totalActual : null;

  return NextResponse.json({
    batch: {
      id,
      datasetName: runs[0].datasetName,
      runCount: runs.length,
      promptCount: promptNames.length,
      modelCount: models.length,
      promptNames,
      models,
      actualRunCases: totalActual,
      matchedCases: totalMatched,
      accuracy,
      startedAt: runs.reduce((min, run) => (!min || run.startedAt < min ? run.startedAt : min), runs[0].startedAt),
      finishedAt: runs.every((run) => run.finishedAt) ? runs.reduce<string | null>((max, run) => (!max || (run.finishedAt && run.finishedAt > max) ? run.finishedAt : max), runs[0].finishedAt) : null,
      status: runs.some((run) => run.status === 'running' || run.status === 'pending') ? 'running' : runs.some((run) => run.status === 'failed') ? 'failed' : 'completed',
    },
    runs,
  });
}

export async function DELETE(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const denied = await guardAdmin(request);
  if (denied) return denied;
  const { id } = await params;
  const result = await query(
    'delete from jotl97ayswo1_evaluation_runs where coalesce(matrix_batch_id, id) = $1::uuid',
    [id]
  );
  return NextResponse.json({ success: true, deleted: result.rowCount ?? 0 });
}

export async function PATCH(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const denied = await guardMember(request);
  if (denied) return denied;

  const { id } = await params;
  const { name } = await request.json();

  if (typeof name !== 'string') {
    return NextResponse.json({ error: 'Name must be a string' }, { status: 400 });
  }

  const trimmedName = name.trim();
  const result = await query(
    `update jotl97ayswo1_evaluation_runs
     set name = $1
     where coalesce(matrix_batch_id, id) = $2::uuid`,
    [trimmedName || null, id]
  );

  return NextResponse.json({
    success: true,
    updatedCount: result.rowCount ?? 0,
    name: trimmedName || null
  });
}
