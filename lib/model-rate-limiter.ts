/**
 * 模型网关全局限流器（进程级 RPM 闸门）。
 *
 * 背景：网关对「每个用户」有硬性 RPM 限制（实测 60 次/分钟，超限直接返回
 * 429 TOO_MANY_REQUESTS，报文：`用户 RPM 超限：60/1m0s（当前 60）`）。
 *
 * 而一次「多模型对比」会同时发起 N 个 run（prompts × models），每个 run 又有
 * 自己的并发 worker；每个 case 至少 2 次模型调用（生成 + 评审）。这些请求
 * 全部打在同一个 API Key 上，瞬时并发远超 60/min，于是整批一起撞 429。
 *
 * 单靠「失败后重试」救不回来：退避几秒后窗口依然满的，重试只会继续撞墙。
 * 所以必须在**发起请求之前**就把速率压到配额以下——所有模型调用共用一个
 * 限流器，超过配额的请求排队等待，而不是并发冲出去。
 *
 * 为什么是「令牌桶」而不是「固定窗口计数」：
 * 固定窗口（每 60s 放行 N 个）会在窗口边界处瞬间放行一整批，而网关是按
 * **滚动 60s** 统计的——边界那一批会撞上上一窗口的请求，照样 429（实测：
 * 滑动窗口 55/min 在第 56 个请求上仍然被拒）。
 * 令牌桶把速率摊平：任意滚动 60s 内最多 burst + rate 个请求。默认
 * rate=50、burst=4 → 最多 54 个，稳稳压在 60 以下。
 *
 * 限流器挂在 globalThis 上：Next.js 的各个 route handler 会各自打包，模块级
 * 变量不共享（此前「停止运行」失效就是同一个坑），必须用全局注册表才能让
 * 同一进程内的所有 run 共用同一个配额。
 */

const GLOBAL_KEY = Symbol.for('jotl97ayswo1.modelRpmLimiter');

type Waiter = { resolve: (granted: boolean) => void; shouldAbort?: () => boolean };

/**
 * 令牌桶限流器。
 *
 * - capacity（桶容量 = burst）：允许的瞬时突发量，决定冷启动时能立刻打出几个请求；
 * - refillRatePerMs：稳态补充速率（rate / windowMs）。
 *
 * 任意长度为 windowMs 的时间窗内，最多放行 burst + rate 个请求，因此只要
 * burst + rate <= 网关配额，就不会触发 429。
 */
export class ModelRateLimiter {
  private tokens: number;
  private lastRefillAt: number;
  private readonly waiters: Waiter[] = [];
  private pumping = false;

  constructor(
    readonly rateLimit: number,
    readonly windowMs: number,
    readonly burst: number = 1
  ) {
    if (!(rateLimit > 0)) throw new Error('ModelRateLimiter: rateLimit must be > 0');
    if (!(windowMs > 0)) throw new Error('ModelRateLimiter: windowMs must be > 0');
    if (!(burst >= 1)) throw new Error('ModelRateLimiter: burst must be >= 1');
    this.tokens = burst;
    this.lastRefillAt = Date.now();
  }

  /** 当前可用令牌（向下取整，仅用于观测） */
  get available(): number {
    this.refill(Date.now());
    return Math.floor(this.tokens);
  }

  /** 距离拿到下一个令牌还需要等待多久（0 = 立即可用） */
  waitMs(now = Date.now()): number {
    this.refill(now);
    if (this.tokens >= 1) return 0;
    return Math.ceil((1 - this.tokens) / this.refillRatePerMs());
  }

  /**
   * 申请一个发送名额；无令牌时排队等待。
   *
   * shouldAbort：排队期间会反复检查，返回 true 就立即放弃（用于「停止运行」，
   * 避免已停止的 run 挂在队列里占位）。
   * 返回 true = 拿到名额，false = 被中止。
   */
  acquire(shouldAbort?: () => boolean): Promise<boolean> {
    // 已经该中止的请求不必入队（停止运行时立即返回）
    if (shouldAbort?.()) return Promise.resolve(false);
    return new Promise<boolean>((resolve) => {
      this.waiters.push({ resolve, shouldAbort });
      this.pump();
    });
  }

