/**
 * Prompt 模板常量（客户端安全，无服务端依赖）。
 * 与 supabase/migrations/20261116190000_judge_prompt_template.sql 种子保持一致。
 */

/**
 * 评审 Prompt 模板（第二步评测模型的 system prompt）。
 * 必须要求模型输出可解析的结论（JSON score/pass 或 通过/不通过、goodcase/badcase），
 * 否则 parseJudgeVerdict 解析不到结论，只能回退与 original_text 的文本精确比对，
 * 生成回复几乎不可能与参考文本逐字一致，就会出现「整体准确率 0%」。
 */
export const JUDGE_PROMPT_TEMPLATE = `你是严格的评测评审员。请评判「模型输出」的质量，「输入」仅供参考，不作为评判对象。

评判要点：
1. 模型输出是否正确、合理，符合辅导对话场景的要求；
2. 是否存在知识错误、幻觉、答非所问、重复啰嗦等问题；
3. 只评判「模型输出」本身，不要评判输入内容。

请只输出如下 JSON（不要输出其他任何内容）：
{"score": 0到10的整数, "pass": true或false}

说明：score 为 0-10 分；pass 为是否通过（score >= 6 时为 true，否则 false）。`;
