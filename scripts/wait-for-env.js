// 启动前自愈守卫：等待 .env.local 里的关键连接串真正就绪后，才放行 dev server 启动。
// 目的：容器重建时，环境变量注入 .env.local 与 dev server 启动之间存在时序竞争。
// 如果 dev server 抢先在连接串写好之前启动，进程内存里会锁死一个空值，导致运行期
// 一直报 "USER_POSTGRESQL_URL is not configured"（表现为“数据全空了”）。
// 本脚本轮询等待连接串写入完成，从根上避免这种“启动过早读到空值”的情况。

const fs = require('fs');
const path = require('path');

const ENV_PATH = path.join(__dirname, '..', '.env.local');
// 必须就绪的关键变量（缺任何一个都视为未就绪）
const REQUIRED_KEYS = ['USER_POSTGRESQL_URL'];
const MAX_WAIT_MS = 60_000; // 最多等 60s，超时也放行（避免本地无库场景卡死）
const INTERVAL_MS = 500;

function readEnvValue(content, key) {
  // 匹配 KEY=value，取等号后到行尾，去掉首尾引号与空白
  const re = new RegExp('^' + key + '=(.*)$', 'm');
  const m = content.match(re);
  if (!m) return '';
  return m[1].trim().replace(/^["']|["']$/g, '').trim();
}

function envReady() {
  if (!fs.existsSync(ENV_PATH)) return false;
  let content;
  try {
    content = fs.readFileSync(ENV_PATH, 'utf8');
  } catch {
    return false;
  }
  return REQUIRED_KEYS.every((k) => readEnvValue(content, k).length > 0);
}

async function main() {
  if (envReady()) {
    console.log('[wait-for-env] 环境变量已就绪，直接启动。');
    return;
  }
  console.log('[wait-for-env] 等待 .env.local 中的数据库连接串就绪...');
  const start = Date.now();
  while (Date.now() - start < MAX_WAIT_MS) {
    await new Promise((r) => setTimeout(r, INTERVAL_MS));
    if (envReady()) {
      const waited = ((Date.now() - start) / 1000).toFixed(1);
      console.log(`[wait-for-env] 连接串已就绪（等待 ${waited}s），启动 dev server。`);
      return;
    }
  }
  console.warn(
    `[wait-for-env] 等待 ${MAX_WAIT_MS / 1000}s 后仍未就绪，仍继续启动（可能是本地未配置数据库的场景）。`
  );
}

main();
