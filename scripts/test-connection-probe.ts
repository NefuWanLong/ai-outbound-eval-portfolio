// 端到端自测 testModelConnection：mock 非 OpenAI 网关（无 /models），验证：
// 1) 完整端点输入不再拼出 …/chat/completions/v1/models 这类坏 URL
// 2) /models 404 时降级探测 /chat/completions，400 也视为端点可达
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { testModelConnection } from '../lib/model-gateway';

type Seen = { method: string; url: string };

function startMockServer(handler: (req: http.IncomingMessage, res: http.ServerResponse) => void): Promise<{
  server: http.Server;
  port: number;
  seen: Seen[];
}> {
  const seen: Seen[] = [];
  const server = http.createServer((req, res) => {
    seen.push({ method: req.method || '', url: req.url || '' });
    handler(req, res);
  });
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      const port = (server.address() as AddressInfo).port;
      resolve({ server, port, seen });
    });
  });
}

function json(res: http.ServerResponse, status: number, payload: unknown) {
  res.writeHead(status, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify(payload));
}

async function main() {
  let failed = 0;
  const check = (name: string, ok: boolean, detail: string) => {
    if (!ok) failed += 1;
    console.log(`${ok ? 'PASS' : 'FAIL'} ${name}\n     ${detail}`);
  };

  // ── 场景 1：非 OpenAI 网关，无 /models，chat 端点存在（返回 400 = 无有效模型） ──
  {
    const { server, port, seen } = await startMockServer((req, res) => {
      if (req.url === '/api/nlp-llm-pro-vision-server/v1/models') {
        // 模拟用户报错的 Spring 风格 404
        json(res, 404, { timestamp: '2026-11-16T04:37:20.479+00:00', path: req.url, status: 404, error: 'Not Found' });
        return;
      }
      if (req.url === '/api/nlp-llm-pro-vision-server/v1/chat/completions' && req.method === 'POST') {
        json(res, 400, { error: { message: 'model not found: __connectivity_test__' } });
        return;
      }
      json(res, 404, { timestamp: '', path: req.url, status: 404, error: 'Not Found' });
    });

    const baseInput = `http://127.0.0.1:${port}/api/nlp-llm-pro-vision-server/v1/chat/completions`;
    const result = await testModelConnection({ baseUrl: baseInput, apiKey: 'sk-test' });
    server.close();

    check(
      '完整端点输入 → /models 404 → chat 探测 400 视为可达',
      result.ok === true && Boolean('warning' in result && result.warning),
      `result=${JSON.stringify(result)}\n     requests=${JSON.stringify(seen)}`
    );
    check(
      '请求路径正确（无 …/chat/completions/v1/… 坏拼接）',
      seen.some((s) => s.url === '/api/nlp-llm-pro-vision-server/v1/models') &&
        seen.some((s) => s.url === '/api/nlp-llm-pro-vision-server/v1/chat/completions'),
      `requests=${JSON.stringify(seen)}`
    );
  }

  // ── 场景 2：标准 OpenAI 网关，/models 正常 ──
  {
    const { server, port, seen } = await startMockServer((req, res) => {
      if (req.url === '/api/llm/v1/models') {
        json(res, 200, { data: [{ id: 'model-a' }, { id: 'model-b' }] });
        return;
      }
      json(res, 404, { path: req.url, status: 404 });
    });
    const result = await testModelConnection({ baseUrl: `http://127.0.0.1:${port}/api/llm`, apiKey: 'sk-test' });
    server.close();
    check(
      '裸网关路径自动补 /v1 → /models 正常返回 2 个模型',
      result.ok === true && result.count === 2 && !('warning' in result && result.warning),
      `result=${JSON.stringify(result)}\n     requests=${JSON.stringify(seen)}`
    );
  }

  // ── 场景 3：/models 与 chat 都 404 → 明确报错并给出两个 URL ──
  {
    const { server, port } = await startMockServer((_req, res) => {
      json(res, 404, { status: 404, error: 'Not Found' });
    });
    const result = await testModelConnection({ baseUrl: `http://127.0.0.1:${port}/api/nlp-llm-pro-vision-server/v1/chat/completions`, apiKey: 'sk-test' });
    server.close();
    check(
      '两端点都 404 → 失败且提示地址写法',
      result.ok === false && result.error.includes('chat/completions') && result.error.includes('404'),
      `result=${JSON.stringify(result)}`
    );
  }

  // ── 场景 4：无 Key → 400 语义 ──
  {
    const result = await testModelConnection({ baseUrl: 'https://model.zhenguanyu.com/v1', apiKey: '' });
    check('空 Key 明确报错', result.ok === false && result.error.includes('API Key 为空'), `result=${JSON.stringify(result)}`);
  }

  if (failed > 0) {
    console.error(`\n${failed} check(s) failed`);
    process.exit(1);
  }
  console.log('\nAll checks passed');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
