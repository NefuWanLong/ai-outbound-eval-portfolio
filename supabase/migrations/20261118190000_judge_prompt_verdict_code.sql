-- 评审结论改为「四态判定码」：1 没问题 / 0 有问题 / -1 无法判断 / / 无法评测
-- 背景：此前判定靠关键词匹配（通过/不通过、有问题/没问题），词表天然冲突；
--       上一版改成「输出 score + reason」由系统按阈值判 6 分，仍要猜模型意图，
--       且无法表达「信息不足」和「没有可评输出」这两种真实情况。
--       现在让模型直接输出 1 / 0 / -1 / /，系统只做精确匹配。
-- 与 lib/verdict.ts、lib/prompt-templates.ts 的 JUDGE_PROMPT_TEMPLATE、
--   supabase/full-schema.sql 保持一致。

-- 1) 明细表：显式存判定码（历史数据按 matched 反推回填）
alter table jotl97ayswo1_evaluation_run_items
  add column if not exists judge_verdict text;

alter table jotl97ayswo1_evaluation_run_items
  drop constraint if exists jotl97ayswo1_run_items_judge_verdict_check;

alter table jotl97ayswo1_evaluation_run_items
  add constraint jotl97ayswo1_run_items_judge_verdict_check
  check (judge_verdict is null or judge_verdict in ('1', '0', '-1', '/'));

-- 回填：只补 NULL 的历史行，不动新写入的值
--   status = failed / parse_failed → /（无法评测：调用失败 / 没有可评判输出）
--   matched = true → 1；matched = false → 0；其余 → -1（无法判断）
update jotl97ayswo1_evaluation_run_items
set judge_verdict = case
      when status in ('failed', 'parse_failed') then '/'
      when matched is true then '1'
      when matched is false then '0'
      else '-1'
    end
where judge_verdict is null;

-- 2) Run 汇总：补「无法判断」计数（无法评测 = parse_failed_cases + api_failed_cases）
alter table jotl97ayswo1_evaluation_runs
  add column if not exists undecided_cases integer not null default 0;

update jotl97ayswo1_evaluation_runs r
set undecided_cases = agg.cnt
from (
  select run_id, count(*)::int as cnt
  from jotl97ayswo1_evaluation_run_items
  where judge_verdict = '-1'
  group by run_id
) agg
where r.id = agg.run_id;

-- 3) 评审 Prompt 模板：改为输出判定码
-- 安全：只更新仍是上一版种子内容的模板（用户改过的不动）。
update jotl97ayswo1_prompts
set draft_system_prompt = $new$你是严格的评测评审员。请评判「模型输出」的质量，「输入」仅供参考，不作为评判对象。

评判要点：
1. 模型输出是否正确、合理，符合辅导对话场景的要求；
2. 是否存在知识错误、幻觉、答非所问、重复啰嗦等问题；
3. 只评判「模型输出」本身，不要评判输入内容。

请从下面 4 个判定码中选且只选 1 个：
- 1：没问题（good case）
- 0：有问题（bad case）
- -1：无法判断（输入信息不足，无法判断对错）
- /：无法评测（没有可评判的模型输出）

只输出如下 JSON（不要输出其他任何内容）：
{"verdict": 1, "reason": "简短理由"}

说明：verdict 只能是 1、0、-1 或 "/" 之一，不要输出其他值；reason 用一两句话说明判定依据。$new$,
    description = '通用评审 Prompt 模板：只输出 {"verdict": 1|0|-1|"/", "reason": "…"}，系统按判定码归类。'
where name = '通用｜评审模板'
  and draft_system_prompt = $old$你是严格的评测评审员。请评判「模型输出」的质量，「输入」仅供参考，不作为评判对象。

评判要点：
1. 模型输出是否正确、合理，符合辅导对话场景的要求；
2. 是否存在知识错误、幻觉、答非所问、重复啰嗦等问题；
3. 只评判「模型输出」本身，不要评判输入内容。

只输出如下 JSON（不要输出其他任何内容）：
{"score": 0到10的整数, "reason": "简短理由"}

说明：score 越高表示质量越好，>= 6 视为通过（good case），否则视为不通过（bad case）。
系统只依据 score 判定通过与否，请给出准确、可区分的整数分数。$old$;

update jotl97ayswo1_prompt_versions v
set system_prompt = $new$你是严格的评测评审员。请评判「模型输出」的质量，「输入」仅供参考，不作为评判对象。

评判要点：
1. 模型输出是否正确、合理，符合辅导对话场景的要求；
2. 是否存在知识错误、幻觉、答非所问、重复啰嗦等问题；
3. 只评判「模型输出」本身，不要评判输入内容。

请从下面 4 个判定码中选且只选 1 个：
- 1：没问题（good case）
- 0：有问题（bad case）
- -1：无法判断（输入信息不足，无法判断对错）
- /：无法评测（没有可评判的模型输出）

只输出如下 JSON（不要输出其他任何内容）：
{"verdict": 1, "reason": "简短理由"}

说明：verdict 只能是 1、0、-1 或 "/" 之一，不要输出其他值；reason 用一两句话说明判定依据。$new$,
    note = '通用评审 Prompt 模板：只输出 {"verdict": 1|0|-1|"/", "reason": "…"}，系统按判定码归类。',
    content_hash = encode(sha256((v.prompt_id::text || $new$你是严格的评测评审员。请评判「模型输出」的质量，「输入」仅供参考，不作为评判对象。

评判要点：
1. 模型输出是否正确、合理，符合辅导对话场景的要求；
2. 是否存在知识错误、幻觉、答非所问、重复啰嗦等问题；
3. 只评判「模型输出」本身，不要评判输入内容。

请从下面 4 个判定码中选且只选 1 个：
- 1：没问题（good case）
- 0：有问题（bad case）
- -1：无法判断（输入信息不足，无法判断对错）
- /：无法评测（没有可评判的模型输出）

只输出如下 JSON（不要输出其他任何内容）：
{"verdict": 1, "reason": "简短理由"}

说明：verdict 只能是 1、0、-1 或 "/" 之一，不要输出其他值；reason 用一两句话说明判定依据。$new$)::bytea), 'hex')
where v.version_name = '评审模板（输出结论）'
  and v.system_prompt = $old$你是严格的评测评审员。请评判「模型输出」的质量，「输入」仅供参考，不作为评判对象。

评判要点：
1. 模型输出是否正确、合理，符合辅导对话场景的要求；
2. 是否存在知识错误、幻觉、答非所问、重复啰嗦等问题；
3. 只评判「模型输出」本身，不要评判输入内容。

只输出如下 JSON（不要输出其他任何内容）：
{"score": 0到10的整数, "reason": "简短理由"}

说明：score 越高表示质量越好，>= 6 视为通过（good case），否则视为不通过（bad case）。
系统只依据 score 判定通过与否，请给出准确、可区分的整数分数。$old$;
