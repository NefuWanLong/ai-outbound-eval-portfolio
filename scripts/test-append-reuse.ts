#!/usr/bin/env node
/**
 * E2E：追加评测复用生成结果（POST /api/run-batches/[id]/append）
 *
 * 回归场景（用户反馈）：追加评测时应延用之前的生成模型结果，仅对评测模型追加。
 * 修复前：追加 Case 会把新 case 插入批次内每个 run 并各自独立跑第一步生成——
 * 同一生成配置 + case 被重复调用 N 次（浪费配额，且各 run 生成结果可能不一致）。
 * 修复：
 *   1. Case 追加共享 generationCache（同矩阵批次新建口径）：同一生成配置+case 只生成一次，
 *      其余 run 从缓存复用同一份生成结果
 *   2. processEvaluationRun 预置结果兼容只有 raw_model_output 非空的克隆行
 *
 * stub 网关给生成与评测返回可区分内容：生成固定「生成输出-<caseId>」且**计数**生成调用次数；
 * 评测固定返回 {"verdict": "通过"}。断言：N 个 run × M 个新 case 只发生 M 次生成调用。
 * 只创建/清理自建测试数据，不触碰真实数据；模型网关被 stub 拦截，不发外部请求。
 */
import { query, queryOne, queryRows } from '../lib/db';

// 生成调用计数：按 body.model 区分（生成=gen-stub，评测=judge-*；生成可能是 zero-shot 无 system 消息，不能按 system 区分）
let generatorCalls = 0;
let judgeCalls = 0;
const realFetch = global.fetch;
global.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
  const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
  if (url.includes('zhenguanyu.com/api/home/v2/user/info')) {
    return new Response(JSON.stringify({ data: { name: 'wanlongbj', realName: '万龙' } }), { status: 200 });
  }
  if (url.includes('/chat/completions') || url.includes('/models')) {
    let body: { messages?: Array<{ role: string; content: string }>; model?: string } = {};
    try { body = JSON.parse(String(init?.body || '{}')); } catch { /* ignore */ }
    if (body.model === 'gen-stub') {
      generatorCalls += 1;
      // 生成输出带上下文里的 case 标记（messages 里有 case-<n>），便于断言复用的是同一份
      const userMsg = (body.messages || []).find((m) => m.role === 'user');
      const caseTag = (userMsg?.content || '').match(/case-(\d+)/)?.[0] || 'case-x';
      return new Response(JSON.stringify({ choices: [{ message: { content: `生成输出-${caseTag}` } }] }), { status: 200 });
    }
    judgeCalls += 1;
    return new Response(JSON.stringify({ choices: [{ message: { content: '{"verdict": "通过"}' } }] }), { status: 200 });
  }
  throw new Error(`Unexpected network request blocked by test: ${new URL(url).pathname}`);
}) as typeof fetch;

let failed = 0;
function check(label: string, ok: boolean, extra = '') {
  if (!ok) failed += 1;
  console.log(`${ok ? '✓' : '✗'} ${label}${extra ? ` — ${extra}` : ''}`);
}

