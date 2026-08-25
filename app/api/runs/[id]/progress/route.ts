import { NextResponse } from 'next/server';
import { queryOne } from '@/lib/db';
import { guardMember } from '@/lib/current-user';

export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const denied = await guardMember(request);
  if (denied) return denied;

  const { id } = await params;
  const run = await queryOne<Record<string, unknown>>(
    `select
       r.id,
       r.status,
       r.total_cases,
       r.testable_cases,
       r.actual_run_cases,
       r.matched_cases,
       r.mismatched_cases,
       r.parse_failed_cases,
       r.api_failed_cases,
       r.skipped_cases,
       r.accuracy,
       r.started_at,
       r.finished_at,
       count(i.*)::int as item_count,
       count(*) filter (where i.status = 'running')::int as running_items,
       count(*) filter (where i.status = 'retrying')::int as retrying_items,
       count(*) filter (where i.status = 'pending')::int as pending_items,
       count(*) filter (where i.status = 'completed')::int as completed_items,
       count(*) filter (where i.status = 'parse_failed')::int as parse_failed_items,
       count(*) filter (where i.status = 'failed')::int as failed_items,
       count(*) filter (where i.matched is true)::int as matched_items,
       count(*) filter (where i.matched is false)::int as mismatched_items
     from jotl97ayswo1_evaluation_runs r
     left join jotl97ayswo1_evaluation_run_items i on i.run_id = r.id
     where r.id = $1
     group by r.id`,
    [id]
  );

  if (!run) return NextResponse.json({ error: 'Run not found' }, { status: 404 });

  return NextResponse.json({
    run: {
      id: String(run.id),
      status: String(run.status),
      totalCases: Number(run.total_cases || 0),
      testableCases: Number(run.testable_cases || 0),
      actualRunCases: Number(run.actual_run_cases || 0),
      matchedCases: Number(run.matched_cases || 0),
      mismatchedCases: Number(run.mismatched_cases || 0),
      parseFailedCases: Number(run.parse_failed_cases || 0),
      apiFailedCases: Number(run.api_failed_cases || 0),
      skippedCases: Number(run.skipped_cases || 0),
      accuracy: run.accuracy === null ? null : Number(run.accuracy),
      startedAt: run.started_at ? String(run.started_at) : null,
      finishedAt: run.finished_at ? String(run.finished_at) : null,
    },
    progress: {
      total: Number(run.item_count || 0),
      running: Number(run.running_items || 0) + Number(run.retrying_items || 0),
      pending: Number(run.pending_items || 0),
      completed: Number(run.completed_items || 0),
      matched: Number(run.matched_items || 0),
      mismatched: Number(run.mismatched_items || 0),
      parseFailed: Number(run.parse_failed_items || 0),
      failed: Number(run.failed_items || 0),
    },
  });
}