  private refillRatePerMs() {
    return this.rateLimit / this.windowMs;
  }

  private refill(now: number) {
    const elapsed = now - this.lastRefillAt;
    if (elapsed <= 0) return;
    this.lastRefillAt = now;
    this.tokens = Math.min(this.burst, this.tokens + elapsed * this.refillRatePerMs());
  }

  private pump() {
    if (this.pumping) return;
    this.pumping = true;

    const step = () => {
      const now = Date.now();
      this.refill(now);

      // 先剔除已中止的排队者（停止运行），不消耗令牌
      while (this.waiters.length > 0 && this.waiters[0].shouldAbort?.()) {
        this.waiters.shift()?.resolve(false);
      }

      // 有令牌就同步扣减并唤醒排队者（先到先得）
      while (this.waiters.length > 0 && this.tokens >= 1) {
        const waiter = this.waiters.shift()!;
        if (waiter.shouldAbort?.()) {
          waiter.resolve(false);
          continue;
        }
        this.tokens -= 1;
        waiter.resolve(true);
      }

      if (this.waiters.length > 0) {
        // 等下一个令牌。单次睡眠上限 250ms：既能在令牌就绪时及时唤醒，
        // 也能让排队中的中止信号在几百毫秒内生效。
        const untilToken = this.waitMs(now);
        setTimeout(step, Math.max(10, Math.min(250, untilToken || 10)));
      } else {
        this.pumping = false;
      }
    };

    step();
  }
}

/**
 * 网关实际配额是 60 RPM。默认 rate=50 + burst=4 → 任意滚动 60s 内最多 54 个，
 * 给「同一 Key 的其他调用方」和窗口对齐误差留出余量。
 *
 * 可用环境变量覆盖：
 * - MODEL_RPM_LIMIT：稳态速率（次/分钟），默认 50
 * - MODEL_RPM_BURST：瞬时突发量，默认 4
 */
function resolveConfig() {
  const rateRaw = Number(process.env.MODEL_RPM_LIMIT);
  const burstRaw = Number(process.env.MODEL_RPM_BURST);
  const rateLimit = Number.isFinite(rateRaw) && rateRaw > 0 ? Math.floor(rateRaw) : 50;
  const burst = Number.isFinite(burstRaw) && burstRaw > 0 ? Math.floor(burstRaw) : 4;
  return { rateLimit, burst };
}

type LimiterRegistry = { limiter: ModelRateLimiter; rateLimit: number; burst: number };
const registryHost = globalThis as typeof globalThis & { [GLOBAL_KEY]?: LimiterRegistry };

/**
 * 取得进程级共享的模型调用限流器。
 * 配置变更（MODEL_RPM_LIMIT / MODEL_RPM_BURST 改变）时会重建实例。
 */
export function getModelRpmLimiter(): ModelRateLimiter {
  const { rateLimit, burst } = resolveConfig();
  const existing = registryHost[GLOBAL_KEY];
  if (existing && existing.rateLimit === rateLimit && existing.burst === burst) return existing.limiter;
  const limiter = new ModelRateLimiter(rateLimit, 60_000, burst);
  registryHost[GLOBAL_KEY] = { limiter, rateLimit, burst };
  return limiter;
}

/**
 * 每个模型调用前 await 一次，拿到名额再发请求。
 * 返回 false = 排队期间被中止（如用户点了停止运行），调用方应放弃本次请求。
 */
export function acquireModelRequestSlot(shouldAbort?: () => boolean): Promise<boolean> {
  return getModelRpmLimiter().acquire(shouldAbort);
}

/** 测试用：清空全局限流器（不影响线上运行） */
export function resetModelRpmLimiter() {
  delete registryHost[GLOBAL_KEY];
}
