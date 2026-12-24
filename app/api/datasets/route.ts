import { NextResponse } from 'next/server';
import { queryOne, queryRows } from '@/lib/db';
import { normalizeTags } from '@/lib/case-utils';
import { guardAdmin, guardMember } from '@/lib/current-user';
import { isLocalMockMode, mockDatasets } from '@/lib/mock-data';

function mapDataset(row: Record<string, unknown>) {
  return {
    id: row.id,
    name: row.name,
    description: row.description,
    tags: row.tags || [],
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    totalCases: Number(row.total_cases || 0),
    readyCases: Number(row.ready_cases || 0),
    missingJsonCases: Number(row.missing_json_cases || 0),
    missingLabelCases: Number(row.missing_label_cases || 0),
    invalidCases: Number(row.invalid_cases || 0),
  };
}

export async function GET(request: Request) {
  const denied = await guardMember(request);
  if (denied) return denied;

  if (isLocalMockMode()) return NextResponse.json({ datasets: mockDatasets });

  try {
    const rows = await queryRows<Record<string, unknown>>(
      `select d.*,
      count(c.id)::int as total_cases,
      count(c.id) filter (where c.status = 'ready')::int as ready_cases,
      count(c.id) filter (where c.status = 'missing_json')::int as missing_json_cases,
      count(c.id) filter (where c.status = 'missing_label')::int as missing_label_cases,
      count(c.id) filter (where c.status in ('invalid_json','invalid_label','duplicate_pending'))::int as invalid_cases
     from jotl97ayswo1_datasets d
     left join jotl97ayswo1_cases c on c.dataset_id = d.id
     group by d.id
     order by d.updated_at desc`
    );
    return NextResponse.json({ datasets: rows.map(mapDataset) });
  } catch (error) {
    console.error('[api/datasets] GET failed:', error);
    return NextResponse.json(
      { error: error instanceof Error ? error.message : '加载 Dataset 失败' },
      { status: 500 }
    );
  }
}

export async function POST(request: Request) {
  const denied = await guardAdmin(request);
  if (denied) return denied;
  const body = await request.json();
  const name = String(body.name || '').trim();
  if (!name) return NextResponse.json({ error: 'name is required' }, { status: 400 });

  const dataset = await queryOne<Record<string, unknown>>(
    `insert into jotl97ayswo1_datasets (name, description, tags) values ($1,$2,$3) returning *, 0::int as total_cases, 0::int as ready_cases, 0::int as missing_json_cases, 0::int as missing_label_cases, 0::int as invalid_cases`,
    [name, body.description ? String(body.description) : null, normalizeTags(body.tags)]
  );
  return NextResponse.json({ dataset: mapDataset(dataset || {}) }, { status: 201 });
}
