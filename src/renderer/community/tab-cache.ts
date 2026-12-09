export interface CommunityTabCache {
  peek<T>(key: string): T | undefined;
  read<T>(
    key: string,
    loader: () => Promise<T>,
    options?: { ttlMs?: number; refresh?: boolean },
  ): Promise<T>;
  set<T>(key: string, value: T, ttlMs?: number): void;
  invalidate(prefixOrKey: string): void;
  clear(): void;
}

const MAX_CACHE_ENTRIES = 64;
const MAX_SHARED_SCOPES = 4;

type CacheEntry = {
  promise: Promise<unknown>;
  value?: unknown;
  hasValue: boolean;
  expiresAt: number;
};

export function createTabCache(defaultTtlMs = 120_000): CommunityTabCache {
  const entries = new Map<string, CacheEntry>();

  const evictOverflow = () => {
    while (entries.size > MAX_CACHE_ENTRIES) {
      const oldestKey = entries.keys().next().value;
      if (oldestKey === undefined) break;
      entries.delete(oldestKey);
    }
  };

  return {
    peek<T>(key: string): T | undefined {
      const existing = entries.get(key);
      if (!existing || !existing.hasValue) return undefined;
      if (existing.expiresAt <= Date.now()) {
        entries.delete(key);
        return undefined;
      }
      return existing.value as T;
    },

    read<T>(
      key: string,
      loader: () => Promise<T>,
      options?: { ttlMs?: number; refresh?: boolean },
    ): Promise<T> {
      const ttlMs = options?.ttlMs ?? defaultTtlMs;
      const refresh = options?.refresh ?? false;
      const existing = entries.get(key);
      if (!refresh && existing && existing.expiresAt > Date.now()) {
        return existing.promise as Promise<T>;
      }

      entries.delete(key);
      const promise = loader();
      const entry: CacheEntry = {
        promise,
        hasValue: false,
        expiresAt: Infinity,
      };
      entries.set(key, entry);
      evictOverflow();

      void promise.then(
        (value) => {
          if (entries.get(key) !== entry) return;
          entry.value = value;
          entry.hasValue = true;
          entry.expiresAt = Date.now() + Math.max(0, ttlMs);
        },
        () => {
          if (entries.get(key) === entry) {
            entries.delete(key);
          }
        },
      );

      return promise;
    },

    set<T>(key: string, value: T, ttlMs = defaultTtlMs): void {
      entries.delete(key);
      entries.set(key, {
        promise: Promise.resolve(value),
        value,
        hasValue: true,
        expiresAt: Date.now() + Math.max(0, ttlMs),
      });
      evictOverflow();
    },

    invalidate(prefixOrKey: string): void {
      for (const key of entries.keys()) {
        if (key === prefixOrKey || key.startsWith(prefixOrKey)) {
          entries.delete(key);
        }
      }
    },

    clear(): void {
      entries.clear();
    },
  };
}

const sharedCaches = new Map<string, CommunityTabCache>();

export function getSharedTabCache(scopeKey: string, defaultTtlMs = 120_000): CommunityTabCache {
  const existing = sharedCaches.get(scopeKey);
  if (existing) {
    sharedCaches.delete(scopeKey);
    sharedCaches.set(scopeKey, existing);
    return existing;
  }
  const created = createTabCache(defaultTtlMs);
  sharedCaches.set(scopeKey, created);
  while (sharedCaches.size > MAX_SHARED_SCOPES) {
    const oldest = sharedCaches.keys().next().value;
    if (oldest === undefined) break;
    sharedCaches.delete(oldest);
  }
  return created;
}

export function clearSharedTabCaches(): void {
  sharedCaches.clear();
}
