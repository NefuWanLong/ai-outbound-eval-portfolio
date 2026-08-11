'use client';

// Lightweight client-side cache for GET endpoints shared across pages.
// Goals:
//  - Deduplicate identical in-flight requests
//  - Serve cached data instantly on navigation (stale-while-revalidate)
//  - Allow explicit invalidation after mutations
//
// This avoids re-fetching identical /api/prompt-groups, /api/prompts and
// /api/datasets payloads every time the user switches between modules.

export type CachedResult<T = any> = { ok: boolean; status: number; data: T };

type Entry = {
  ts: number;
  value: CachedResult;
};

const DEFAULT_TTL = 15000; // 15s: within this window navigation reuses cache
const store = new Map<string, Entry>();
const inflight = new Map<string, Promise<CachedResult>>();

async function requestJson(url: string): Promise<CachedResult> {
  const res = await fetch(url);
  let data: any = null;
  try {
    data = await res.json();
  } catch {
    data = null;
  }
  return { ok: res.ok, status: res.status, data };
}

export async function cachedGet<T = any>(
  url: string,
  opts: { ttl?: number; force?: boolean } = {},
): Promise<CachedResult<T>> {
  const ttl = opts.ttl ?? DEFAULT_TTL;
  const now = Date.now();

  if (!opts.force) {
    const cached = store.get(url);
    if (cached && now - cached.ts < ttl && cached.value.ok) {
      return cached.value as CachedResult<T>;
    }
    const pending = inflight.get(url);
    if (pending) return pending as Promise<CachedResult<T>>;
  }

  const promise = requestJson(url)
    .then((value) => {
      if (value.ok) store.set(url, { ts: Date.now(), value });
      return value;
    })
    .finally(() => {
      inflight.delete(url);
    });

  inflight.set(url, promise);
  return promise as Promise<CachedResult<T>>;
}

// Invalidate one or more cached URLs (call after a mutation).
export function invalidateCache(...urls: string[]) {
  for (const url of urls) {
    store.delete(url);
    inflight.delete(url);
  }
}

export function invalidateAll() {
  store.clear();
  inflight.clear();
}
