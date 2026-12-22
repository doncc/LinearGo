/**
 * GitHub Release 新版检测（服务端缓存，静默降级，不返回任何下载地址）
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DEFAULT_GITHUB_REPO = 'doncc/LinearGo';
const SUCCESS_CACHE_MS = 6 * 60 * 60 * 1000;
const FAILURE_CACHE_MS = 30 * 60 * 1000;
const REQUEST_TIMEOUT_MS = 5000;

export interface VersionCheckResult {
  currentVersion: string;
  latestVersion: string | null;
  hasUpdate: boolean;
  checkedAt: string;
}

let cachedResult: { data: VersionCheckResult; expiresAt: number } | null = null;

export function readCurrentVersion(): string {
  const candidates = [
    path.resolve(__dirname, '../../package.json'),
    path.resolve(process.cwd(), 'apps/server/package.json'),
    path.resolve(process.cwd(), 'package.json'),
  ];
  for (const file of candidates) {
    try {
      if (fs.existsSync(file)) {
        const parsed = JSON.parse(fs.readFileSync(file, 'utf8')) as { version?: unknown };
        if (typeof parsed.version === 'string' && parsed.version.trim()) {
          return parsed.version.trim();
        }
      }
    } catch {
      // 读取失败则继续尝试下一候选路径
    }
  }
  return '0.0.0';
}

export function normalizeSemver(raw: string): [number, number, number] | null {
  const m = /^v?(\d+)\.(\d+)\.(\d+)$/i.exec(raw.trim());
  if (!m) return null;
  return [Number(m[1]), Number(m[2]), Number(m[3])];
}

export function isNewerVersion(current: string, candidate: string): boolean {
  const cur = normalizeSemver(current);
  const next = normalizeSemver(candidate);
  if (!cur || !next) return false;
  for (let i = 0; i < 3; i += 1) {
    if (next[i] > cur[i]) return true;
    if (next[i] < cur[i]) return false;
  }
  return false;
}

export function resetVersionCheckCache() {
  cachedResult = null;
}

export async function checkLatestRelease(options?: {
  repo?: string;
  currentVersion?: string;
  fetchImpl?: typeof fetch;
  forceRefresh?: boolean;
}): Promise<VersionCheckResult> {
  const currentVersion = options?.currentVersion || readCurrentVersion();
  const useDefaultCache = !options?.repo && !options?.currentVersion && !options?.fetchImpl;
  const now = Date.now();

  if (useDefaultCache && !options?.forceRefresh && cachedResult && cachedResult.expiresAt > now) {
    return cachedResult.data;
  }

  const checkedAt = new Date(now).toISOString();
  const fallback: VersionCheckResult = {
    currentVersion,
    latestVersion: null,
    hasUpdate: false,
    checkedAt,
  };

  if (process.env.UPDATE_CHECK_DISABLED === 'true' && !options?.fetchImpl) {
    return fallback;
  }

  const repo = options?.repo || process.env.GITHUB_REPO || DEFAULT_GITHUB_REPO;
  const fetchFn = options?.fetchImpl || fetch;

  try {
    const res = await fetchFn(`https://api.github.com/repos/${repo}/releases/latest`, {
      headers: {
        Accept: 'application/vnd.github+json',
        'User-Agent': `LinearGo/${currentVersion}`,
      },
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });

    if (!res.ok) {
      if (useDefaultCache) {
        cachedResult = { data: fallback, expiresAt: now + FAILURE_CACHE_MS };
      }
      return fallback;
    }

    const body = (await res.json()) as { tag_name?: unknown };
    const tag = typeof body.tag_name === 'string' ? body.tag_name.trim() : '';
    const parsed = normalizeSemver(tag);
    if (!parsed) {
      if (useDefaultCache) {
        cachedResult = { data: fallback, expiresAt: now + FAILURE_CACHE_MS };
      }
      return fallback;
    }

    const latestVersion = parsed.join('.');
    const result: VersionCheckResult = {
      currentVersion,
      latestVersion,
      hasUpdate: isNewerVersion(currentVersion, latestVersion),
      checkedAt,
    };

    if (useDefaultCache) {
      cachedResult = { data: result, expiresAt: now + SUCCESS_CACHE_MS };
    }
    return result;
  } catch {
    if (useDefaultCache) {
      cachedResult = { data: fallback, expiresAt: now + FAILURE_CACHE_MS };
    }
    return fallback;
  }
}