function sleep(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function main() {
  const { POST: appendRoute } = await import('../app/api/run-batches/[id]/append/route');

  // 真实 prompt/version 保证外键成立
  const prompt = await queryOne<{ id: string; draft_system_prompt: string | null }>(
    'select id, draft_system_prompt from jotl97ayswo1_prompts order by created_at limit 1'
  );
  const version = await queryOne<{ id: string }>(
    'select id from jotl97ayswo1_prompt_versions where prompt_id = $1 order by created_at desc limit 1',
    [prompt!.id]
  );

  // 临时 dataset + 2 条已有 case（run A/B 的存量 case）+ 1 条待追加 case
  const ds = await queryOne<{ id: string }>(
    `insert into jotl97ayswo1_datasets (name) values ('__append_reuse_e2e__') returning id`
  );
  const caseDbIds: string[] = [];
  for (let i = 0; i < 3; i++) {
    const c = await queryOne<{ id: string }>(
      `insert into jotl97ayswo1_cases
       (dataset_id, sample_id, status, testable, version_no, messages, target_turn, problem_types, severity, label_comment, expected_behavior)
       values ($1,$2,'ready',true,1,$3,$4,'{}','低',null,'礼貌回复')
       returning id`,
      [
        ds!.id,
        `ap_e2e_${i}`,
        JSON.stringify([{ role: 'user', content: `case-${i} 你好` }]),
        JSON.stringify({ user_prompt: '请回复用户', original_text: `case-${i} 原始回复`, note: '' }),
      ]
    );
    caseDbIds.push(c!.id);
  }

  // 批次：run A（judge=judge-a）已含 case0/case1；run B（judge=judge-b，同生成配置）稍后由追加接口创建
  const matrixBatchId = crypto.randomUUID();
  const runA = await queryOne<{ id: string }>(
    `insert into jotl97ayswo1_evaluation_runs
     (prompt_id, prompt_version_id, matrix_batch_id, dataset_id, model, generator_model, status, total_cases, testable_cases, actual_run_cases, concurrency, use_generator, generator_field_visibility, judge_field_visibility)
     values ($1,$2,$3,$4,'judge-a','gen-stub','completed',2,2,2,3,true,'{}','{}')
     returning id`,
    [prompt!.id, version!.id, matrixBatchId, ds!.id]
  );
  for (const i of [0, 1]) {
    await query(
      `insert into jotl97ayswo1_evaluation_run_items
       (run_id, case_db_id, case_id, status, generator_output, raw_model_output, generator_matched, judge_verdict)
       values ($1,$2,$3,'completed',$4,$4,null,'1')`,
      [runA!.id, caseDbIds[i], `ap_e2e_${i}`, `存量生成-case-${i}`]
    );
  }

  // 1) 追加模型 judge-b：应克隆 run A 的生成结果（存量 case 不再生成），只跑评测
  const reqModel = new Request(`http://localhost/api/run-batches/${matrixBatchId}/append`, {
    method: 'POST',
    headers: { cookie: 'session=e2e', 'content-type': 'application/json' },
    body: JSON.stringify({ models: ['judge-b'], baseRunId: String(runA!.id) }),
  });
  const resModel = await appendRoute(reqModel, { params: Promise.resolve({ id: matrixBatchId }) });
  const jsonModel = (await resModel.json().catch(() => ({}))) as { error?: string };
  check('追加模型返回 200', resModel.status === 200, JSON.stringify(jsonModel));

  const runB = await queryOne<{ id: string }>(
    `select id from jotl97ayswo1_evaluation_runs where matrix_batch_id = $1 and model = 'judge-b'`,
    [matrixBatchId]
  );
  check('judge-b run 已创建且归入同一批次', Boolean(runB), '');

  // 等 judge-b 后台跑完（stub 秒回）
  let bDone = false;
  for (let i = 0; i < 30; i++) {
    await sleep(500);
    const s = await queryOne<{ status: string }>('select status from jotl97ayswo1_evaluation_runs where id = $1', [runB!.id]);
    if (s?.status !== 'running') { bDone = true; break; }
  }
  check('judge-b 后台批跑收尾', bDone);

  const bItems = await queryRows<{ case_id: string; generator_output: string | null; raw_model_output: string | null; judge_verdict: string | null; status: string }>(
    'select case_id, generator_output, raw_model_output, judge_verdict, status from jotl97ayswo1_evaluation_run_items where run_id = $1 order by case_id',
    [runB!.id]
  );
  check(
    'judge-b 克隆了存量生成结果（与 run A 一致，不再重新生成）',
    bItems.length === 2 && bItems.every((i) => i.generator_output === `存量生成-case-${i.case_id.slice(-1)}`),
    JSON.stringify(bItems.map((i) => [i.case_id, i.generator_output]))
  );
  check('judge-b 评测完成且判定=通过（只跑了评测）', bItems.length === 2 && bItems.every((i) => i.status === 'completed' && i.judge_verdict === '1'), JSON.stringify(bItems.map((i) => i.judge_verdict)));

  // 2) 追加 case2 到批次内所有 run：同一生成配置，case2 的生成只能发生 1 次
  const genBefore = generatorCalls;
  const reqCase = new Request(`http://localhost/api/run-batches/${matrixBatchId}/append`, {
    method: 'POST',
    headers: { cookie: 'session=e2e', 'content-type': 'application/json' },
    body: JSON.stringify({ caseIds: [caseDbIds[2]] }),
  });
  const resCase = await appendRoute(reqCase, { params: Promise.resolve({ id: matrixBatchId }) });
  const jsonCase = (await resCase.json().catch(() => ({}))) as { error?: string };
  check('追加 Case 返回 200', resCase.status === 200, JSON.stringify(jsonCase));

  let aDone = false;
  for (let i = 0; i < 30; i++) {
    await sleep(500);
    const sa = await queryOne<{ status: string }>('select status from jotl97ayswo1_evaluation_runs where id = $1', [runA!.id]);
    const sb = await queryOne<{ status: string }>('select status from jotl97ayswo1_evaluation_runs where id = $1', [runB!.id]);
    if (sa?.status !== 'running' && sb?.status !== 'running') { aDone = true; break; }
  }
  check('追加 Case 后两个 run 后台批跑收尾', aDone);

  const a2 = await queryOne<{ generator_output: string | null; judge_verdict: string | null; status: string }>(
    `select generator_output, judge_verdict, status from jotl97ayswo1_evaluation_run_items where run_id = $1 and case_db_id = $2`,
    [runA!.id, caseDbIds[2]]
  );
  const b2 = await queryOne<{ generator_output: string | null; judge_verdict: string | null; status: string }>(
    `select generator_output, judge_verdict, status from jotl97ayswo1_evaluation_run_items where run_id = $1 and case_db_id = $2`,
    [runB!.id, caseDbIds[2]]
  );
  check('run A 对新 case 生成一次且评到通过', a2?.generator_output === '生成输出-case-2' && a2?.judge_verdict === '1', JSON.stringify(a2));
  check('run B 复用同一份生成结果（不是各自重新生成）', b2?.generator_output === '生成输出-case-2' && b2?.judge_verdict === '1', JSON.stringify(b2));
  check(`新 case 只发生 1 次生成调用（实际 ${generatorCalls - genBefore} 次）`, generatorCalls - genBefore === 1, `生成 ${generatorCalls - genBefore} / 评测 ${judgeCalls}`);

  const snapshots = await queryRows<{ generation_snapshot: import('../lib/generation-snapshot').GenerationSnapshot | null }>(
    'select generation_snapshot from jotl97ayswo1_evaluation_run_items where case_db_id = $1 order by created_at', [caseDbIds[2]]
  );
  check('共享缓存保留同一原始请求及来源', snapshots.length === 2 && snapshots.every(row => row.generation_snapshot?.attempts[0]?.status === 'response_received') && snapshots[0].generation_snapshot?.attempts[0]?.id === snapshots[1].generation_snapshot?.attempts[0]?.id);
  const legacy = await queryOne<{ generation_snapshot: unknown }>('select generation_snapshot from jotl97ayswo1_evaluation_run_items where run_id = $1 and case_db_id = $2', [runB!.id, caseDbIds[0]]);
  check('历史克隆不伪造请求', legacy?.generation_snapshot === null);
  const savedRun = await queryOne<Record<string, unknown>>('select * from jotl97ayswo1_evaluation_runs where id = $1', [runA!.id]);
  const savedItem = await queryOne<Record<string, unknown>>('select * from jotl97ayswo1_evaluation_run_items where run_id = $1 and case_db_id = $2', [runA!.id, caseDbIds[2]]);
  const { rerunRunItem: rerun } = await import('../lib/run-utils');
  const beforeReuse = generatorCalls;
  await rerun(savedRun!, savedItem!);
  check('默认重测复用生成', generatorCalls === beforeReuse);
  await rerun(savedRun!, savedItem!, true);
  check('显式强制重测才重新生成', generatorCalls === beforeReuse + 1);

  // 3) 克隆行只有 raw_model_output（历史数据形态）也能复用，不触发重新生成
  const runC = await queryOne<{ id: string }>(
    `insert into jotl97ayswo1_evaluation_runs
     (prompt_id, prompt_version_id, matrix_batch_id, dataset_id, model, generator_model, status, total_cases, testable_cases, actual_run_cases, concurrency, use_generator, generator_field_visibility, judge_field_visibility)
     values ($1,$2,$3,$4,'judge-c','gen-stub','completed',1,1,1,3,true,'{}','{}')
     returning id`,
    [prompt!.id, version!.id, matrixBatchId, ds!.id]
  );
  await query(
    `insert into jotl97ayswo1_evaluation_run_items
     (run_id, case_db_id, case_id, status, raw_model_output, judge_verdict)
     values ($1,$2,'ap_e2e_0','completed',$3,'0')`,
    [runC!.id, caseDbIds[0], `仅raw克隆-case-0`]
  );
  const genBefore3 = generatorCalls;
  const { rerunRunItem } = await import('../lib/run-utils');
  const runCRow = await queryOne<Record<string, unknown>>('select * from jotl97ayswo1_evaluation_runs where id = $1', [runC!.id]);
  const runCItem = await queryOne<Record<string, unknown>>('select * from jotl97ayswo1_evaluation_run_items where run_id = $1', [runC!.id]);
  // rerunRunItem 走 runSingleCaseEvaluation（完整重跑，会重新生成）—— 这里直接验证 processEvaluationRun 的预置分支：
  // 把 run C 的明细重置为 pending 并按 append 相同入口 processEvaluationRun 跑一遍
  await query(`update jotl97ayswo1_evaluation_run_items set status = 'pending' where run_id = $1`, [runC!.id]);
  await query(`update jotl97ayswo1_evaluation_runs set status = 'running' where id = $1`, [runC!.id]);
  const runUtils = await import('../lib/run-utils');
  const caseRow = await queryOne<Record<string, unknown>>('select * from jotl97ayswo1_cases where id = $1', [caseDbIds[0]]);
  await runUtils.processEvaluationRun(String(runC!.id), {
    promptId: prompt!.id,
    promptVersionId: version!.id,
    matrixBatchId,
    datasetId: ds!.id,
    model: 'judge-c',
    generatorModel: 'gen-stub',
    useGenerator: true,
    systemPrompt: 'judge-sys',
    generatorSystemPrompt: 'gen-sys',
    runScope: 'single' as never,
    concurrency: 1,
    retryCount: 1,
  }, [caseRow!]);
  const cItem = await queryOne<{ generator_output: string | null; judge_verdict: string | null; status: string }>(
    'select generator_output, judge_verdict, status from jotl97ayswo1_evaluation_run_items where run_id = $1',
    [runC!.id]
  );
  check(
    '只有 raw_model_output 的克隆行同样复用（不再重新生成）',
    cItem?.generator_output === '仅raw克隆-case-0' && generatorCalls - genBefore3 === 0 && cItem?.judge_verdict === '1',
    JSON.stringify({ item: cItem, genDelta: generatorCalls - genBefore3 })
  );

  // 清理
  if (process.env.KEEP) {
    console.log('KEEP=1 skip cleanup');
    process.exit(0);
  }
  await query('delete from jotl97ayswo1_datasets where id = $1', [ds!.id]);
  await query('delete from jotl97ayswo1_evaluation_runs where id = any($1::uuid[])', [[runA!.id, runB!.id, runC!.id]]);
  const leftoverRuns = await queryOne<{ count: string }>('select count(*)::int as count from jotl97ayswo1_evaluation_runs where matrix_batch_id = $1', [matrixBatchId]);
  const leftoverDs = await queryOne<{ count: string }>('select count(*)::int as count from jotl97ayswo1_datasets where id = $1', [ds!.id]);
  check('清理完成，测试数据无残留', Number(leftoverRuns?.count ?? 0) === 0 && Number(leftoverDs?.count ?? 0) === 0);

  console.log(failed === 0 ? '\n全部通过' : `\n${failed} 项失败`);
  process.exit(failed === 0 ? 0 : 1);
}

main().catch((e) => { console.error(e); process.exit(1); });
