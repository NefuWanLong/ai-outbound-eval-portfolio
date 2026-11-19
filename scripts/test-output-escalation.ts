#!/usr/bin/env node
/**
 * 输出预算升级 验证脚本。
 *
 * 模拟「思考型模型把 max_tokens 全花在 reasoning 上、content 为空、
 * finish_reason=length」的响应，验证 gateway 会自动翻倍预算重试，
 * 直到拿到最终内容（或到达上限）。
 */
import { runEvaluation } from '../lib/model-gateway';
import { resetModelRpmLimiter } from '../lib/model-rate-limiter';

let failed = 0;
function check(name: string, ok: boolean, detail = '') {
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ` => ${detail}` : ''}`);
  if (!ok) failed += 1;
}

type Call = { maxTokens: number };

function stubFetch(responder: (call: Call, index: number) => { status?: number; content?: string; finishReason?: string; completionTokens?: number }) {
  const calls: Call[] = [];
  const original = globalThis.fetch;
  globalThis.fetch = (async (_url: unknown, init: { body?: string }) => {
    const body = JSON.parse(String(init?.body || '{}')) as { max_tokens?: number };
    const call = { maxTokens: Number(body.max_tokens || 0) };
    calls.push(call);
    const r = responder(call, calls.length - 1);
    const status = r.status ?? 200;
    return new Response(
      JSON.stringify({
        choices: [{ message: { content: r.content ?? '' }, finish_reason: r.finishReason ?? 'stop' }],
        usage: { completion_tokens: r.completionTokens ?? 0 },
      }),
      { status }
    );
  }) as typeof fetch;
  return { calls, restore: () => { globalThis.fetch = original; } };
}

async function main() {
  resetModelRpmLimiter();

  // ── 第一次 length + 空内容，第二次成功 ──
  {
    const { calls, restore } = stubFetch((_call, i) =>
      i === 0
        ? { content: '', finishReason: 'length', completionTokens: 4096 }
        : { content: '{"verdict": 1, "reason": "ok"}', finishReason: 'stop' }
    );
    try {
      const res = await runEvaluation({ model: 'model-glm-5.3', messages: [{ role: 'user', content: 'hi' }] });
      check('截断后自动重试拿到内容', res.rawModelOutput.includes('verdict'), `out=${res.rawModelOutput.slice(0, 40)}`);
      check('预算翻倍（4096 → 8192）', calls.length === 2 && calls[0].maxTokens === 4096 && calls[1].maxTokens === 8192, `calls=${JSON.stringify(calls)}`);
    } finally {
      restore();
    }
  }

  // ── 连续 length：逐级翻倍到上限后停止 ──
  {
    const { calls, restore } = stubFetch(() => ({ content: '', finishReason: 'length', completionTokens: 1 }));
    try {
      const res = await runEvaluation({ model: 'model-glm-5.3', messages: [{ role: 'user', content: 'hi' }] });
      check('全部截断时最终返回空内容', res.rawModelOutput === '', `out=${res.rawModelOutput}`);
      check('翻倍到 16384 上限即停止', calls[calls.length - 1].maxTokens === 16384, `calls=${JSON.stringify(calls.map((c) => c.maxTokens))}`);
      check('没有无限重试', calls.length <= 4, `calls=${calls.length}`);
    } finally {
      restore();
    }
  }

  // ── 正常响应：只调用一次，不做升级 ──
  {
    const { calls, restore } = stubFetch(() => ({ content: '{"verdict": 0}', finishReason: 'stop' }));
    try {
      const res = await runEvaluation({ model: 'model-glm-5.3', messages: [{ role: 'user', content: 'hi' }] });
      check('正常响应只调用 1 次', calls.length === 1, `calls=${calls.length}`);
      check('正常响应内容正确', res.rawModelOutput === '{"verdict": 0}', `out=${res.rawModelOutput}`);
    } finally {
      restore();
    }
  }

  // ── finish_reason=stop 但内容为空：不升级（不是预算问题）──
  {
    const { calls, restore } = stubFetch(() => ({ content: '', finishReason: 'stop' }));
    try {
      await runEvaluation({ model: 'model-glm-5.3', messages: [{ role: 'user', content: 'hi' }] });
      check('stop+空内容不触发升级', calls.length === 1, `calls=${calls.length}`);
    } finally {
      restore();
    }
  }

  console.log(failed === 0 ? '\n✅ 全部用例通过' : `\n❌ ${failed} 个用例失败`);
  process.exit(failed === 0 ? 0 : 1);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
