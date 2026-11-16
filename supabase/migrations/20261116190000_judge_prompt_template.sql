-- Phase 16: 评审 Prompt 模板种子
-- 背景：两步评测里第二步「评测模型的 Prompt」必须是评审指令（输出可解析结论），
-- 否则 parseJudgeVerdict 解析不到结论，只能回退与 original_text 的文本精确比对，
-- 导致「整体准确率 0% / 全部不命中」（生成回复几乎不可能与参考文本逐字一致）。
-- 这里种子一个通用评审模板，供工作台「评测模型的 Prompt」直接选用。
-- 与 full-schema.sql 及 lib/prompt-templates.ts 的 JUDGE_PROMPT_TEMPLATE 保持一致。

insert into jotl97ayswo1_prompt_groups (name, description)
values ('通用｜评审模板', '第二步评测模型使用的评审 Prompt 模板分组')
on conflict (name) do nothing;

insert into jotl97ayswo1_prompts (group_id, name, description, tags, draft_system_prompt)
select g.id,
       '评审模板（输出结论）',
       '通用评审 Prompt 模板：只输出 JSON {"score": 0-10, "pass": true/false} 结论，供系统解析判定命中。',
       array['评审', '模板'],
       '你是严格的评测评审员。请评判「模型输出」的质量，「输入」仅供参考，不作为评判对象。

评判要点：
1. 模型输出是否正确、合理，符合辅导对话场景的要求；
2. 是否存在知识错误、幻觉、答非所问、重复啰嗦等问题；
3. 只评判「模型输出」本身，不要评判输入内容。

请只输出如下 JSON（不要输出其他任何内容）：
{"score": 0到10的整数, "pass": true或false}

说明：score 为 0-10 分；pass 为是否通过（score >= 6 时为 true，否则 false）。'
from jotl97ayswo1_prompt_groups g
where g.name = '通用｜评审模板'
  and not exists (select 1 from jotl97ayswo1_prompts where name = '评审模板（输出结论）');
