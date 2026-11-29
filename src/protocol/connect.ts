/** Pure parser/formatter for HTTPS `--connect` URLs and `--auth <token>.<fingerprint>` credentials. */

export interface AuthParts {
  token: string;
  fingerprint: string;
}

export interface ConnectionTarget extends AuthParts {
  host: string;
  port: number;
  url: string;
  auth: string;
}

const BASE64URL_RE = /^[A-Za-z0-9_-]{16,128}$/;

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
  if (!BASE64URL_RE.test(token) || !BASE64URL_RE.test(fingerprint)) {
    throw new Error("Invalid --auth value: token and fingerprint must be base64url strings");
  }
  return { token, fingerprint };
}

export function parseHttpsConnection(connectUrl: string, authRaw: string): ConnectionTarget {
  const trimmedUrl = connectUrl.trim();
  let parsed: URL;
  try {
    parsed = new URL(trimmedUrl);
  } catch {
    throw new Error(`Invalid --connect URL: ${connectUrl}`);
  }
  if (parsed.protocol !== "https:") {
    throw new Error(`--connect URL must use https:// (got ${parsed.protocol})`);
  }
  const host = parsed.hostname.replace(/^\[|\]$/g, "");
  if (!host) {
    throw new Error(`Missing host in --connect URL: ${connectUrl}`);
  }
  const port = parsed.port ? Number(parsed.port) : 443;
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error(`Invalid port in --connect URL: ${connectUrl}`);
  }
  const { token, fingerprint } = parseAuth(authRaw);
  const formattedHost = host.includes(":") ? `[${host}]` : host;
  const url = `https://${formattedHost}:${port}`;
  return { host, port, url, token, fingerprint, auth: formatAuth(token, fingerprint) };
}
