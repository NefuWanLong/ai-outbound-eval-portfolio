import { NextResponse } from 'next/server';
import { queryOne, queryRows } from '@/lib/db';
import { mapRunItem, toRunRecord } from '@/lib/run-utils';
import { guardAdmin, guardMember } from '@/lib/current-user';

export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const denied = await guardMember(request);
  if (denied) return denied;

  const { id } = await params;
  const run = await queryOne<Record<string, unknown>>(
    `select
       r.*,
       p.name as prompt_name,
       g.name as group_name,
       p.description as prompt_description,
       d.name as dataset_name,
       d.description as dataset_description,
       v.version_name,
       v.version_type,
       v.note as version_note,
       v.created_at as version_created_at
     from jotl97ayswo1_evaluation_runs r
     join jotl97ayswo1_prompts p on p.id = r.prompt_id
     left join jotl97ayswo1_prompt_groups g on g.id = p.group_id
     join jotl97ayswo1_datasets d on d.id = r.dataset_id
     left join jotl97ayswo1_prompt_versions v on v.id = r.prompt_version_id
     where r.id = $1`,
    [id]
  );
  if (!run) return NextResponse.json({ error: 'Run not found' }, { status: 404 });

  const items = await queryRows<Record<string, unknown>>(
    `select
       i.*,
       c.csv_description,
       c.csv_ground_truth,
       c.csv_source_trace_url,
       c.case_json,
       c.status as case_status,
       c.testable as case_testable
     from jotl97ayswo1_evaluation_run_items i
     left join jotl97ayswo1_cases c on c.id = i.case_db_id
     where i.run_id = $1
     order by
       regexp_replace(i.case_id, '\\d+', '', 'g') asc,
       coalesce(nullif(substring(i.case_id from '(\\d+)$'), '')::int, 0) asc,
       i.case_id asc,
       i.id asc`,
    [id]
  );

  return NextResponse.json({
    run: {
      ...toRunRecord(run),
      promptName: run.prompt_name,
      promptGroupName: run.group_name,
      promptDescription: run.prompt_description,
      datasetName: run.dataset_name,
      datasetDescription: run.dataset_description,
      versionName: run.version_name,
      versionType: run.version_type,
      versionNote: run.version_note,
      versionCreatedAt: run.version_created_at,
    },
    items: items.map((row) => ({
      ...mapRunItem(row),
      caseJson: row.case_json ?? null,
      correctAnswer: row.csv_description ? String(row.csv_description) : null,
      note: row.csv_ground_truth ? String(row.csv_ground_truth) : null,
      sourceTraceUrl: row.csv_source_trace_url ? String(row.csv_source_trace_url) : null,
      caseStatus: row.case_status ? String(row.case_status) : null,
      caseTestable: row.case_testable === true,
    })),
  });
}

export async function DELETE(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const denied = await guardAdmin(request);
  if (denied) return denied;
  const { id } = await params;
  await queryOne('delete from jotl97ayswo1_evaluation_runs where id = $1 returning id', [id]);
  return NextResponse.json({ success: true });
}
