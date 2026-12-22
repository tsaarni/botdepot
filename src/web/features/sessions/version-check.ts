/** Check the npm registry directly from the browser for a newer BotDepot release, with semver comparison and caching. */
import { packageVersion } from "../../../shared/cli-command.ts";

const REGISTRY_URL = "https://registry.npmjs.org/botdepot";
const CACHE_TTL_MS = 5 * 60 * 1000;

export interface VersionCheckResult {
  current: string;
  latest: string | null;
  updateAvailable: boolean;
  error?: string;
}

interface ParsedSemver {
  major: number;
  minor: number;
  patch: number;
  prerelease: Array<number | string>;
}

interface RegistryMetadata {
  "dist-tags"?: Record<string, string>;
  versions?: Record<string, unknown>;
}

function parseSemver(raw: string): ParsedSemver | null {
  const m = /^v?(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?(?:\+.*)?$/.exec(raw.trim());
  if (!m) return null;
  const prerelease = m[4]
    ? m[4].split(".").map((part) => (/^\d+$/.test(part) ? Number(part) : part))
    : [];
  return {
    major: Number(m[1]),
    minor: Number(m[2]),
    patch: Number(m[3]),
    prerelease,
  };
}

/** Compare two semver strings (`< 0` if `a < b`, `0` if equal, `> 0` if `a > b`). */
export function compareVersions(a: string, b: string): number {
  const pa = parseSemver(a);
  const pb = parseSemver(b);
  if (!pa || !pb) return a.localeCompare(b);
  if (pa.major !== pb.major) return pa.major - pb.major;
  if (pa.minor !== pb.minor) return pa.minor - pb.minor;
  if (pa.patch !== pb.patch) return pa.patch - pb.patch;
  if (pa.prerelease.length === 0 && pb.prerelease.length === 0) return 0;
  if (pa.prerelease.length === 0) return 1;
  if (pb.prerelease.length === 0) return -1;
  const len = Math.max(pa.prerelease.length, pb.prerelease.length);
  for (let i = 0; i < len; i++) {
    const ia = pa.prerelease[i];
    const ib = pb.prerelease[i];
    if (ia === undefined) return -1;
    if (ib === undefined) return 1;
    if (ia === ib) continue;
    if (typeof ia === "number" && typeof ib === "number") return ia - ib;
    if (typeof ia === "number") return -1;
    if (typeof ib === "number") return 1;
    return ia < ib ? -1 : 1;
  }
  return 0;
}

/**
 * Pick the relevant latest version from npm registry metadata. Prerelease builds compare against
 * all published versions (including newer prereleases); stable builds follow `dist-tags.latest`.
 */
export function pickLatestVersion(current: string, registry: RegistryMetadata): string | null {
  const parsed = parseSemver(current);
  const isPrerelease = Boolean(parsed && parsed.prerelease.length > 0);
  if (!isPrerelease) {
    const latest = registry["dist-tags"]?.latest;
    return latest && parseSemver(latest) ? latest : null;
  }
  const candidates = new Set<string>();
  const distLatest = registry["dist-tags"]?.latest;
  if (distLatest && parseSemver(distLatest)) candidates.add(distLatest);
  for (const v of Object.keys(registry.versions ?? {})) {
    if (parseSemver(v)) candidates.add(v);
  }
  let best: string | null = null;
  for (const v of candidates) {
    if (!best || compareVersions(v, best) > 0) best = v;
  }
  return best;
}

let cached: { at: number; result: VersionCheckResult } | null = null;

/** Query the npm registry directly for the latest published BotDepot version (cached for 5 minutes). */
export async function checkLatestVersion(
  signal?: AbortSignal,
  current = packageVersion,
): Promise<VersionCheckResult> {
  const now = Date.now();
  if (cached && cached.result.current === current && now - cached.at < CACHE_TTL_MS) {
    return cached.result;
  }
  try {
    const res = await fetch(REGISTRY_URL, {
      headers: { accept: "application/vnd.npm.install-v1+json" },
      signal,
    });
    if (!res.ok) {
      return {
        current,
        latest: null,
        updateAvailable: false,
        error: `Registry returned HTTP ${res.status}`,
      };
    }
    const meta = (await res.json()) as RegistryMetadata;
    const latest = pickLatestVersion(current, meta);
    const updateAvailable = latest !== null && compareVersions(latest, current) > 0;
    const result: VersionCheckResult = { current, latest, updateAvailable };
    cached = { at: now, result };
    return result;
  } catch (err) {
    if (signal?.aborted) throw err;
    return {
      current,
      latest: null,
      updateAvailable: false,
      error: "Could not reach npm registry",
    };
  }
}
