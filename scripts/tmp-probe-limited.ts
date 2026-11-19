import { config } from 'dotenv';
config({ path: '/workspace/jotl97ayswo1/.env.local' });
import { runEvaluation } from '../lib/model-gateway';
import { JUDGE_PROMPT_TEMPLATE } from '../lib/prompt-templates';
import { resetModelRpmLimiter } from '../lib/model-rate-limiter';

const N = Number(process.argv[2] || 48);
const MODEL = process.argv[3] || 'model-glm-5.3';

async function main() {
  // 用真实配额 60，但限流器默认 55 —— 这里放开到 55 验证排队效果
  resetModelRpmLimiter();
  const t0 = Date.now();
  let ok = 0;
  let empty = 0;
  let limited = 0;
  let other = 0;
  const errors: string[] = [];

  await Promise.all(
    Array.from({ length: N }, async (_, i) => {
      try {
        const res = await runEvaluation({
          model: MODEL,
          systemPrompt: JUDGE_PROMPT_TEMPLATE,
          messages: [{ role: 'user', content: `输入：用户请求修改方案。\n模型输出：好的，我来帮你修改方案 ${i}。\n期望：礼貌且具体。` }],
        });
        ok++;
        if (!res.rawModelOutput) empty++;
      } catch (e) {
        const msg = e instanceof Error ? e.message : String(e);
        if (/429|TOO_MANY_REQUESTS/.test(msg)) limited++;
        else other++;
        errors.push(msg.slice(0, 100));
      }
    })
  );

  console.log(`total=${N} ok=${ok} empty=${empty} 429=${limited} other=${other} wall=${Math.round((Date.now() - t0) / 1000)}s`);
  if (errors.length) console.log('sample errors:', errors.slice(0, 3));
}
main().then(() => process.exit(0)).catch((e) => { console.error(e); process.exit(1); });
