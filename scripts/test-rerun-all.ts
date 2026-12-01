#!/usr/bin/env node
/**
 * E2E：整批重跑（POST /api/runs/[id]/rerun-all）
 *
 * 回归场景：route 里批量 UPDATE 误用 `any($1::text[])`，而 run_items.id 是 uuid，
 * Postgres 无 `uuid = text` 运算符 → 500「整批重新运行失败」。
 * 修复为 `any($1::uuid[])` 后重放真实 handler 验证：
 * 1. POST 返回 200（不再 500），明细被标 running、run 置回 running
 * 2. 后台批跑真实执行（stub 模型网关），明细回到终态、run 收尾 completed
 * 3. rerun-failed 的同类 cast 一并回归（批量标 running 那条 SQL）
 *
 * 只创建/清理自建测试数据（dataset/run/run_items + 3 条 case），不触碰真实数据；
 * 模型网关调用被 stub 拦截，不发外部请求。
 */
import { query, queryOne, queryRows } from '../lib/db';

// 只拦截公司用户信息接口（管理员放行）与模型网关（返回固定生成/评判结果）；其余 fetch 透传
const realFetch = global.fetch;
global.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
  const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
  if (url.includes('zhenguanyu.com/api/home/v2/user/info')) {
    return new Response(JSON.stringify({ data: { name: 'wanlongbj', realName: '万龙' } }), { status: 200 });
  }
  if (url.includes('nlp.zhenguanyu.com') || url.includes('model.zhenguanyu.com')) {
    return new Response(JSON.stringify({ choices: [{ message: { content: '{"verdict": "通过"}' } }] }), { status: 200 });
  }
  return realFetch(input as Request, init);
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
  const { POST: rerunAllRoute } = await import('../app/api/runs/[id]/rerun-all/route');
  const { POST: rerunFailedRoute } = await import('../app/api/runs/[id]/rerun-failed/route');

  // 真实 prompt/version 保证外键与 rerunRunItem 的版本回查成立
  const prompt = await queryOne<{ id: string; draft_system_prompt: string | null }>(
    'select id, draft_system_prompt from jotl97ayswo1_prompts order by created_at limit 1'
  );
  const version = await queryOne<{ id: string }>(
    'select id from jotl97ayswo1_prompt_versions where prompt_id = $1 order by created_at desc limit 1',
    [prompt!.id]
  );

  // 自建临时 dataset + 3 条 testable case（case_db_id 是 uuid，必须真插）
  const ds = await queryOne<{ id: string }>(
    `insert into jotl97ayswo1_datasets (name) values ('__rerun_all_e2e__') returning id`
  );
  const caseIds: string[] = [];
  for (let i = 0; i < 3; i++) {
    const c = await queryOne<{ id: string }>(
      `insert into jotl97ayswo1_cases
       (dataset_id, sample_id, status, testable, version_no, messages, target_turn, problem_types, severity, label_comment, expected_behavior)
       values ($1,$2,'ready',true,1,$3,$4,'{}','低',null,'礼貌回复')
       returning id`,
      [
        ds!.id,
        `rr_e2e_${i}`,
        JSON.stringify([{ role: 'user', content: '你好' }]),
        JSON.stringify({ user_prompt: '请回复用户', original_text: '你好', note: '' }),
      ]
    );
    caseIds.push(c!.id);
  }

  // 建一条 completed run：2 条已完成 + 1 条 skipped（skipped 也要被整批重跑覆盖）
  // use_generator=false：评判对象直接用 original_text，只发起一次评测模型调用（stub 网关即命中）
  const run = await queryOne<{ id: string }>(
    `insert into jotl97ayswo1_evaluation_runs
     (prompt_id, prompt_version_id, dataset_id, model, status, matrix_batch_id, total_cases, matched_cases, mismatched_cases, undecided_cases, actual_run_cases, concurrency, use_generator)
     values ($1,$2,$3,'test-model','completed',$4,3,1,1,0,2,3,false)
     returning id`,
    [prompt!.id, version!.id, ds!.id, crypto.randomUUID()]
  );
  const runId = run!.id;
  for (let i = 0; i < 2; i++) {
    await query(
      `insert into jotl97ayswo1_evaluation_run_items (run_id, case_db_id, case_id, status, judge_verdict)
       values ($1,$2,$3,'completed',$4)`,
      [runId, caseIds[i], `rr_e2e_${i}`, i === 0 ? '1' : '0']
    );
  }
  await query(
    `insert into jotl97ayswo1_evaluation_run_items (run_id, case_db_id, case_id, status)
     values ($1,$2,'rr_e2e_2','skipped')`,
    [runId, caseIds[2]]
  );
  console.log(`测试 run=${runId.slice(0, 8)}（2 completed + 1 skipped）`);

  // 1) 整批重跑：必须 200（修复前这里 500 uuid = text）
  const req = new Request(`http://localhost/api/runs/${runId}/rerun-all`, {
    method: 'POST',
    headers: { cookie: 'session=e2e' },
  });
  const res = await rerunAllRoute(req, { params: Promise.resolve({ id: runId }) });
  const json = (await res.json().catch(() => ({}))) as { rerunCount?: number; error?: string };
  check('POST rerun-all 返回 200（不再 500 uuid = text）', res.status === 200, JSON.stringify(json));
  check('rerunCount = 3（skipped 也参与）', json.rerunCount === 3, `实际 ${json.rerunCount}`);

  // 2) 发起瞬间：3 条明细标 running、run 置回 running
  // （stub 网关秒回，单条 case 可能瞬间跑到 completed；只要求没有明细被 500 卡在旧终态）
  const earlyItems = await queryRows<{ status: string }>(
    'select status from jotl97ayswo1_evaluation_run_items where run_id = $1',
    [runId]
  );
  check(
    '发起后明细进入 running/终态（未被 500 卡住）',
    earlyItems.length === 3 && earlyItems.every((i) => ['running', 'completed', 'parse_failed', 'failed'].includes(i.status)),
    `状态 ${earlyItems.map((i) => i.status).join(',')}`
  );
  const earlyRun = await queryOne<{ status: string }>('select status from jotl97ayswo1_evaluation_runs where id = $1', [runId]);
  check('run 置回 running', earlyRun?.status === 'running');

  // 3) 等后台批跑收尾（stub 网关秒回，最多等 15s）
  let finalRun: { status: string } | null = null;
  for (let i = 0; i < 30; i++) {
    await sleep(500);
    finalRun = await queryOne<{ status: string }>('select status from jotl97ayswo1_evaluation_runs where id = $1', [runId]);
    if (finalRun?.status === 'completed') break;
  }
  check('后台批跑收尾 run=completed', finalRun?.status === 'completed', `实际 ${finalRun?.status}`);
  const finalItems = await queryRows<{ case_id: string; status: string; judge_verdict: string | null; error_message: string | null }>(
    'select status, judge_verdict, error_message from jotl97ayswo1_evaluation_run_items where run_id = $1 order by case_id',
    [runId]
  );
  const completedCount = finalItems.filter((i) => i.status === 'completed').length;
  check('3 条明细全部回到 completed 终态', completedCount === 3, `completed=${completedCount}`);
  check('judge_verdict 已写入新结果', finalItems.every((i) => i.judge_verdict === '1'), `verdicts=${finalItems.map((i) => i.judge_verdict).join(',')}`);
  for (const i of finalItems) {
    if (i.status !== 'completed') console.log(`[debug] ${i.case_id} ${i.status} :: ${i.error_message}`);
  }
  if (process.env.DEBUG) {
    const dbg = await queryRows<{ case_id: string; judge_output: string | null; raw_model_output: string | null }>(
      'select case_id, judge_output, raw_model_output from jotl97ayswo1_evaluation_run_items where run_id = $1',
      [runId]
    );
    for (const r of dbg) console.log(`[raw] ${r.case_id} judge=${(r.judge_output || '').slice(0, 120)} raw=${(r.raw_model_output || '').slice(0, 120)}`);
  }

  // 4) rerun-failed 同类 cast 回归：把 1 条明细标 failed，走 rerun-failed
  await query(
    `update jotl97ayswo1_evaluation_run_items set status = 'failed', judge_verdict = '!' where run_id = $1 and case_id = 'rr_e2e_2'`,
    [runId]
  );
  const req2 = new Request(`http://localhost/api/runs/${runId}/rerun-failed`, {
    method: 'POST',
    headers: { cookie: 'session=e2e' },
  });
  const res2 = await rerunFailedRoute(req2, { params: Promise.resolve({ id: runId }) });
  const json2 = (await res2.json().catch(() => ({}))) as { rerunCount?: number; error?: string };
  check('POST rerun-failed 返回 200（不再 500 uuid = text）', res2.status === 200, JSON.stringify(json2));
  check('rerun-failed 命中 1 条失败明细', json2.rerunCount === 1, `实际 ${json2.rerunCount}`);

  // 5) 清理：等后台收尾后删测试数据
  if (process.env.KEEP) {
    const dbg = await queryRows<{ case_id: string; status: string; error_message: string | null }>(
      'select case_id, status, error_message from jotl97ayswo1_evaluation_run_items where run_id = $1',
      [runId]
    );
    for (const r of dbg) console.log(`[debug] ${r.case_id} ${r.status} :: ${r.error_message}`);
    console.log('KEEP=1 skip cleanup');
    process.exit(0);
  }
  for (let i = 0; i < 30; i++) {
    await sleep(500);
    const s = await queryOne<{ status: string }>('select status from jotl97ayswo1_evaluation_runs where id = $1', [runId]);
    if (s?.status !== 'running') break;
  }
  await query('delete from jotl97ayswo1_datasets where id = $1', [ds!.id]);
  await query('delete from jotl97ayswo1_evaluation_runs where id = $1', [runId]);
  const leftoverRun = await queryOne<{ count: string }>('select count(*)::int as count from jotl97ayswo1_evaluation_runs where id = $1', [runId]);
  const leftoverCases = await queryOne<{ count: string }>('select count(*)::int as count from jotl97ayswo1_cases where dataset_id = $1', [ds!.id]);
  const leftoverDs = await queryOne<{ count: string }>('select count(*)::int as count from jotl97ayswo1_datasets where id = $1', [ds!.id]);
  check(
    '清理完成，测试数据无残留',
    Number(leftoverRun?.count ?? 0) === 0 && Number(leftoverCases?.count ?? 0) === 0 && Number(leftoverDs?.count ?? 0) === 0
  );

  console.log(failed === 0 ? '\n全部通过' : `\n${failed} 项失败`);
  process.exit(failed === 0 ? 0 : 1);
}

main().catch((e) => { console.error(e); process.exit(1); });
