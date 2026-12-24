/** Listen address parsing and host classification helpers for `botdepot serve` and Vite dev server. */

export interface ListenAddress {
  host: string;
  port?: number;
}

export function stripHostBrackets(host: string): string {
  return host.replace(/^\[|\]$/g, "");
}

export function isLoopbackHost(host: string): boolean {
  const clean = stripHostBrackets(host).toLowerCase();
  return clean === "127.0.0.1" || clean === "localhost" || clean === "::1";
}

export function isWildcardHost(host: string): boolean {
  const clean = stripHostBrackets(host).toLowerCase();
  return clean === "0.0.0.0" || clean === "::";
}

export function formatUrlHost(host: string): string {
  const clean = stripHostBrackets(host);
  return clean.includes(":") ? `[${clean}]` : clean;
}

export function formatHostPort(host: string, port: number): string {
  return `${formatUrlHost(host)}:${port}`;
}

/** Return a locally reachable URL (`http` or `https`) for a bound listen host and port. */
export function formatListenUrl(
  host: string,
  port: number,
  scheme: "http" | "https" = "https",
): string {
  const clean = stripHostBrackets(host);
  if (clean === "0.0.0.0") return `${scheme}://127.0.0.1:${port}`;
  if (clean === "::") return `${scheme}://[::1]:${port}`;
  return `${scheme}://${formatUrlHost(clean)}:${port}`;
}

/**
 * Parse a `--listen` value (`<host>`, `<host>:<port>`, `[<ipv6>]`, or `[<ipv6>]:<port>`).
 * Bare IPv6 literals without brackets (such as `::` or `::1`) are treated as host-only.
 */
export function parseListenAddress(raw: string): ListenAddress {
  const value = raw.trim();
  if (!value) {
    throw new Error(`Invalid listen address: ${JSON.stringify(raw)}`);
  }

  if (value.startsWith("[")) {
    const match = /^\[([^\]]+)\](?::(\d+))?$/.exec(value);
    if (!match) {
      throw new Error(`Invalid IPv6 listen address: ${value}`);
    }
    const host = match[1].trim();
    if (!host) {
      throw new Error(`Invalid IPv6 listen address: ${value}`);
    }
    if (match[2] !== undefined) {
      return { host, port: parsePortNumber(match[2], value) };
    }
    return { host };
  }

  const firstColon = value.indexOf(":");
  const lastColon = value.lastIndexOf(":");
  if (firstColon !== -1 && firstColon === lastColon) {
    const host = value.slice(0, firstColon).trim();
    const portStr = value.slice(firstColon + 1).trim();
    if (!host) {
      throw new Error(`Missing host in listen address: ${value}`);
    }
    if (!portStr) {
      throw new Error(`Missing port in listen address: ${value}`);
    }
    return { host, port: parsePortNumber(portStr, value) };
  }

  return { host: value };
}

function parsePortNumber(portStr: string, context: string): number {
  if (!/^\d+$/.test(portStr)) {
    throw new Error(`Invalid port in listen address: ${context}`);
  }
  const port = Number(portStr);
  if (!Number.isInteger(port) || port < 0 || port > 65535) {
    throw new Error(`Invalid port in listen address: ${context}`);
  }
  return port;
}
