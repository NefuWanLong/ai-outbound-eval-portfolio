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
    `select p.name, v.version_name, left(v.system_prompt, 60) as head
       from jotl97ayswo1_prompts p
       left join jotl97ayswo1_prompt_versions v on v.prompt_id = p.id
      where p.name = '通用｜评审模板'`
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

    // 「有问题 / 没问题」这类问题式结论（用户评测 prompt 常用写法）
    ['有问题', '有问题=否', false],
    ['没问题', '没问题=是', true],
    ['{"verdict": "有问题"}', 'verdict 有问题', false],
    ['{"verdict": "没问题"}', 'verdict 没问题', true],
    ['{"有问题": true}', '有问题 true=否', false],
    ['{"有问题": false}', '有问题 false=是', true],
    ['{"结论": "有问题", "原因": "答非所问"}', '中文键 有问题', false],
    // 显式标签行：避免原因正文里的「错误」等词带偏判定
    ['结论：没问题\n原因：回答准确，没有知识错误', '结论行优先（原因含错误）', true],
    ['结论：有问题\n原因：出现了答非所问', '结论行优先', false],
    ['**结论**：有问题', 'markdown 加粗标签', false],
    ['是否通过：否', '是否通过：否', false],
    ['是否有问题：是\n说明：答非所问', '是否有问题：是=否', false],
    ['是否有问题：否\n说明：回答准确', '是否有问题：否=是', true],
    ['该输出存在明显的知识错误。', '存在明显错误=否', false],
    ['该输出回答准确，未发现明显错误。', '未发现错误=是', true],
    ['There is an obvious problem in the answer.', '英文 there is a problem', false],
    ['The answer is good, no obvious problems.', '英文 no problems', true],

    // 分数优先：评审只给分时，判定退化成 score >= 6 的数值比较
    ['{"score": 6, "reason": "基本正确"}', 'json score=6 边界通过', true],
    ['{"score": 5, "reason": "略有瑕疵"}', 'json score=5 不通过', false],
    ['{"score": 0.8, "reason": "很好"}', 'json 0-1 比例归一', true],
    ['{"score": 40, "reason": "答非所问"}', 'json 百分制 40 → 4.0', false],
    ['{"score": 85, "reason": "不错"}', 'json 百分制 85 → 8.5', true],
    ['{"score": 120}', 'json 超范围不可信', null],
    ['{"得分": 9}', 'json 中文键 得分', true],
    ['得分：8', '文本 得分：8', true],
    ['score: 4\nreason: 答非所问', '文本 score: 4', false],
    ['综合评分 7/10', '文本 7/10', true],
    ['综合得分 85/100', '文本 85/100', true],
    ['按照满分 10 分的标准评判如下。\n得分：8', '满分干扰只取得分', true],
    ['得分：8 分\n原因：回答准确，没有知识错误', '分数优先于原因里的错误', true],
    ['按照满分 10 分的标准评判，该回答包含 3 处错误。', '理由数字不当分数', false],
    ['{"score": 3, "pass": true}', 'json 分数优先于矛盾 pass', false],
    ['{"score": 9, "pass": false}', 'json 分数优先于矛盾 pass（通过）', true],
    ['{"pass": true}', 'json 仅 pass 无分数', true],
    ['{"score": 3, "verdict": "通过"}', 'json 分数优先于矛盾 verdict', false],
    // 格式模板回显（旧 Prompt 的「输出：通过｜不通过」被模型原样抄回）不能当成判定
    ['输出：通过｜不通过\n理由：判断依据', '模板占位「通过｜不通过」', null],
    ['结论：通过 / 不通过', '模板占位「通过 / 不通过」', null],
    ['输出：通过\n理由：与期望输出一致', '旧 Prompt 正常「输出：通过」', true],
    ['输出：不通过\n理由：答非所问', '旧 Prompt 正常「输出：不通过」', false],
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
