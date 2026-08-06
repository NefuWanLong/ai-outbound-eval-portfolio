import { NextResponse } from 'next/server';
import { queryRows } from '@/lib/db';

type Provider = 'claude' | 'codex';

type Combo = {
  key: string;
  provider: Provider;
  model: string;
};

function parseList(value: string | null) {
  return (value || '')
    .split(',')
    .map((item) => item.trim())
    .filter(Boolean);
}

function parseModels(value: string | null): Combo[] {
  return parseList(value).map((item) => {
    const [providerPart, ...modelParts] = item.split(':');
    const model = modelParts.join(':');
    const provider: Provider = providerPart === 'claude' ? 'claude' : 'codex';
    return {
      key: `${provider}:${model}`,
      provider,
      model,
    };
  }).filter((item) => item.model);
}

function formatCellKey(versionId: string, comboKey: string) {
  return `${versionId}__${comboKey}`;
}

export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  const datasetId = searchParams.get('datasetId');
  const versionIds = parseList(searchParams.get('versionIds'));
  const combos = parseModels(searchParams.get('models'));

  if (!datasetId) return NextResponse.json({ error: 'datasetId is required' }, { status: 400 });
  if (versionIds.length === 0) return NextResponse.json({ error: 'versionIds is required' }, { status: 400 });
  if (combos.length === 0) return NextResponse.json({ error: 'models is required' }, { status: 400 });

  const versions = await queryRows<Record<string, unknown>>(
    `select v.id, v.prompt_id, v.version_name, v.version_type, v.created_at, p.name as prompt_name
     from jotl97ayswo1_prompt_versions v
     join jotl97ayswo1_prompts p on p.id = v.prompt_id
     where v.id::text = any($1::text[])
     order by p.updated_at desc, v.created_at desc`,
    [versionIds]
  );

  const modelKeys = combos.map((item) => item.key);
  const runs = await queryRows<Record<string, unknown>>(
    `with ranked as (
       select r.*,
         concat(r.provider, ':', r.model) as model_key,
         row_number() over (
           partition by r.prompt_version_id, r.provider, r.model
           order by r.started_at desc, r.id desc
         ) as rn
       from jotl97ayswo1_evaluation_runs r
       where r.status = 'completed'
         and r.dataset_id::text = $1
         and r.prompt_version_id::text = any($2::text[])
         and concat(r.provider, ':', r.model) = any($3::text[])
     )
     select * from ranked where rn = 1
     order by started_at desc, id desc`,
    [datasetId, versionIds, modelKeys]
  );

  const runIds = runs.map((run) => String(run.id));
  const items = runIds.length > 0
    ? await queryRows<Record<string, unknown>>(
        `select i.*, c.csv_description, c.csv_source_trace_url
         from jotl97ayswo1_evaluation_run_items i
         left join jotl97ayswo1_cases c on c.id = i.case_db_id
         where i.run_id::text = any($1::text[])
         order by nullif(regexp_replace(i.case_id, '\\D', '', 'g'), '')::int nulls last, i.case_id asc`,
        [runIds]
      )
    : [];

  const runByCell = new Map<string, Record<string, unknown>>();
  for (const run of runs) {
    const key = formatCellKey(String(run.prompt_version_id), `${run.provider}:${run.model}`);
    runByCell.set(key, run);
  }

  const matrix = versions.map((version) => ({
    versionId: String(version.id),
    versionName: String(version.version_name),
    promptName: String(version.prompt_name),
    versionType: String(version.version_type),
    createdAt: String(version.created_at),
    cells: combos.map((combo) => {
      const run = runByCell.get(formatCellKey(String(version.id), combo.key));
      return {
        key: combo.key,
        provider: combo.provider,
        model: combo.model,
        runId: run ? String(run.id) : null,
        accuracy: run?.accuracy === null || run?.accuracy === undefined ? null : Number(run.accuracy),
        matchedCases: run ? Number(run.matched_cases || 0) : 0,
        actualRunCases: run ? Number(run.actual_run_cases || 0) : 0,
        parseFailedCases: run ? Number(run.parse_failed_cases || 0) : 0,
        apiFailedCases: run ? Number(run.api_failed_cases || 0) : 0,
        startedAt: run?.started_at ? String(run.started_at) : null,
      };
    }),
  }));

  const itemMap = new Map<string, Record<string, unknown>>();
  for (const item of items) {
    const run = runs.find((candidate) => String(candidate.id) === String(item.run_id));
    if (!run) continue;
    const cellKey = formatCellKey(String(run.prompt_version_id), `${run.provider}:${run.model}`);
    itemMap.set(`${item.case_id}__${cellKey}`, item);
  }

  const caseIds = Array.from(new Set(items.map((item) => String(item.case_id)))).sort((a, b) => {
    const an = Number(a.replace(/\D/g, ''));
    const bn = Number(b.replace(/\D/g, ''));
    if (Number.isFinite(an) && Number.isFinite(bn) && an !== bn) return an - bn;
    return a.localeCompare(b);
  });

  const cellKeys = versions.flatMap((version) => combos.map((combo) => formatCellKey(String(version.id), combo.key)));
  const baselineKey = cellKeys.find((key) => Array.from(itemMap.keys()).some((itemKey) => itemKey.endsWith(`__${key}`))) || cellKeys[0] || '';

  const caseRows = caseIds.map((caseId) => {
    const cells: Record<string, unknown> = {};
    let correctCount = 0;
    let wrongCount = 0;
    let availableCount = 0;
    let expectedLabel: string | null = null;
    let correctAnswer: string | null = null;
    let sourceTraceUrl: string | null = null;

    for (const cellKey of cellKeys) {
      const item = itemMap.get(`${caseId}__${cellKey}`);
      if (!item) {
        cells[cellKey] = { available: false };
        continue;
      }
      availableCount += 1;
      if (item.matched === true) correctCount += 1;
      if (item.matched === false) wrongCount += 1;
      expectedLabel ||= item.expected_label ? String(item.expected_label) : null;
      correctAnswer ||= item.csv_description ? String(item.csv_description) : null;
      sourceTraceUrl ||= item.csv_source_trace_url ? String(item.csv_source_trace_url) : null;
      cells[cellKey] = {
        available: true,
        runId: String(item.run_id),
        expectedLabel: item.expected_label ? String(item.expected_label) : null,
        predictedLabel: item.predicted_label ? String(item.predicted_label) : null,
        matched: item.matched === null ? null : item.matched === true,
        status: String(item.status),
        rawModelOutput: item.raw_model_output ? String(item.raw_model_output) : null,
        errorMessage: item.error_message ? String(item.error_message) : null,
        latencyMs: item.latency_ms === null ? null : Number(item.latency_ms),
      };
    }

    const baseline = cells[baselineKey] as { available?: boolean; matched?: boolean | null } | undefined;
    return {
      caseId,
      expectedLabel,
      correctAnswer,
      sourceTraceUrl,
      cells,
      availableCount,
      correctCount,
      wrongCount,
      allCorrect: availableCount > 0 && correctCount === availableCount,
      allWrong: availableCount > 0 && wrongCount === availableCount,
      hasDisagreement: correctCount > 0 && wrongCount > 0,
      baselineMatched: baseline?.available ? baseline.matched === true : null,
    };
  });

  const groups = {
    allCorrect: caseRows.filter((row) => row.allCorrect),
    allWrong: caseRows.filter((row) => row.allWrong),
    disagreement: caseRows.filter((row) => row.hasDisagreement),
    baselineLost: caseRows.filter((row) => row.baselineMatched === true && row.hasDisagreement),
    baselineWon: caseRows.filter((row) => row.baselineMatched === false && row.hasDisagreement),
  };

  return NextResponse.json({
    versions: versions.map((version) => ({
      id: String(version.id),
      promptId: String(version.prompt_id),
      promptName: String(version.prompt_name),
      versionName: String(version.version_name),
      versionType: String(version.version_type),
      createdAt: String(version.created_at),
    })),
    models: combos,
    matrix,
    caseRows,
    groups: {
      allCorrect: groups.allCorrect.length,
      allWrong: groups.allWrong.length,
      disagreement: groups.disagreement.length,
      baselineLost: groups.baselineLost.length,
      baselineWon: groups.baselineWon.length,
    },
    groupSamples: {
      allCorrect: groups.allCorrect.slice(0, 20),
      allWrong: groups.allWrong.slice(0, 20),
      disagreement: groups.disagreement.slice(0, 50),
      baselineLost: groups.baselineLost.slice(0, 50),
      baselineWon: groups.baselineWon.slice(0, 50),
    },
  });
}
