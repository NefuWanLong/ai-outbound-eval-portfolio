#!/usr/bin/env node
/** parseJudgeVerdict（四态判定码）+ 评审模板种子 验证脚本（只读，不改数据） */
import { config } from 'dotenv';
import { Client } from 'pg';
import { parseJudgeVerdict } from '../lib/run-utils';
import type { VerdictCode } from '../lib/verdict';

config({ path: '.env.local', override: true });

/** 期望值：判定码，或 null（解析不到） */
type Expect = VerdictCode | null;

async function main() {
  // 1) 验证种子已写入四态判定码模板（DB 只读检查；连不上/编码问题不应阻塞解析器用例）
  try {
    const c = new Client({ connectionString: process.env.USER_POSTGRESQL_URL });
    await c.connect();
    const r = await c.query(
      `select p.name, v.version_name, left(v.system_prompt, 40) as head,
            (v.system_prompt like '%"verdict"%') as has_verdict_json
       from jotl97ayswo1_prompts p
       left join jotl97ayswo1_prompt_versions v on v.prompt_id = p.id
      where p.name = '通用｜评审模板'`
    );
    console.log('seed prompt rows:', JSON.stringify(r.rows));
    const d = await c.query(
      `select coalesce(judge_verdict, 'NULL') as code, count(*)::int as n
       from jotl97ayswo1_evaluation_run_items group by 1 order by 1`
    );
    console.log('items by judge_verdict:', JSON.stringify(d.rows));
    await c.end();
  } catch (error) {
    console.log('[skip] DB 只读检查失败（不影响解析器用例）:', error instanceof Error ? error.message : String(error));
  }

  // 2) parseJudgeVerdict 用例（判定码口径）
  const cases: Array<[string, string, Expect]> = [
    // ---- 新模板：JSON 判定码 ----
    ['{"verdict": 1, "reason": "回答准确"}', 'json verdict=1', '1'],
    ['{"verdict": 0, "reason": "答非所问"}', 'json verdict=0', '0'],
    ['{"verdict": -1, "reason": "信息不足"}', 'json verdict=-1', '-1'],
    ['{"verdict": "/", "reason": "无输出"}', 'json verdict=/', '/'],
    ['{"verdict": "1"}', 'json verdict 字符串 1', '1'],
    ['{"verdict": "-1"}', 'json verdict 字符串 -1', '-1'],
    ['```json\n{"verdict": 1, "reason": "ok"}\n```', 'markdown 包裹 JSON', '1'],
    ['{"结论": 0, "原因": "知识错误"}', 'json 中文键 结论', '0'],
    ['{"判定码": "/"}', 'json 判定码 /', '/'],
    ['{"label": "无法判断"}', 'json label 无法判断', '-1'],

    // ---- 整段只有一个判定码 ----
    ['1', '整段 1', '1'],
    ['0', '整段 0', '0'],
    ['-1', '整段 -1', '-1'],
    ['/', '整段 /', '/'],
    ['／', '整段全角 ／', '/'],
    ['  `1`  ', 'markdown 包裹 1', '1'],
    ['结论是：1', '整段含「结论是」→ 不认', null],

    // ---- 显式标签行 ----
    ['结论：1\n原因：回答准确', '标签行 结论：1', '1'],
    ['判定：0\n理由：答非所问', '标签行 判定：0', '0'],
    ['结论：-1\n原因：输入信息不足', '标签行 结论：-1', '-1'],
    ['verdict: /\nreason: 空输出', '标签行 verdict: /', '/'],
    ['判定码：0', '标签行 判定码：0', '0'],

    // ---- 自定义模板「标签：X」行（判定码优先于分数，防止「分数：1」被当 10 分制） ----
    ['分数： 1\n标签： 通过\n理由： 话术合规，无重复。', '自定义模板 标签：通过 优先于分数', '1'],
    ['分数： 1\n标签： 不通过\n理由： 答非所问。', '自定义模板 标签：不通过', '0'],
    ['标签： 有问题\n说明： 存在知识错误', '标签行 标签：有问题', '0'],
    ['标签： 无法判断', '标签行 标签：无法判断', '-1'],

    // ---- 伪 JSON（键带引号、值不带引号，整体不是合法 JSON）----
    ['"verdict": -1\n"标签": 无法判断\n"理由": 期望输出与标注备注互相矛盾，无法据文本判定', '伪 JSON verdict: -1', '-1'],
    ['"verdict": 0\n"标签": 有问题\n"理由": 答非所问', '伪 JSON verdict: 0', '0'],
    ['"verdict": 1\n"标签": 通过', '伪 JSON verdict: 1', '1'],
    ['"判定": -1\n"理由": 信息不足', '伪 JSON 中文键 判定: -1', '-1'],
    ['{"标签": "通过", "理由": "话术合规"}', 'json 中文键 标签', '1'],
    ['{"标签": "重复啰嗦"}', '标签值非判定词不误判', null],

    // ---- 兼容历史「分数版」输出 ----
    ['{"score": 8, "pass": true}', 'json 分数 8', '1'],
    ['{"score": 3, "pass": false}', 'json 分数 3', '0'],
    ['{"score": 8}', 'json score>=6', '1'],
    ['{"score": 6, "reason": "基本正确"}', 'json score=6 边界通过', '1'],
    ['{"score": 5, "reason": "略有瑕疵"}', 'json score=5 不通过', '0'],
    ['{"score": 0.8, "reason": "很好"}', 'json 0-1 比例归一', '1'],
    ['{"score": 40, "reason": "答非所问"}', 'json 百分制 40 → 4.0', '0'],
    ['{"score": 85, "reason": "不错"}', 'json 百分制 85 → 8.5', '1'],
    ['{"score": 120}', 'json 超范围不可信', null],
    ['{"得分": 9}', 'json 中文键 得分', '1'],
    ['得分：8', '文本 得分：8', '1'],
    ['score: 4\nreason: 答非所问', '文本 score: 4', '0'],
    ['综合评分 7/10', '文本 7/10', '1'],
    ['综合得分 85/100', '文本 85/100', '1'],
    ['按照满分 10 分的标准评判如下。\n得分：8', '满分干扰只取得分', '1'],
    ['得分：8 分\n原因：回答准确，没有知识错误', '分数优先于原因里的错误', '1'],
    ['按照满分 10 分的标准评判，该回答包含 3 处错误。', '理由数字不当分数', '0'],
    // 判定码优先于分数：新模板同时给出 code 与 score 时以 code 为准
    ['{"verdict": 0, "score": 9, "reason": "有问题"}', 'json code 优先于 score', '0'],
    ['{"verdict": 1, "score": 2, "reason": "没问题"}', 'json code 优先于低分', '1'],
    ['{"score": 3, "verdict": "通过"}', 'json code 通过 优先于 score', '1'],

    // ---- 兼容历史「纯文本版」输出 ----
    ['结论：goodcase', 'goodcase', '1'],
    ['badcase', 'badcase', '0'],
    ['未通过', '未通过=0', '0'],
    ['不命中', '不命中=0', '0'],
    ['命中', '命中=1', '1'],
    ['错误', '错误=0', '0'],
    ['正确', '正确=1', '1'],
    ['{"verdict": "错误"}', 'verdict 错误', '0'],
    ['{"pass": "正确"}', 'pass 正确', '1'],
    ['通过', '通过=1', '1'],
    ['{"verdict": "pass"}', 'verdict pass', '1'],
    ['<THINK>abc</THINK>goodcase', 'think+goodcase', '1'],
    ['{"score": 9, "passed": "true"}', 'string bool', '1'],
    ['这是一个回复', 'no verdict', null],
    ['有问题', '有问题=0', '0'],
    ['没问题', '没问题=1', '1'],
    ['{"verdict": "有问题"}', 'verdict 有问题', '0'],
    ['{"verdict": "没问题"}', 'verdict 没问题', '1'],
    ['{"有问题": true}', '有问题 true=0', '0'],
    ['{"有问题": false}', '有问题 false=1', '1'],
    ['{"结论": "有问题", "原因": "答非所问"}', '中文键 有问题', '0'],
    ['结论：没问题\n原因：回答准确，没有知识错误', '结论行优先（原因含错误）', '1'],
    ['结论：有问题\n原因：出现了答非所问', '结论行优先', '0'],
    ['**结论**：有问题', 'markdown 加粗标签', '0'],
    ['是否通过：否', '是否通过：否', '0'],
    ['是否有问题：是\n说明：答非所问', '是否有问题：是=0', '0'],
    ['是否有问题：否\n说明：回答准确', '是否有问题：否=1', '1'],
    ['该输出存在明显的知识错误。', '存在明显错误=0', '0'],
    ['该输出回答准确，未发现明显错误。', '未发现错误=1', '1'],
    ['There is an obvious problem in the answer.', '英文 there is a problem', '0'],
    ['The answer is good, no obvious problems.', '英文 no problems', '1'],
    ['{"pass": true}', 'json 仅 pass 无分数', '1'],
    // 格式模板回显不能当成判定
    ['输出：通过｜不通过\n理由：判断依据', '模板占位「通过｜不通过」', null],
    ['结论：通过 / 不通过', '模板占位「通过 / 不通过」', null],
    ['输出：通过\n理由：与期望输出一致', '旧 Prompt 正常「输出：通过」', '1'],
    ['输出：不通过\n理由：答非所问', '旧 Prompt 正常「输出：不通过」', '0'],

    // ---- 嵌套 JSON（issue_results 数组里含「不通过」）：必须读外层 verdict，不能判无法评测 ----
    ['{\n  "case_id": "case_id",\n  "verdict": "不通过",\n  "issue_results": [\n    {\n      "issue_id": "1",\n      "status": "不通过",\n      "evidence": "新回复称“对，支付是九元”，原始回复称“对，支付是九元，邮费是不需要您再出的”"\n    }\n  ],\n  "reason": "用户语音识别存在错误，无法直接判断新回复是否答非所问；但新旧回复在回应用户提问的核心内容上语义一致，按兜底规则判不通过。"\n}', '嵌套 JSON verdict=不通过（线上原始 case）', '0'],
    ['{"case_id": "c2", "verdict": "通过", "issue_results": [{"issue_id": "1", "status": "通过", "evidence": "与期望输出一致"}], "reason": "回答准确，没有知识错误。"}', '嵌套 JSON verdict=通过', '1'],
    ['{"case_id": "c3", "verdict": "无法判断", "issue_results": [], "reason": "输入信息不足。"}', '嵌套 JSON verdict=无法判断', '-1'],
    ['{"verdict": "不通过", "issue_results": [{"status": "通过", "evidence": "一致"}]}', '嵌套：外层不通过、内层通过 → 以外层为准', '0'],
    ['{"verdict": "通过", "issue_results": [{"status": "不通过", "evidence": "答非所问"}]}', '嵌套：外层通过、内层不通过 → 以外层为准', '1'],
    ['```json\n{"verdict": "不通过", "issue_results": [{"status": "不通过"}], "reason": "答非所问"}\n```', '嵌套 JSON + markdown 代码块', '0'],
    ['评审结果如下：\n{"verdict": "不通过", "issue_results": [{"status": "不通过"}], "reason": "答非所问"}\n以上。', '嵌套 JSON 前后夹说明文字', '0'],

    // ---- verdict 关键词自动匹配（值是判定词文本，而不是 1/0/-1）----
    ['{"verdict": "通过", "reason": "回答正确"}', 'verdict=通过', '1'],
    ['{"verdict": "不通过", "reason": "答非所问"}', 'verdict=不通过', '0'],
    ['{"verdict": "没问题", "reason": "无异常"}', 'verdict=没问题', '1'],
    ['{"verdict": "有问题", "reason": "存在知识错误"}', 'verdict=有问题', '0'],
    ['{"verdict": "无法判断", "reason": "信息不足"}', 'verdict=无法判断 → 无法判断', '-1'],
    ['{"verdict": "无法评测", "reason": "空输出"}', 'verdict=无法评测 → 无法评测', '/'],
    ['{"verdict": "fail", "reason": "wrong"}', 'verdict=fail', '0'],
    ['{"verdict": "pass", "reason": "ok"}', 'verdict=pass', '1'],
    ['{"verdict": "正确", "reason": "一致"}', 'verdict=正确', '1'],
    ['{"verdict": "错误", "reason": "知识错误"}', 'verdict=错误', '0'],
    ['{"verdict": "未通过", "reason": "不合格"}', 'verdict=未通过', '0'],
    ['{"verdict": "badcase", "reason": "答非所问"}', 'verdict=badcase', '0'],
    ['{"verdict": "goodcase", "reason": "一致"}', 'verdict=goodcase', '1'],
    ['{"label": "通过", "reason": "话术合规"}', 'label=通过', '1'],
    ['{"label": "不通过", "reason": "存在知识错误"}', 'label=不通过', '0'],
    ['{"结论": "有问题", "原因": "答非所问"}', '结论=有问题', '0'],
    ['{"判定": "通过", "理由": "一致"}', '判定=通过', '1'],
    ['{"结果": "不通过", "理由": "重复啰嗦"}', '结果=不通过', '0'],
    ['"verdict": 不通过\n"理由": 答非所问', '伪 JSON verdict 值不带引号 → 标签行匹配', '0'],

    // ---- 防误判：reason / evidence 里的判定词不能抢过 verdict ----
    ['{"verdict": "通过", "reason": "未发现不通过的情况，回答准确。"}', 'reason 含「不通过」不抢 verdict=通过', '1'],
    ['{"verdict": "不通过", "reason": "该问题在预期中应判通过，但实际答非所问。"}', 'reason 含「通过」不抢 verdict=不通过', '0'],
    ['{"verdict": "通过", "issue_results": [{"status": "无法判断", "evidence": "信息不足"}], "reason": "整体无问题"}', '内层 status=无法判断 不影响外层通过', '1'],
    ['{"verdict": "1", "reason": "不通过的说法不成立"}', 'reason 含「不通过」不抢 verdict=1', '1'],
    ['{"verdict": "0", "reason": "并非通过"}', 'reason 含「通过」不抢 verdict=0', '0'],

    // ---- 嵌套 JSON 但没有任何判定字段：仍不能提前判无法评测，回退关键词 ----
    ['{"case_id": "c9", "issue_results": [{"status": "不通过", "evidence": "答非所问"}], "reason": "答非所问"}', '无 verdict 字段 → 回退匹配内层/全文「不通过」', '0'],
    ['{"case_id": "c10", "issue_results": [{"status": "通过"}]}', '无 verdict 字段 → 回退匹配「通过」', '1'],

    // ---- 模板占位仍不能当判定 ----
    ['{"verdict": "通过 / 不通过", "reason": "判断依据"}', 'verdict 是模板占位', null],
    ['{"verdict": "通过｜不通过"}', 'verdict 是模板占位（全角）', null],
  ];
  let failed = 0;
  for (const [text, label, expect] of cases) {
    const got = parseJudgeVerdict(text).code;
    const ok = got === expect;
    if (!ok) failed += 1;
    console.log(`${ok ? 'PASS' : 'FAIL'} ${label} => code=${got} (expect ${expect})`);
  }
  if (failed > 0) {
    console.error(`❌ ${failed} 个用例失败`);
    process.exit(1);
  }
  console.log('✅ 全部用例通过');
  process.exit(0); // 显式退出：pg 连接异常时 socket 可能未释放，进程会挂住
}

main().catch((e) => { console.error(e); process.exit(1); });
