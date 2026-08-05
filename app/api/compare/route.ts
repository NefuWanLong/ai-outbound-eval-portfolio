import { NextResponse } from 'next/server';
import { queryRows } from '@/lib/db';

export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  const datasetId = searchParams.get('datasetId');
  const promptId = searchParams.get('promptId');

  const values: unknown[] = [];
  const conditions: string[] = ["r.status = 'completed'"];
  if (datasetId) {
    values.push(datasetId);
    conditions.push(`r.dataset_id = $${values.length}`);
  }
  if (promptId) {
    values.push(promptId);
    conditions.push(`r.prompt_id = $${values.length}`);
  }

  const runs = await queryRows<Record<string, unknown>>(
    `select r.id, r.provider, r.model, r.accuracy, r.matched_cases, r.actual_run_cases, r.started_at,
      p.name as prompt_name, v.version_name, d.name as dataset_name
     from jotl97ayswo1_evaluation_runs r
     join jotl97ayswo1_prompts p on p.id = r.prompt_id
     join jotl97ayswo1_prompt_versions v on v.id = r.prompt_version_id
     join jotl97ayswo1_datasets d on d.id = r.dataset_id
     where ${conditions.join(' and ')}
     order by r.started_at desc
     limit 30`,
    values
  );

  const matrix: Record<string, Record<string, number | null>> = {};
  for (const run of runs) {
    const key = `${run.version_name}`;
    matrix[key] ||= {};
    matrix[key][String(run.provider)] = run.accuracy === null ? null : Number(run.accuracy);
  }

  return NextResponse.json({ runs, matrix });
}
