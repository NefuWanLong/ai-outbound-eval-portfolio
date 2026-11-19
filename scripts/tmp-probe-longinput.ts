import { config } from 'dotenv';
config({ path: '/workspace/jotl97ayswo1/.env.local' });
import { getModelApiSettings, normalizeBaseUrl } from '../lib/model-gateway';
import { JUDGE_PROMPT_TEMPLATE } from '../lib/prompt-templates';

const MAX_TOKENS = Number(process.argv[2] || 2048);
const MODEL = process.argv[3] || 'model-glm-5.3';
const REPEAT = Number(process.argv[4] || 30);

async function main() {
  const s = await getModelApiSettings(true);
  const url = `${normalizeBaseUrl(s.baseUrl)}/chat/completions`;

  // 构造一个更贴近真实的长输入（多轮对话 + 较长模型输出）
  const dialogue = Array.from({ length: REPEAT }, (_, i) => `学生：老师，第${i + 1}题的解法我还是没太懂，能不能再讲一遍？`).join('\n');
  const output = Array.from({ length: REPEAT }, (_, i) => `老师：好的，我们再看第${i + 1}题。这道题的关键是先化简，再代入……（此处省略若干讲解）`).join('\n');

  const userMsg = `输入（仅供参考）：\n${dialogue}\n\n模型输出（评判对象）：\n${output}\n\n期望：耐心讲解并给出步骤。`;

  const t0 = Date.now();
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${s.apiKey}` },
    body: JSON.stringify({
      model: MODEL,
      messages: [
        { role: 'system', content: JUDGE_PROMPT_TEMPLATE },
        { role: 'user', content: userMsg },
      ],
      temperature: 0,
      max_tokens: MAX_TOKENS,
    }),
  });
  const ms = Date.now() - t0;
  if (!res.ok) {
    console.log('status', res.status, 'ms', ms, (await res.text()).slice(0, 200));
    return;
  }
  const json: any = await res.json();
  const c = json.choices?.[0];
  console.log(`max_tokens=${MAX_TOKENS} model=${MODEL} inputChars=${userMsg.length} ms=${ms}`);
  console.log('finish_reason=', c?.finish_reason);
  console.log('usage=', JSON.stringify(json.usage));
  console.log('content_len=', (c?.message?.content || '').length);
  console.log('reasoning_len=', (c?.message?.reasoning_content || '').length);
  console.log('content_head=', (c?.message?.content || '').slice(0, 200));
}
main().then(() => process.exit(0)).catch((e) => { console.error(e); process.exit(1); });
