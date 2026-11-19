/**
 * 模型网关全局限流器（进程级 RPM 闸门，**按网关凭据分桶**）。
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
 * ── 为什么必须按凭据分桶（2026-11-19 性能修复）──
 * 最初所有模型调用共用一个 50 RPM 篮子，但「第一步生成模型」和「第二步评测
 * 模型」实际走的是**两个完全不同的网关和 Key**：
 *   生成 ai-call      → nlp.zhenguanyu.com  + 独立 Key
 *   评测 deepseek/glm → model.zhenguanyu.com + 全局 Key
 * 实测（scripts/probe-quota-isolation.ts）：两个网关各打 35 个并发请求，
 * 双方都是 0 × 429；而 nlp 网关连打 200 个并发请求也毫无限流。说明两个
 * 网关的配额**彼此独立**。共用一个桶的结果是：生成调用白白吃掉评测的配额，
 * 一次多 run 对比被硬压在 50 请求/分钟，比网关真实能力慢好几倍。
 * 因此改为「一个凭据一个桶」：同 Key + 同 host 才共享配额。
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

const GLOBAL_KEY = Symbol.for('jotl97ayswo1.modelRpmLimiters');

/**
 * 桶身份：同一个 baseUrl host + 同一个 API Key 才共享配额。
 * 不同的（host, key）组合视为不同配额，各自独立限速。
 */
export type LimiterBucket = {
  /** 桶标识（host + key 指纹），相同 = 共享配额 */
  id: string;
  /**
   * global  = 走全局配置（已知 60 RPM 硬限流，按 50/min 保守压）
   * dedicated = 模型自带独立 baseUrl/Key，实测配额宽松或独立，
   *             给更高速率让两路并发（生成/评测）互不挤占
   */
  tier: 'global' | 'dedicated';
};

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
 * 全局配置网关：实测 60 RPM 硬限流。默认 rate=50 + burst=4 → 任意滚动 60s
 * 内最多 54 个，给「同一 Key 的其他调用方」和窗口对齐误差留出余量。
 *
 * 独立配置网关（模型自带 baseUrl/Key）：实测 nlp.zhenguanyu.com 在 200 并发
 * 下无 429，配额明显独立且宽松。这里给更高的斜率，避免成为新瓶颈。
 *
 * 可用环境变量覆盖：
 * - MODEL_RPM_LIMIT：全局桶稳态速率（次/分钟），默认 50
 * - MODEL_RPM_BURST：全局桶瞬时突发量，默认 4
 * - MODEL_DEDICATED_RPM_LIMIT：独立桶稳态速率，默认 240
 * - MODEL_DEDICATED_RPM_BURST：独立桶瞬时突发量，默认 8
 */
function resolveConfig(tier: LimiterBucket['tier']) {
  const read = (name: string, fallback: number) => {
    const raw = Number(process.env[name]);
    return Number.isFinite(raw) && raw > 0 ? Math.floor(raw) : fallback;
  };
  if (tier === 'dedicated') {
    return {
      rateLimit: read('MODEL_DEDICATED_RPM_LIMIT', 240),
      burst: read('MODEL_DEDICATED_RPM_BURST', 8),
    };
  }
  return {
    rateLimit: read('MODEL_RPM_LIMIT', 50),
    burst: read('MODEL_RPM_BURST', 4),
  };
}

type LimiterRegistryEntry = { limiter: ModelRateLimiter; rateLimit: number; burst: number };
// bucketId -> entry。每个 (host, key) 组合一个独立配额。
type LimiterRegistry = Map<string, LimiterRegistryEntry>;
const registryHost = globalThis as typeof globalThis & { [GLOBAL_KEY]?: LimiterRegistry };

function getRegistry(): LimiterRegistry {
  if (!registryHost[GLOBAL_KEY]) registryHost[GLOBAL_KEY] = new Map();
  return registryHost[GLOBAL_KEY]!;
}

/**
 * 取得指定桶的进程级限流器。
 * 配置变更（RPM 环境变量改变）时按桶重建实例。
 *
 * bucket 缺省 = 全局桶（兼容旧调用方）。
 */
export function getModelRpmLimiter(bucket: LimiterBucket = { id: 'global', tier: 'global' }): ModelRateLimiter {
  const { rateLimit, burst } = resolveConfig(bucket.tier);
  const registry = getRegistry();
  const existing = registry.get(bucket.id);
  if (existing && existing.rateLimit === rateLimit && existing.burst === burst) return existing.limiter;
  const limiter = new ModelRateLimiter(rateLimit, 60_000, burst);
  registry.set(bucket.id, { limiter, rateLimit, burst });
  return limiter;
}

/**
 * 每个模型调用前 await 一次，拿到名额再发请求。
 * 返回 false = 排队期间被中止（如用户点了停止运行），调用方应放弃本次请求。
 *
 * bucket 缺省 = 全局桶；model-gateway 会传入按网关凭据派生的桶，
 * 让「生成」和「评测」两条独立配额并行推进。
 */
export function acquireModelRequestSlot(shouldAbort?: () => boolean, bucket?: LimiterBucket): Promise<boolean> {
  return getModelRpmLimiter(bucket).acquire(shouldAbort);
}

/** 测试用：清空全局限流器（不影响线上运行） */
export function resetModelRpmLimiter() {
  delete registryHost[GLOBAL_KEY];
}

/**
 * 由网关配置派生桶标识。
 *
 * 关键：不同 host 或不同 Key = 不同配额（实测两个网关配额独立），
 * 因此可以作为两个互不干扰的桶。Key 只参与哈希，绝不明文留存。
 */
export function resolveLimiterBucket(config: {
  baseUrl: string;
  apiKey: string;
  /** 是否来自「模型自定义配置」（自带 baseUrl/Key），决定用哪档速率 */
  dedicated?: boolean;
}): LimiterBucket {
  let host = 'unknown';
  try {
    host = new URL(config.baseUrl).host;
  } catch {
    host = String(config.baseUrl || 'unknown');
  }
  // 用 host + key 的简单指纹作桶 id；不保存明文 key
  const keyFingerprint = cryptoHash(config.apiKey || '');
  return {
    id: `${host}::${keyFingerprint}`,
    tier: config.dedicated ? 'dedicated' : 'global',
  };
}

/** 轻量哈希（无需引入 node:crypto，避免 edge 打包问题） */
function cryptoHash(value: string): string {
  let hash = 0;
  for (let i = 0; i < value.length; i += 1) {
    hash = (hash * 31 + value.charCodeAt(i)) | 0;
  }
  return `${value.length}x${(hash >>> 0).toString(36)}`;
}
