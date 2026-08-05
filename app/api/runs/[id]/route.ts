import { NextResponse } from 'next/server';
import { queryOne, queryRows } from '@/lib/db';
import { mapRunItem, toRunRecord } from '@/lib/run-utils';

export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const run = await queryOne<Record<string, unknown>>('select * from jotl97ayswo1_evaluation_runs where id = $1', [id]);
  if (!run) return NextResponse.json({ error: 'Run not found' }, { status: 404 });
  const items = await queryRows<Record<string, unknown>>(
    'select * from jotl97ayswo1_evaluation_run_items where run_id = $1 order by created_at asc',
    [id]
  );
  return NextResponse.json({ run: toRunRecord(run), items: items.map(mapRunItem) });
}

export async function DELETE(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  await queryOne('delete from jotl97ayswo1_evaluation_runs where id = $1 returning id', [id]);
  return NextResponse.json({ success: true });
}
