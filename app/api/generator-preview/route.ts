import {guardAdmin} from '@/lib/current-user';
import {queryOne, queryRows} from '@/lib/db';
import {composeGenerator} from '@/lib/run-utils';
import {normalizeGeneratorFieldVisibility} from '@/lib/prompt-eval-types';
import {loadHistory, renderHistory} from '@/lib/failure-history';

export async function POST(request: Request) {
  const denied = await guardAdmin(request);
  if (denied) return denied;
  const body = await request.json();
  const error = (error:string) => Response.json({error}, {status:400});
  if (!body.datasetId) return error('请选择评测集');
  // 工作台的选项值为版本 ID，不使用单元草稿。
  const versionId = body.generatorPromptVersionId || body.generatorPromptId;
  const version = versionId ? await queryOne(
    'select prompt_id, system_prompt from jotl97ayswo1_prompt_versions where id = $1', [versionId]) : null;
  if (versionId && !version) return error('生成 Prompt 版本不存在，请重新选择');
  const cases = await queryRows(`select id, concat(sample_id, ' · v', version_no) as title
    from jotl97ayswo1_cases where dataset_id=$1 and testable=true order by sample_id, version_no desc`, [body.datasetId]);
  const caseId = body.caseId || cases[0]?.id;
  if (!caseId) return error('没有可预览的 Case');
  const row = await queryOne(`select * from jotl97ayswo1_cases where dataset_id=$1 and id=$2 and testable=true`, [body.datasetId, caseId]);
  if (!row) return error('Case 不存在或不可评测');
  const fields = normalizeGeneratorFieldVisibility(body.generatorFieldVisibility);
  const config = fields.historyConfig;
  const pool = config ? await loadHistory(body.datasetId, version?.prompt_id || null, String(body.model || ''), config) : [];
  const history = renderHistory(pool, String(row.sample_id), config);
  const turn = row.target_turn || {};
  const {system,messages,warnings} = composeGenerator(version?.system_prompt, {
    messages: row.messages || [], userPrompt: turn.user_prompt, originalText: turn.original_text || '',
    expectedBehavior: row.expected_behavior, problemTypes: row.problem_types || [], severity: row.severity,
    labelComment: row.label_comment, note: turn.note,
  }, fields, history);
  if (config && !history) warnings.push('排除当前 Case 后没有符合条件的历史样本');
  return Response.json({cases,caseId,system,messages:messages.filter(m => m.role !== 'system'),warnings});
}
