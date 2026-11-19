#!/usr/bin/env node
/** 全局限流器（令牌桶）验证脚本（纯逻辑，不发真实模型请求） */
import { ModelRateLimiter } from '../lib/model-rate-limiter';

let failed = 0;
function check(name: string, ok: boolean, detail = '') {
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ` => ${detail}` : ''}`);
  if (!ok) failed += 1;
}

function sleep(ms: number) {
  return new Promise((r) => setTimeout(r, ms));
}

async function main() {
  // ── 任意滚动窗口内请求数不超过 burst + rate ──
  // rate=20/min（1 个/3s）、burst=2、窗口 60s：任意 60s 内最多 22 个
  {
    const limiter = new ModelRateLimiter(20, 60_000, 2);
    const t0 = Date.now();
    const grantedAt: number[] = [];
    const total = 6;
    await Promise.all(
      Array.from({ length: total }, () =>
        limiter.acquire().then((ok) => {
          if (ok) grantedAt.push(Date.now() - t0);
        })
      )
    );
    check(`${total} 个请求全部放行`, grantedAt.length === total, `granted=${grantedAt.length}`);

    // 前 burst=2 个应几乎立即放行
    grantedAt.sort((a, b) => a - b);
    check('burst 立即放行', grantedAt[1] < 100, `2nd=${grantedAt[1]}ms`);
    // 后续按 3s/个 摊平：第 3 个约 3s，第 6 个约 12s
    check('后续按速率摊平', grantedAt[2] >= 2500 && grantedAt[5] >= 11000, `3rd=${grantedAt[2]}ms 6th=${grantedAt[5]}ms`);

    // 任意滚动 60s 窗口内不超过 burst + rate = 22（这里只发了 6 个，必然满足）
    let maxInWindow = 0;
    for (let i = 0; i < grantedAt.length; i++) {
      let n = 0;
      for (let j = i; j < grantedAt.length; j++) if (grantedAt[j] - grantedAt[i] < 60_000) n++;
      maxInWindow = Math.max(maxInWindow, n);
    }
    check('滚动窗口内不超过配额', maxInWindow <= 22, `maxInWindow=${maxInWindow}`);
  }

  // ── 未超限时立即放行（不引入额外延迟）──
  {
    const limiter = new ModelRateLimiter(10, 1000, 10);
    const t0 = Date.now();
    await Promise.all(Array.from({ length: 10 }, () => limiter.acquire()));
    check('未超限立即放行', Date.now() - t0 < 50, `elapsed=${Date.now() - t0}ms`);
  }

  // ── available / waitMs ──
  {
    const limiter = new ModelRateLimiter(2, 1000, 2);
    check('初始满桶', limiter.available === 2, `available=${limiter.available}`);
    await limiter.acquire();
    await limiter.acquire();
    check('令牌耗尽 available=0', limiter.available === 0, `available=${limiter.available}`);
    check('无令牌时 waitMs > 0', limiter.waitMs() > 0, `waitMs=${limiter.waitMs()}`);
    await sleep(600);
    check('补充后可再取 1 个', limiter.available >= 1, `available=${limiter.available}`);
  }

  // ── 中止：排队中的请求可以被取消 ──
  {
    const limiter = new ModelRateLimiter(6, 60_000, 1); // 10s/个
    await limiter.acquire(); // 用掉 burst
    let aborted = false;
    const p = limiter.acquire(() => aborted);
    await sleep(60);
    aborted = true;
    const granted = await Promise.race([p, sleep(600).then(() => 'timeout')]);
    check('排队中被中止返回 false', granted === false, `result=${granted}`);
  }

  // ── 中止：已中止的排队者不消耗令牌 ──
  {
    const limiter = new ModelRateLimiter(6, 60_000, 1);
    await limiter.acquire(); // burst 用完
    const before = limiter.available;
    const ra = await limiter.acquire(() => true); // 立即中止
    check('已中止者立即返回 false', ra === false, `result=${ra}`);
    check('中止者未消耗令牌', limiter.available === before, `before=${before} after=${limiter.available}`);
  }

  console.log(failed === 0 ? '\n✅ 全部用例通过' : `\n❌ ${failed} 个用例失败`);
  process.exit(failed === 0 ? 0 : 1);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
