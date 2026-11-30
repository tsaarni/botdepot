/** Pure-Node self-signed ECDSA P-256 TLS certificate generator and persisted remote credentials. */
import { createHash, generateKeyPairSync, randomBytes, sign, X509Certificate } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { TOKEN_RE } from "../protocol/connect.ts";
import { configDir } from "../shared/paths.ts";
import { isWildcardHost, stripHostBrackets } from "./listen.ts";

export interface GeneratedCertificate {
  certPem: string;
  keyPem: string;
  fingerprint: string;
}

export interface ServerCredentials extends GeneratedCertificate {
  token: string;
}

export interface CustomTlsPaths {
  cert?: string;
  key?: string;
}

const CERT_VALIDITY_DAYS = 365;
const RENEW_WINDOW_MS = 7 * 24 * 60 * 60 * 1000;

function encodeDerLength(len: number): Buffer {
  if (len < 0x80) return Buffer.from([len]);
  const bytes: number[] = [];
  let n = len;
  while (n > 0) {
    bytes.unshift(n & 0xff);
    n >>= 8;
  }
  return Buffer.from([0x80 | bytes.length, ...bytes]);
}

function derTag(tag: number, content: Buffer): Buffer {
  return Buffer.concat([Buffer.from([tag]), encodeDerLength(content.length), content]);
}

function derSequence(items: Buffer[]): Buffer {
  return derTag(0x30, Buffer.concat(items));
}

function derSet(items: Buffer[]): Buffer {
  return derTag(0x31, Buffer.concat(items));
}

function derInteger(bytes: Buffer): Buffer {
  let start = 0;
  while (start < bytes.length - 1 && bytes[start] === 0) start += 1;
  let slice = bytes.subarray(start);
  if (slice[0] & 0x80) {
    slice = Buffer.concat([Buffer.from([0x00]), slice]);
  }
  return derTag(0x02, slice);
}

function derBitString(bytes: Buffer): Buffer {
  return derTag(0x03, Buffer.concat([Buffer.from([0x00]), bytes]));
}

function derOctetString(bytes: Buffer): Buffer {
  return derTag(0x04, bytes);
}

function derUtf8String(text: string): Buffer {
  return derTag(0x0c, Buffer.from(text, "utf8"));
}

function derOid(oid: string): Buffer {
  const parts = oid.split(".").map((n) => Number.parseInt(n, 10));
  const out: number[] = [parts[0] * 40 + parts[1]];
  for (let i = 2; i < parts.length; i += 1) {
    let v = parts[i];
    const encoded: number[] = [v & 0x7f];
    v >>= 7;
    while (v > 0) {
      encoded.unshift((v & 0x7f) | 0x80);
      v >>= 7;
    }
    out.push(...encoded);
  }
  return derTag(0x06, Buffer.from(out));
}

function derUtcTime(date: Date): Buffer {
  const pad = (n: number) => String(n).padStart(2, "0");
  const yy = pad(date.getUTCFullYear() % 100);
  const mm = pad(date.getUTCMonth() + 1);
  const dd = pad(date.getUTCDate());
  const hh = pad(date.getUTCHours());
  const mi = pad(date.getUTCMinutes());
  const ss = pad(date.getUTCSeconds());
  return derTag(0x17, Buffer.from(`${yy}${mm}${dd}${hh}${mi}${ss}Z`, "ascii"));
}

function toPem(label: string, der: Buffer): string {
  const b64 = der.toString("base64");
  const lines = b64.match(/.{1,64}/g) ?? [];
  return `-----BEGIN ${label}-----\n${lines.join("\n")}\n-----END ${label}-----\n`;
}

/** Compute base64url-encoded SHA-256 fingerprint of a PEM or DER X.509 certificate. */
export function computeCertFingerprint(certPemOrDer: string | Buffer): string {
  const x509 = new X509Certificate(certPemOrDer);
  return createHash("sha256").update(x509.raw).digest("base64url");
}

