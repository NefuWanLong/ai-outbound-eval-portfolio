// Only interpolate the template once. Values from a case are never templates.
export function renderCaseTemplate(template: string, raw: string) {
  const text = raw.trim();
  const values = new Map<string, string>();
  if (text.startsWith('{')) {
    try {
      const parsed = JSON.parse(text);
      for (const [key, value] of Object.entries(parsed)) {
        if (value != null) values.set(key, typeof value === 'string' ? value : JSON.stringify(value));
      }
    } catch { /* Unstructured background remains available in full. */ }
  } else {
    for (const line of text.split(/\r?\n/)) {
      const pair = line.match(/^\s*([^:=：]{1,100}?)\s*[:=：]\s*(.+)$/);
      if (pair) values.set(pair[1].trim(), pair[2].trim());
    }
  }
  if (text) values.set('user_prompt', text);
  const missing = new Set<string>();
  let embedded = false;
  let budget = 500000;
  const system = template.replace(/(?<!\{)\{\s*([\w.\-\u3400-\u9fff]+)\s*\}(?!\})/g, (token, key) => {
    const value = values.get(key);
    if (!value) { missing.add(key); return token; }
    budget -= value.length;
    if (budget < 0) throw new Error('参数替换超过 50 万字符，请缩短模板或参数');
    if (key === 'user_prompt') embedded = true;
    return value;
  });
  return {system, embedded, missing: Array.from(missing)};
}
