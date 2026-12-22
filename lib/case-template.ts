function lastCallHeading(text: string) {
  const pattern = /^[ \t]*#{1,6}[ \t]*(?:【本通电话的实际情况】|本通电话的实际情况)[ \t]*(?:（[^\r\n]*?）|\([^\r\n]*?\))?[ \t]*[:：]?[ \t]*$|【本通电话的实际情况】/gm;
  let last = null;
  for (let match = pattern.exec(text); match; match = pattern.exec(text)) {
    last = {index: match.index, end: pattern.lastIndex};
  }
  return last;
}
const slot = /(?<!\{)\{\s*([\w.\-\u3400-\u9fff]+)\s*\}(?!\})/g;

function parameters(source: string) {
  const values = new Map<string, string>();
  const text = source.replace(/^```(?:json)?\s*|\s*```$/gi, '').trim();
  if (text.startsWith('{')) {
    try {
      const parsed = JSON.parse(text);
      for (const [key, value] of Object.entries(parsed)) {
        if (value != null) values.set(key.trim(), typeof value === 'string' ? value : JSON.stringify(value));
      }
      return values;
    } catch { /* A line such as {家长称呼}：李女士 is not JSON. */ }
  }
  for (const line of text.split(/\r?\n|[；;，,](?=\s*[\w.\-\u3400-\u9fff]{1,50}\s*[:：=])/)) {
    const row = line.trim().replace(/^(?:[-*•]\s*|\d+[、.)）]\s*)/, '');
    const pair = row.match(/^\|\s*([^|]+)\|\s*([^|]+)\|/) ?? row.match(/^([^:=：]{1,100}?)\s*[:=：]\s*(.+)$/);
    if (!pair) continue;
    const key = pair[1].replace(/[*`【】{}"']/g, '').trim();
    values.set(key, pair[2].replace(/^\*\*\s+/, '').trim());
  }
  // Case user_prompt 常是“字段为值”的背景说明，而不是键值表。
  // 例如“孩子称呼为沐杉”“最终价格为9元”；兼容中文字段名和末尾标点。
  const aliases: Record<string, string> = { 两本实物书名目: '两本实物书' };
  const byValue = /(?:^|[\n；;，,。])\s*[-*•]?\s*([^：:，,。；;\n]{2,30}?)\s*为\s*([^\n；;，,。]+)/g;
  let match: RegExpExecArray | null;
  while ((match = byValue.exec(text))) {
    const key = aliases[match[1].trim()] ?? match[1].trim();
    const value = match[2].trim();
    if (key && value) values.set(key, value);
  }
  return values;
}

// Only interpolate the template once. Values from a case are never templates.
export function renderCaseTemplate(template: string, raw: string) {
  const text = raw.trim();
  const start = lastCallHeading(template)?.end ?? 0;
  const prefix = template.slice(0, start);
  const body = template.slice(start);
  const heading = start ? lastCallHeading(text) : null;
  const sourceIndex = heading?.index ?? -1;
  const source = heading ? text.slice(heading.end).replace(/^\s*[:：]?\s*/, '') : text;
  const values = parameters(source);
  const original = values.get('原价') ?? values.get('原价格');
  if (original !== undefined) {
    if (!values.has('原价')) values.set('原价', original);
    if (!values.has('原价格')) values.set('原价格', original);
  }
  // 外呼模板优先使用同名字段；仅在缺少该字段时读取 Case 中的别名。
  if (start) {
    const aliases = [
      ['系统记录年级', '孩子年级'],
      ['小程序名', '小程序名称'],
      ['落地页封面', '落地页封面名称'],
      ['用户微信昵称', '家长微信昵称'],
      ['你的企业微信昵称', '你的企微昵称'],
      ['你的企微手机号', '你的企业微信手机号'],
    ];
    for (const [slotName, sourceName] of aliases) {
      const value = values.get(sourceName);
      if (!values.has(slotName) && value?.trim()) values.set(slotName, value);
    }
  }
  if (text) values.set('user_prompt', text);
  const missing = new Set<string>();
  let embedded = false;
  let matched = false;
  let budget = 500000;
  // An empty final section accepts the entire case background without a placeholder.
  if (start && source && /^\s*[:：]?\s*$/.test(body)) {
    return {system: prefix + '\n' + source, embedded: sourceIndex <= 0, missing: [] as string[]};
  }
  // 只计算模板中的价格差，不对 Case 文本执行表达式。
  function cents(key: string) {
    const parts = values.get(key)?.trim().match(/^[¥￥]?\s*(\d{1,12})(?:\.(\d{1,2}))?\s*元?$/);
    return parts ? Number(parts[1]) * 100 + Number((parts[2] || '').padEnd(2, '0')) : null;
  }
  const priced = body.replace(/(?<!\{)\{\s*(原价格?)\s*\}[ \t]*[-−][ \t]*\{\s*最终价格\s*\}(?!\})/g, (_, key) => {
    const before = cents(key);
    const after = cents('最终价格');
    if (before === null || after === null || before < after) {
      missing.add('大额优惠券面额');
      return '未注入';
    }
    matched = true;
    return String((before - after) / 100);
  });
  const system = prefix + priced.replace(slot, (token, key) => {
    const value = values.get(key);
    if (!value || (start && !value.trim())) {
      missing.add(key);
      return start ? '未注入' : token;
    }
    matched = true;
    budget -= value.length;
    if (budget < 0) throw new Error('参数替换超过 50 万字符，请缩短模板或参数');
    if (key === 'user_prompt') embedded = true;
    return value;
  });
  // A complete case section is authoritative when its format is free text.
  if (start && source && sourceIndex >= 0 && !matched && !missing.size) {
    return {system: prefix + '\n' + source, embedded: sourceIndex === 0, missing: [] as string[]};
  }
  return {system, callSection: start > 0, embedded: embedded || (start > 0 && matched && sourceIndex <= 0), missing: Array.from(missing)};
}