/** Generate a self-signed ECDSA P-256 X.509v3 certificate valid for 365 days using only `node:crypto`. */
export function generateSelfSignedCert(commonName = "botdepot"): GeneratedCertificate {
  const { publicKey, privateKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
  const spkiDer = publicKey.export({ type: "spki", format: "der" }) as Buffer;
  const keyPem = privateKey.export({ type: "pkcs8", format: "pem" }).toString();

  const serial = randomBytes(16);
  serial[0] &= 0x7f;
  if (serial[0] === 0) serial[0] = 1;

  // ecdsa-with-SHA256 (1.2.840.10045.4.3.2)
  const sigAlg = derSequence([derOid("1.2.840.10045.4.3.2")]);

  // CN=<commonName>
  const name = derSequence([derSet([derSequence([derOid("2.5.4.3"), derUtf8String(commonName)])])]);

  const now = Date.now();
  const notBefore = new Date(now - 5 * 60 * 1000);
  const notAfter = new Date(now + CERT_VALIDITY_DAYS * 24 * 60 * 60 * 1000);
  const validity = derSequence([derUtcTime(notBefore), derUtcTime(notAfter)]);

  // X.509v3 extensions: BasicConstraints(CA:FALSE), KeyUsage(digitalSignature), ExtKeyUsage(serverAuth)
  const basicConstraints = derSequence([
    derOid("2.5.29.19"),
    derTag(0x01, Buffer.from([0xff])), // critical: TRUE
    derOctetString(derSequence([])),
  ]);
  const keyUsage = derSequence([
    derOid("2.5.29.15"),
    derTag(0x01, Buffer.from([0xff])), // critical: TRUE
    derOctetString(derTag(0x03, Buffer.from([0x07, 0x80]))), // digitalSignature (bit 0)
  ]);
  const extKeyUsage = derSequence([
    derOid("2.5.29.37"),
    derOctetString(derSequence([derOid("1.3.6.1.5.5.7.3.1")])), // id-kp-serverAuth
  ]);
  const extensions = derTag(0xa3, derSequence([basicConstraints, keyUsage, extKeyUsage]));

  const tbs = derSequence([
    derTag(0xa0, derInteger(Buffer.from([0x02]))), // version v3 (2)
    derInteger(serial),
    sigAlg,
    name,
    validity,
    name,
    spkiDer,
    extensions,
  ]);

  const signature = sign("sha256", tbs, privateKey);
  const certDer = derSequence([tbs, sigAlg, derBitString(signature)]);
  const certPem = toPem("CERTIFICATE", certDer);
  const fingerprint = computeCertFingerprint(certPem);

  return { certPem, keyPem, fingerprint };
}

function isCertStillValid(certPem: string): boolean {
  try {
    const x509 = new X509Certificate(certPem);
    const expiresAt = Date.parse(x509.validTo);
    return Number.isFinite(expiresAt) && expiresAt - Date.now() > RENEW_WINDOW_MS;
  } catch {
    return false;
  }
}

/**
 * Load or generate TLS cert/key and persisted bearer token.
 * Uses user-provisioned `listen.tls.{cert,key}` paths and `auth.token` when configured;
 * otherwise auto-generates and persists an ECDSA P-256 cert under `<configDir>/tls/{cert,key}.pem`
 * (`0600`) and token under `<configDir>/auth.json` (`0600`).
 * Pass `rotate: true` to regenerate auto-generated credentials (never edits `config.yaml`).
 */
export function loadOrCreateServerCredentials(opts?: {
  configDir?: string;
  tls?: CustomTlsPaths;
  token?: string;
  rotate?: boolean;
}): ServerCredentials {
  const baseDir = configDir(opts?.configDir);
  const tlsDir = path.join(baseDir, "tls");
  const certPath = path.join(tlsDir, "cert.pem");
  const keyPath = path.join(tlsDir, "key.pem");

  let certPem: string | undefined;
  let keyPem: string | undefined;
  let fingerprint: string | undefined;

  if (opts?.tls?.cert && opts?.tls?.key) {
    certPem = readFileSync(opts.tls.cert, "utf8");
    keyPem = readFileSync(opts.tls.key, "utf8");
    fingerprint = computeCertFingerprint(certPem);
  } else if (!opts?.rotate && existsSync(certPath) && existsSync(keyPath)) {
    try {
      const existingCert = readFileSync(certPath, "utf8");
      const existingKey = readFileSync(keyPath, "utf8");
      if (isCertStillValid(existingCert) && existingKey.includes("PRIVATE KEY")) {
        certPem = existingCert;
        keyPem = existingKey;
        fingerprint = computeCertFingerprint(existingCert);
      }
    } catch {
      // Regenerate below.
    }
  }

  if (!certPem || !keyPem || !fingerprint) {
    const generated = generateSelfSignedCert();
    certPem = generated.certPem;
    keyPem = generated.keyPem;
    fingerprint = generated.fingerprint;
    mkdirSync(tlsDir, { recursive: true, mode: 0o700 });
    writeFileSync(certPath, certPem, { mode: 0o600 });
    writeFileSync(keyPath, keyPem, { mode: 0o600 });
  }

  const token = loadOrCreateAuthToken(opts);
  return { certPem, keyPem, fingerprint, token };
}

/**
 * The bearer token remote agents use: `auth.token` when configured, else the one persisted in
 * `<configDir>/auth.json` (`0600`), generated on first use. `rotate: true` generates a new one.
 */
export function loadOrCreateAuthToken(opts?: {
  configDir?: string;
  token?: string;
  rotate?: boolean;
}): string {
  if (opts?.token) return opts.token;
  const baseDir = configDir(opts?.configDir);
  const authPath = path.join(baseDir, "auth.json");
  if (!opts?.rotate && existsSync(authPath)) {
    try {
      const parsed = JSON.parse(readFileSync(authPath, "utf8")) as { token?: unknown };
      // A token of another form (an earlier base64url one) is replaced.
      if (typeof parsed.token === "string" && TOKEN_RE.test(parsed.token)) {
        return parsed.token;
      }
    } catch {
      // Regenerate below.
    }
  }
  const token = generateToken();
  mkdirSync(baseDir, { recursive: true, mode: 0o700 });
  writeFileSync(authPath, `${JSON.stringify({ token }, null, 2)}\n`, { mode: 0o600 });
  return token;
}

/** Return concrete connectable host addresses for a bound remote listen host. */
export function detectConnectHosts(boundHost: string): string[] {
  const clean = stripHostBrackets(boundHost);
  if (!isWildcardHost(clean)) return [clean];

  const ipv4: string[] = [];
  const ipv6: string[] = [];
  const ifaces = os.networkInterfaces();
  for (const entries of Object.values(ifaces)) {
    if (!entries) continue;
    for (const entry of entries) {
      if (entry.internal) continue;
      if (entry.family === "IPv4") {
        if (!ipv4.includes(entry.address)) ipv4.push(entry.address);
      } else if (entry.family === "IPv6" && !entry.address.startsWith("fe80:")) {
        if (!ipv6.includes(entry.address)) ipv6.push(entry.address);
      }
    }
  }

  if (clean === "0.0.0.0") {
    return ipv4.length > 0 ? ipv4 : ["127.0.0.1"];
  }
  const combined = [...ipv4, ...ipv6];
  return combined.length > 0 ? combined : ["::1"];
}

const TOKEN_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789";
/** 43 letters and digits carry 256 bits, as many as the 32 random bytes they are drawn from. */
const TOKEN_LENGTH = 43;

/** A random bearer token of letters and digits, drawn without modulo bias. */
export function generateToken(): string {
  let token = "";
  while (token.length < TOKEN_LENGTH) {
    for (const byte of randomBytes(64)) {
      // 248 = 4 * 62: bytes at or above it would favor the first characters.
      if (byte < 248 && token.length < TOKEN_LENGTH) token += TOKEN_ALPHABET[byte % 62];
    }
  }
  return token;
}
