import { NextResponse } from 'next/server';
import { queryOne } from '@/lib/db';
import { createPromptVersion, fetchPromptUnitsWithVersions, mapPromptUnit, syncPromptDraft } from '@/lib/prompt-store';
import { normalizeTags } from '@/lib/case-utils';
import { guardAdmin, guardMember } from '@/lib/current-user';
import { isLocalMockMode, mockPrompts } from '@/lib/mock-data';

// Prompt 单元列表（每个 Prompt 内置多个版本）
export async function GET(request: Request) {
  const denied = await guardMember(request);
  if (denied) return denied;

  if (isLocalMockMode()) return NextResponse.json({ prompts: mockPrompts });

  const prompts = await fetchPromptUnitsWithVersions();
  return NextResponse.json({ prompts });
}

// 新建 Prompt（单元）；可顺带创建首个版本（versionName + systemPrompt）
export async function POST(request: Request) {
  const denied = await guardAdmin(request);
  if (denied) return denied;
  const body = await request.json();
  const name = String(body.name || '').trim();
  if (!name) return NextResponse.json({ error: 'name is required' }, { status: 400 });

  const unit = await queryOne<Record<string, unknown>>(
    `insert into jotl97ayswo1_prompts (name, description, tags, draft_system_prompt, sort_order)
     values ($1, $2, $3, '', coalesce((select min(sort_order) - 1 from jotl97ayswo1_prompts), 0))
     returning *`,
    [name, body.description ? String(body.description) : null, normalizeTags(body.tags)]
  );
  if (!unit) return NextResponse.json({ error: 'Failed to create prompt' }, { status: 500 });

  // 可选：同步创建首个版本（如 1.0），让 Prompt 立即可在工作台选用
  if (body.systemPrompt != null || body.versionName != null) {
    await createPromptVersion({
      promptId: String(unit.id),
      versionName: String(body.versionName || '1.0'),
      systemPrompt: String(body.systemPrompt ?? ''),
      note: body.note ? String(body.note) : null,
    });
    await syncPromptDraft(String(unit.id));
  }

  const prompts = await fetchPromptUnitsWithVersions();
  const created = prompts.find((item) => item.id === unit.id) || mapPromptUnit(unit);
  return NextResponse.json({ prompt: created }, { status: 201 });
}
