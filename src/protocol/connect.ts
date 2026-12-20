/** Pure parser/formatter for `--connect` URLs and `--auth <token>[.<fingerprint>]` credentials. */
import type { ServerConfig } from "./server-config.ts";

interface AuthParts {
  token: string;
  fingerprint: string;
}

export interface ConnectionTarget {
  host: string;
  port: number;
  url: string;
  token: string;
  /** The pinned certificate fingerprint; absent for an `http://` (insecure) server. */
  fingerprint?: string;
  /** The `--auth` value: `<token>.<fingerprint>`, or `<token>` for an insecure server. */
  auth: string;
  /** `https://` with a pinned certificate; false for a server with `listen.insecure`. */
  secure: boolean;
}

/** The bearer token: letters and digits only, so it reads and selects as one word. */
export const TOKEN_RE = /^[A-Za-z0-9]{6,128}$/;

const TOKEN_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789";
/** 43 letters and digits carry 256 bits, as many as 32 random bytes. */
const TOKEN_LENGTH = 43;

/** A random bearer token of letters and digits, drawn without modulo bias. */
export function generateToken(): string {
  let token = "";
  while (token.length < TOKEN_LENGTH) {
    for (const byte of crypto.getRandomValues(new Uint8Array(64))) {
      // 248 = 4 * 62: bytes at or above it would favor the first characters.
      if (byte < 248 && token.length < TOKEN_LENGTH) token += TOKEN_ALPHABET[byte % 62];
    }
  }
  return token;
}
/** The certificate's SHA-256 fingerprint, base64url. */
const FINGERPRINT_RE = /^[A-Za-z0-9_-]{16,128}$/;

export function formatAuth(token: string, fingerprint: string): string {
  return `${token}.${fingerprint}`;
}

export function parseAuth(raw: string): AuthParts {
  const trimmed = raw.trim();
  const dotIdx = trimmed.indexOf(".");
  if (dotIdx <= 0 || dotIdx === trimmed.length - 1 || trimmed.indexOf(".", dotIdx + 1) !== -1) {
    throw new Error("Invalid --auth value: expected <token>.<fingerprint>");
  }
  const token = trimmed.slice(0, dotIdx);
  const fingerprint = trimmed.slice(dotIdx + 1);
  if (!TOKEN_RE.test(token) || !FINGERPRINT_RE.test(fingerprint)) {
    throw new Error(
      "Invalid --auth value: the token must be letters and digits, the fingerprint base64url",
    );
  }
  return { token, fingerprint };
}

/**
 * Parse `--connect` and `--auth`. An `https://` URL needs `<token>.<fingerprint>` and pins the
 * certificate; an `http://` URL (a server with `listen.insecure`) takes the bare `<token>`.
 */
export function parseConnection(connectUrl: string, authRaw: string): ConnectionTarget {
  const trimmedUrl = connectUrl.trim();
  let parsed: URL;
  try {
    parsed = new URL(trimmedUrl);
  } catch {
    throw new Error(`Invalid --connect URL: ${connectUrl}`);
  }
  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
    throw new Error(`--connect URL must use https:// or http:// (got ${parsed.protocol})`);
  }
  const secure = parsed.protocol === "https:";
  const host = parsed.hostname.replace(/^\[|\]$/g, "");
  if (!host) {
    throw new Error(`Missing host in --connect URL: ${connectUrl}`);
  }
  const port = parsed.port ? Number(parsed.port) : secure ? 443 : 80;
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error(`Invalid port in --connect URL: ${connectUrl}`);
  }
  const formattedHost = host.includes(":") ? `[${host}]` : host;
  const url = `${secure ? "https" : "http"}://${formattedHost}:${port}`;
  if (!secure) {
    const token = authRaw.trim();
    if (!TOKEN_RE.test(token)) {
      throw new Error(
        "Invalid --auth value: an http:// --connect URL takes <token> without a fingerprint",
      );
    }
    return { host, port, url, token, auth: token, secure };
  }
  const { token, fingerprint } = parseAuth(authRaw);
  return { host, port, url, token, fingerprint, auth: formatAuth(token, fingerprint), secure };
}

/** The connection `server.json` describes: the same target `--connect` and `--auth` give. */
export function connectionFromServerConfig(config: ServerConfig): ConnectionTarget {
  const auth = config.fingerprint ? formatAuth(config.token, config.fingerprint) : config.token;
  return parseConnection(config.url, auth);
}

/** The target is plain HTTP to another host, so the token and traffic cross the network unencrypted. */
export function isUnencryptedRemote(target: ConnectionTarget): boolean {
  const host = target.host.toLowerCase();
  return !target.secure && host !== "127.0.0.1" && host !== "localhost" && host !== "::1";
}
