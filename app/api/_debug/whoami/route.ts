import { NextResponse } from 'next/server';
import { writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

// 临时诊断路由：查看公司用户信息接口 www.zhenguanyu.com/api/home/v2/user/info
// 的原始返回结构，用于确定「集团身份」应绑定哪个字段。
// 使用后请删除。
const USER_INFO_URL = 'https://www.zhenguanyu.com/api/home/v2/user/info';
const DUMP_PATH = join(tmpdir(), 'whoami-dump.json');

// 递归收集字段路径 -> 类型（值做脱敏，仅保留形态）
function describe(value: unknown, prefix = ''): Record<string, string> {
  const out: Record<string, string> = {};
  if (value === null || value === undefined) {
    out[prefix || '(root)'] = String(value);
    return out;
  }
  if (Array.isArray(value)) {
    out[prefix || '(root)'] = `array[${value.length}]`;
    if (value.length > 0) Object.assign(out, describe(value[0], `${prefix}[0]`));
    return out;
  }
  if (typeof value === 'object') {
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      const path = prefix ? `${prefix}.${k}` : k;
      if (v !== null && typeof v === 'object') {
        Object.assign(out, describe(v, path));
      } else {
        // 脱敏：数字保留位数，字符串保留长度和前 2 位
        let shape: string;
        if (typeof v === 'number') shape = `number(${v})`;
        else if (typeof v === 'string') shape = `string(len=${v.length}, head="${v.slice(0, 3)}")`;
        else shape = typeof v;
        out[path] = shape;
      }
    }
    return out;
  }
  out[prefix || '(root)'] = typeof value;
  return out;
}

export async function GET(request: Request) {
  const cookies = request.headers.get('cookie') || '';
  if (!cookies) {
    return NextResponse.json({ error: 'no cookie' }, { status: 401 });
  }
  try {
    const resp = await fetch(USER_INFO_URL, {
      method: 'GET',
      headers: { 'Content-Type': 'application/json', Cookie: cookies },
      credentials: 'omit',
    });
    const text = await resp.text();
    let data: unknown = null;
    try {
      data = JSON.parse(text);
    } catch {
      console.log('[whoami] non-json status=%s raw=%s', resp.status, text.slice(0, 500));
      return NextResponse.json({ status: resp.status, raw: text.slice(0, 500) });
    }
    const fields = describe(data);
    try {
      await writeFile(DUMP_PATH, JSON.stringify({ status: resp.status, raw: data }, null, 2), 'utf8');
    } catch {
      // ignore write failures
    }
    return NextResponse.json({
      status: resp.status,
      fields,
    });
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : String(error) },
      { status: 500 }
    );
  }
}
