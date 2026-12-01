#!/usr/bin/env node
/**
 * E2E：单条运行结果删除（DELETE /api/runs/[id]）
 *
 * 前端「结果汇总」批次内每行新增删除按钮，走的就是这个既有接口。
 * 验证：
 * 1. 管理员身份可删除（guardAdmin 通过 stub 公司用户信息接口放行）
 * 2. run 被删、run_items 级联清空（on delete cascade）
 * 3. 同批次（matrix_batch_id）其他 run 不受影响
 * 4. 未登录（无 cookie）被 401 拦截
 *
 * 只创建/删除自建的测试数据，不触碰真实 run。
 */
import { query, queryOne } from '../lib/db';

// 只拦截公司用户信息接口，返回管理员身份（wanlongbj / 万龙）；其余 fetch 透传
const realFetch = global.fetch;
global.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
  const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
  if (url.includes('zhenguanyu.com/api/home/v2/user/info')) {
    return new Response(JSON.stringify({ data: { name: 'wanlongbj', realName: '万龙' } }), { status: 200 });
  }
  return realFetch(input as Request, init);
}) as typeof fetch;

let failed = 0;
function check(label: string, ok: boolean, extra = '') {
  if (!ok) failed += 1;
  console.log(`${ok ? '✓' : '✗'} ${label}${extra ? ` — ${extra}` : ''}`);
}

async function main() {
  const { GET: getRunRoute, DELETE: deleteRunRoute } = await import('../app/api/runs/[id]/route');
  // 找一个真实 dataset/prompt/version 保证外键成立
  const ds = await queryOne<{ id: string }>('select id from jotl97ayswo1_datasets order by created_at limit 1');
  const prompt = await queryOne<{ id: string }>('select id from jotl97ayswo1_prompts order by created_at limit 1');
  const version = await queryOne<{ id: string }>('select id from jotl97ayswo1_prompt_versions order by created_at desc limit 1');
  const batchId = crypto.randomUUID();

  // 建两条同批 run（A 待删，B 留存对照）
  const rows: Array<{ id: string }> = [];
  for (const tag of ['del', 'keep']) {
    const r = await queryOne<{ id: string }>(
      `insert into jotl97ayswo1_evaluation_runs
       (prompt_id, prompt_version_id, dataset_id, model, status, matrix_batch_id, total_cases, matched_cases, mismatched_cases, undecided_cases, actual_run_cases)
       values ($1,$2,$3,'test-model','completed',$4,2,1,0,0,2)
       returning id`,
      [prompt!.id, version!.id, ds!.id, batchId]
    );
    rows.push({ id: r!.id });
    for (let i = 0; i < 2; i++) {
      await query(
        `insert into jotl97ayswo1_evaluation_run_items (run_id, case_id, status, matched, judge_verdict)
         values ($1,$2,'completed',$3,$4)`,
        [r!.id, `case_del_test_${tag}_${i}`, i === 0, i === 0 ? '1' : '0']
      );
    }
  }
  const [delRun, keepRun] = rows;
  console.log(`测试批次 ${batchId.slice(0, 8)}：待删 run=${delRun.id.slice(0, 8)} 对照 run=${keepRun.id.slice(0, 8)}`);

  // 1) 管理员删除待删 run
  const req1 = new Request(`http://localhost/api/runs/${delRun.id}`, { method: 'DELETE', headers: { cookie: 'session=e2e' } });
  const res1 = await deleteRunRoute(req1, { params: Promise.resolve({ id: delRun.id }) });
  const json1 = await res1.json().catch(() => ({}));
  check('DELETE 返回 200', res1.status === 200, JSON.stringify(json1));

  const goneRun = await queryOne('select id from jotl97ayswo1_evaluation_runs where id = $1', [delRun.id]);
  check('run 已从数据库删除', !goneRun);
  const goneItems = await queryOne<{ count: string }>('select count(*)::int as count from jotl97ayswo1_evaluation_run_items where run_id = $1', [delRun.id]);
  check('run_items 级联清空', Number(goneItems?.count ?? 0) === 0, `剩余 ${goneItems?.count}`);

  // 2) 同批对照 run 完好
  const kept = await queryOne<{ id: string }>('select id from jotl97ayswo1_evaluation_runs where id = $1', [keepRun.id]);
  check('同批次其他 run 不受影响', !!kept);
  const keptItems = await queryOne<{ count: string }>('select count(*)::int as count from jotl97ayswo1_evaluation_run_items where run_id = $1', [keepRun.id]);
  check('对照 run 的明细仍在', Number(keptItems?.count ?? 0) === 2, `剩余 ${keptItems?.count}`);

  // 3) GET 详情应 404（已删）
  const req3 = new Request(`http://localhost/api/runs/${delRun.id}`, { headers: { cookie: 'session=e2e' } });
  const res3 = await getRunRoute(req3, { params: Promise.resolve({ id: delRun.id }) });
  check('删除后 GET 详情返回 404', res3.status === 404);

  // 4) 无 cookie 请求被 401 拦截
  const req4 = new Request(`http://localhost/api/runs/${keepRun.id}`, { method: 'DELETE' });
  const res4 = await deleteRunRoute(req4, { params: Promise.resolve({ id: keepRun.id }) });
  check('未登录 DELETE 被 401 拦截', res4.status === 401, `实际 ${res4.status}`);
  const stillThere = await queryOne('select id from jotl97ayswo1_evaluation_runs where id = $1', [keepRun.id]);
  check('401 拦截后对照 run 仍在', !!stillThere);

  // 清理对照 run
  await query('delete from jotl97ayswo1_evaluation_runs where id = $1', [keepRun.id]);
  const leftover = await queryOne<{ count: string }>('select count(*)::int as count from jotl97ayswo1_evaluation_runs where matrix_batch_id = $1', [batchId]);
  check('清理完成，测试批次无残留', Number(leftover?.count ?? 0) === 0);

  console.log(failed === 0 ? '\n全部通过' : `\n${failed} 项失败`);
  process.exit(failed === 0 ? 0 : 1);
}

main().catch((e) => { console.error(e); process.exit(1); });
