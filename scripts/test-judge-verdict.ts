#!/usr/bin/env node
/** parseJudgeVerdict + 评审模板种子 验证脚本（只读，不改数据） */
import { config } from 'dotenv';
import { Client } from 'pg';
import { parseJudgeVerdict } from '../lib/run-utils';

config({ path: '.env.local', override: true });

async function main() {
  // 1) 验证种子已写入
  const c = new Client({ connectionString: process.env.USER_POSTGRESQL_URL });
  await c.connect();
  const r = await c.query(
    `select p.name, g.name as group_name from jotl97ayswo1_prompts p
     join jotl97ayswo1_prompt_groups g on g.id = p.group_id
     where p.name = '评审模板（输出结论）'`
  );
  console.log('seed prompt rows:', JSON.stringify(r.rows));
  await c.end();

  // 2) parseJudgeVerdict 用例
  const cases: Array<[string, string, boolean | null]> = [
    ['{"score": 8, "pass": true}', 'json pass', true],
    ['{"score": 3, "pass": false}', 'json fail', false],
    ['{"score": 8}', 'json score>=6', true],
    ['结论：goodcase', 'goodcase', true],
    ['badcase', 'badcase', false],
    ['未通过', '未通过=否', false],
    ['不命中', '不命中=否', false],
    ['命中', '命中=是', true],
    ['错误', '错误=否', false],
    ['正确', '正确=是', true],
    ['{"verdict": "错误"}', 'verdict 错误', false],
    ['{"pass": "正确"}', 'pass 正确', true],
    ['通过', '通过=是', true],
    ['{"verdict": "pass"}', 'verdict pass', true],
    ['<THINK>abc</THINK>goodcase', 'think+goodcase', true],
    ['{"score": 9, "passed": "true"}', 'string bool', true],
    ['这是一个回复', 'no verdict', null],
  ];
  let failed = 0;
  for (const [text, label, expect] of cases) {
    const got = parseJudgeVerdict(text).pass;
    const ok = got === expect;
    if (!ok) failed += 1;
    console.log(`${ok ? 'PASS' : 'FAIL'} ${label} => pass=${got} (expect ${expect})`);
  }
  if (failed > 0) {
    console.error(`❌ ${failed} 个用例失败`);
    process.exit(1);
  }
  console.log('✅ 全部用例通过');
}

main().catch((e) => { console.error(e); process.exit(1); });
