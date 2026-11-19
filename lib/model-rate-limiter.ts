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
 * 滑动窗口限流器，超过配额的请求排队等待，而不是并发冲出去。
 *
 * 限流器挂在 globalThis 上：Next.js 的各个 route handler 会各自打包，模块级
 * 变量不共享（此前「停止运行」失效就是同一个坑），必须用全局注册表才能让
 * 同一进程内的所有 run 共用同一个窗口。
 */

const GLOBAL_KEY = Symbol.for('jotl97ayswo1.modelRpmLimiter');

function sleep(ms: number) {
  return new Promise<void>((resolve) => setTimeout(resolve, ms));
}

/**
 * 滑动窗口限流器：保证任意 windowMs 内放行的请求数不超过 limit。
 *
 * 实现要点：
 * - 先到先得：用 resolve 队列排队，避免并发调用方各自自旋抢窗口。
 * - 放行时**同步**占位（push 时间戳），再 resolve 调用方，防止同一 tick 内
 *   多个调用方都看到「还有空位」而一起放行。
 * - 队列空了就停止定时器，不空转。
 */
type Waiter = { resolve: (granted: boolean) => void; shouldAbort?: () => boolean };

export class SlidingWindowLimiter {
  private readonly timestamps: number[] = [];
  private readonly waiters: Waiter[] = [];
  private pumping = false;

  constructor(
    readonly limit: number,
    readonly windowMs: number
  ) {
    if (!(limit > 0)) throw new Error('SlidingWindowLimiter: limit must be > 0');
    if (!(windowMs > 0)) throw new Error('SlidingWindowLimiter: windowMs must be > 0');
  }

  /** 当前窗口内已放行的请求数 */
  get inWindow(): number {
    this.prune(Date.now());
    return this.timestamps.length;
  }

  /** 距离下一个可用名额还需要等待多久（0 = 立即可用） */
  waitMs(now = Date.now()): number {
    this.prune(now);
    if (this.timestamps.length < this.limit) return 0;
    return Math.max(0, this.windowMs - (now - this.timestamps[0]) + 5);
  }

  /**
   * 申请一个发送名额；超限时排队等待，直到窗口腾出空位。
   *
   * shouldAbort：排队期间每轮检查一次，返回 true 就直接放弃（用于「停止运行」，
   * 避免已停止的 run 还挂在队列里占位到下一分钟）。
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

  private prune(now: number) {
    while (this.timestamps.length > 0 && now - this.timestamps[0] >= this.windowMs) {
      this.timestamps.shift();
    }
  }

  private pump() {
    if (this.pumping) return;
    this.pumping = true;

    const step = () => {
      const now = Date.now();
      this.prune(now);

      // 先剔除已中止的排队者（停止运行），不占用名额
      while (this.waiters.length > 0 && this.waiters[0].shouldAbort?.()) {
        this.waiters.shift()?.resolve(false);
      }

      // 有空位就同步占位并唤醒排队者（先到先得）
      while (this.waiters.length > 0 && this.timestamps.length < this.limit) {
        const waiter = this.waiters.shift()!;
        if (waiter.shouldAbort?.()) {
          waiter.resolve(false);
          continue;
        }
        this.timestamps.push(Date.now());
        waiter.resolve(true);
      }

      if (this.waiters.length > 0) {
        // 窗口满了：等最早的一条记录过期腾出空位。
        // 单次睡眠上限 250ms：既能在名额释放时及时唤醒，也能让排队中的
        // 中止信号（停止运行）在几百毫秒内生效，而不是干等到整分钟窗口结束。
        const untilFree =
          this.timestamps.length > 0 ? this.windowMs - (Date.now() - this.timestamps[0]) + 10 : 20;
        setTimeout(step, Math.max(10, Math.min(250, untilFree)));
      } else {
        this.pumping = false;
      }
    };

    step();
  }
}

/**
 * 网关实际配额是 60 RPM。留一点安全余量（默认 55）：
 * - 同一 Key 可能还有别的调用方（页面上的单 case 试跑、追问对话等）；
 * - 网关按「滑动 1 分钟」统计，边界处会有少量对齐误差。
 * 可用环境变量 MODEL_RPM_LIMIT 覆盖（比如换到更高配额的 Key）。
 */
function resolveRpmLimit(): number {
  const raw = Number(process.env.MODEL_RPM_LIMIT);
  if (Number.isFinite(raw) && raw > 0) return Math.floor(raw);
  return 55;
}

type LimiterRegistry = { limiter: SlidingWindowLimiter; limit: number };
const registryHost = globalThis as typeof globalThis & { [GLOBAL_KEY]?: LimiterRegistry };

/**
 * 取得进程级共享的模型调用限流器。
 * 配置变更（MODEL_RPM_LIMIT 改变）时会重建实例。
 */
export function getModelRpmLimiter(): SlidingWindowLimiter {
  const limit = resolveRpmLimit();
  const existing = registryHost[GLOBAL_KEY];
  if (existing && existing.limit === limit) return existing.limiter;
  const limiter = new SlidingWindowLimiter(limit, 60_000);
  registryHost[GLOBAL_KEY] = { limiter, limit };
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

export { sleep as sleepForLimiter };
