/** Zero-dependency fingerprint-pinned HTTPS + RFC 6455 WSS client for `src/cli/`. */
import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { EventEmitter } from "node:events";
import https from "node:https";
import tls from "node:tls";
import type { ConnectionTarget } from "../protocol/connect.ts";

const WS_GUID = "258EAFA5-E914-47DA-95CA-C5AB0DC85B11";

/** Return an Error if the peer certificate DER does not match the expected base64url SHA-256 fingerprint. */
export function verifyCertFingerprint(
  rawCert: Buffer | undefined,
  expectedFingerprint: string | undefined,
): Error | undefined {
  if (!expectedFingerprint) return new Error("No certificate fingerprint to pin");
  if (!rawCert || rawCert.length === 0) {
    return new Error("TLS peer did not present a certificate");
  }
  const actual = createHash("sha256").update(rawCert).digest();
  const expected = Buffer.from(expectedFingerprint, "base64url");
  if (actual.length !== expected.length || !timingSafeEqual(actual, expected)) {
    return new Error(
      `TLS certificate fingerprint mismatch (expected ${expectedFingerprint}, got ${actual.toString("base64url")})`,
    );
  }
  return undefined;
}

export interface PinnedHttpResponse {
  status: number;
  statusText: string;
  text: string;
}

/** Issue one HTTP request over TLS with peer certificate SHA-256 fingerprint pinning. */
export function pinnedHttpsRequest(
  target: ConnectionTarget,
  opts: {
    method: string;
    pathname: string;
    headers?: Record<string, string>;
    body?: string;
  },
): Promise<PinnedHttpResponse> {
  return new Promise((resolve, reject) => {
    const req = https.request(
      {
        host: target.host,
        port: target.port,
        path: opts.pathname,
        method: opts.method,
        headers: opts.headers,
        rejectUnauthorized: false,
        checkServerIdentity: (_hostname, cert) =>
          verifyCertFingerprint(cert.raw, target.fingerprint),
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on("data", (chunk: Buffer) => chunks.push(chunk));
        res.on("end", () => {
          resolve({
            status: res.statusCode ?? 0,
            statusText: res.statusMessage ?? "",
            text: Buffer.concat(chunks).toString("utf8"),
          });
        });
        res.on("error", reject);
      },
    );
    req.on("error", reject);
    if (opts.body !== undefined) {
      req.write(opts.body);
    }
    req.end();
  });
}

export interface CliSocket {
  readonly isOpen: boolean;
  send(data: string | Uint8Array): void;
  ping?(): void;
  close(code?: number, reason?: string): void;
  onOpen(fn: () => void): void;
  onMessage(fn: (data: string | Buffer) => void): void;
  onPong(fn: () => void): void;
  onClose(fn: (code: number, reason: string) => void): void;
  onError(fn: (err: Error) => void): void;
}

/** Wrap Node 22+'s built-in `WebSocket` (for local `127.0.0.1` loopback discovery) in `CliSocket`. */
export function openPlainWebSocket(url: string, headers: Record<string, string>): CliSocket {
  type NodeWsCtor = new (u: string, init: { headers?: Record<string, string> }) => WebSocket;
  const ws = new (WebSocket as unknown as NodeWsCtor)(url, { headers });
  return {
    get isOpen() {
      return ws.readyState === WebSocket.OPEN;
    },
    send(data) {
      ws.send(data);
    },
    close(code, reason) {
      if (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING) {
        ws.close(code, reason);
      }
    },
    onOpen(fn) {
      ws.addEventListener("open", () => fn());
    },
    onMessage(fn) {
      ws.addEventListener("message", (ev) => {
        if (typeof ev.data === "string") {
          fn(ev.data);
        } else if (ev.data instanceof ArrayBuffer) {
          fn(Buffer.from(ev.data));
        } else if (Buffer.isBuffer(ev.data)) {
          fn(ev.data);
        } else {
          fn(String(ev.data));
        }
      });
    },
    onPong(_fn) {},
    onClose(fn) {
      ws.addEventListener("close", (ev) => fn(ev.code, ev.reason));
    },
    onError(fn) {
      ws.addEventListener("error", () => fn(new Error("WebSocket connection error")));
    },
  };
}

/** Minimal zero-dependency RFC 6455 WebSocket client over fingerprint-pinned `node:tls`. */
export class PinnedWebSocket extends EventEmitter implements CliSocket {
  private socket: tls.TLSSocket;
  private upgraded = false;
  private closed = false;
  private buffer: Buffer = Buffer.alloc(0);
  private fragOpcode = 0;
  private fragChunks: Buffer[] = [];
  private readonly expectedAccept: string;

  constructor(target: ConnectionTarget, pathname: string, headers: Record<string, string>) {
    super();
    const wsKey = randomBytes(16).toString("base64");
    this.expectedAccept = createHash("sha1")
      .update(wsKey + WS_GUID)
      .digest("base64");

    const hostHeader = target.host.includes(":")
      ? `[${target.host}]:${target.port}`
      : `${target.host}:${target.port}`;

    this.socket = tls.connect({
      host: target.host,
      port: target.port,
      rejectUnauthorized: false,
      checkServerIdentity: (_hostname, cert) => verifyCertFingerprint(cert.raw, target.fingerprint),
    });

    this.socket.once("secureConnect", () => {
      const headerLines = [
        `GET ${pathname} HTTP/1.1`,
        `Host: ${hostHeader}`,
        "Upgrade: websocket",
        "Connection: Upgrade",
        `Sec-WebSocket-Key: ${wsKey}`,
        "Sec-WebSocket-Version: 13",
        ...Object.entries(headers).map(([k, v]) => `${k}: ${v}`),
        "",
        "",
      ];
      this.socket.write(headerLines.join("\r\n"));
    });

    this.socket.on("data", (chunk: Buffer) => this.onData(chunk));
    this.socket.on("error", (err: Error) => {
      this.emit("error", err);
    });
    this.socket.on("close", () => {
      if (!this.closed) {
        this.closed = true;
        this.emit("close", 1006, "");
      }
    });
  }

  get isOpen(): boolean {
    return this.upgraded && !this.closed && !this.socket.destroyed;
  }

  send(data: string | Uint8Array): void {
    if (!this.isOpen) return;
    if (typeof data === "string") {
      this.writeFrame(0x1, Buffer.from(data, "utf8"));
    } else {
      this.writeFrame(0x2, Buffer.from(data));
    }
  }

  ping(): void {
    if (!this.isOpen) return;
    this.writeFrame(0x9, Buffer.alloc(0));
  }

  close(code = 1000, reason = ""): void {
    if (this.closed) return;
    this.closed = true;
    if (this.upgraded && !this.socket.destroyed) {
      const reasonBuf = Buffer.from(reason, "utf8");
      const payload = Buffer.alloc(2 + reasonBuf.length);
      payload.writeUInt16BE(code, 0);
      reasonBuf.copy(payload, 2);
      this.writeFrame(0x8, payload);
    }
    this.socket.end();
    this.emit("close", code, reason);
  }

  onOpen(fn: () => void): void {
    this.on("open", fn);
  }

  onMessage(fn: (data: string | Buffer) => void): void {
    this.on("message", fn);
  }

  onPong(fn: () => void): void {
    this.on("pong", fn);
  }

  onClose(fn: (code: number, reason: string) => void): void {
    this.on("close", fn);
  }

  onError(fn: (err: Error) => void): void {
    this.on("error", fn);
  }

  private writeFrame(opcode: number, payload: Buffer): void {
    const mask = randomBytes(4);
    const len = payload.length;
    let header: Buffer;
    if (len < 126) {
      header = Buffer.alloc(6);
      header[0] = 0x80 | opcode;
      header[1] = 0x80 | len;
      mask.copy(header, 2);
    } else if (len < 65536) {
      header = Buffer.alloc(8);
      header[0] = 0x80 | opcode;
      header[1] = 0x80 | 126;
      header.writeUInt16BE(len, 2);
      mask.copy(header, 4);
    } else {
      header = Buffer.alloc(14);
      header[0] = 0x80 | opcode;
      header[1] = 0x80 | 127;
      header.writeBigUInt64BE(BigInt(len), 2);
      mask.copy(header, 10);
    }
    const masked = Buffer.allocUnsafe(len);
    for (let i = 0; i < len; i += 1) {
      masked[i] = payload[i] ^ mask[i & 3];
    }
    this.socket.write(Buffer.concat([header, masked]));
  }

  private onData(chunk: Buffer): void {
    this.buffer = this.buffer.length === 0 ? chunk : Buffer.concat([this.buffer, chunk]);

    if (!this.upgraded) {
      const sep = this.buffer.indexOf("\r\n\r\n");
      if (sep === -1) return;
      const head = this.buffer.subarray(0, sep).toString("utf8");
      this.buffer = this.buffer.subarray(sep + 4);

      const lines = head.split("\r\n");
      const statusLine = lines[0] ?? "";
      if (!statusLine.startsWith("HTTP/1.1 101")) {
        const err = new Error(`WebSocket upgrade rejected: ${statusLine}`);
        this.emit("error", err);
        this.socket.destroy();
        return;
      }
      const acceptLine = lines.find((l) => l.toLowerCase().startsWith("sec-websocket-accept:"));
      const acceptVal = acceptLine?.split(":").slice(1).join(":").trim();
      if (acceptVal !== this.expectedAccept) {
        const err = new Error("Invalid Sec-WebSocket-Accept header");
        this.emit("error", err);
        this.socket.destroy();
        return;
      }
      this.upgraded = true;
      this.emit("open");
    }

    this.drainFrames();
  }

  private drainFrames(): void {
    while (this.buffer.length >= 2) {
      const b0 = this.buffer[0];
      const b1 = this.buffer[1];
      const fin = (b0 & 0x80) !== 0;
      const opcode = b0 & 0x0f;
      const masked = (b1 & 0x80) !== 0;
      let payloadLen = b1 & 0x7f;
      let offset = 2;

      if (payloadLen === 126) {
        if (this.buffer.length < 4) return;
        payloadLen = this.buffer.readUInt16BE(2);
        offset = 4;
      } else if (payloadLen === 127) {
        if (this.buffer.length < 10) return;
        payloadLen = Number(this.buffer.readBigUInt64BE(2));
        offset = 10;
      }

      const maskLen = masked ? 4 : 0;
      if (this.buffer.length < offset + maskLen + payloadLen) return;

      let payload = this.buffer.subarray(offset + maskLen, offset + maskLen + payloadLen);
      if (masked) {
        const mask = this.buffer.subarray(offset, offset + 4);
        const unmasked = Buffer.allocUnsafe(payloadLen);
        for (let i = 0; i < payloadLen; i += 1) {
          unmasked[i] = payload[i] ^ mask[i & 3];
        }
        payload = unmasked;
      }
      this.buffer = this.buffer.subarray(offset + maskLen + payloadLen);

      if (opcode === 0x8) {
        const code = payload.length >= 2 ? payload.readUInt16BE(0) : 1005;
        const reason = payload.length > 2 ? payload.subarray(2).toString("utf8") : "";
        if (!this.closed) {
          this.closed = true;
          this.socket.end();
          this.emit("close", code, reason);
        }
        return;
      }
      if (opcode === 0x9) {
        if (this.isOpen) this.writeFrame(0xa, payload);
        continue;
      }
      if (opcode === 0xa) {
        this.emit("pong");
        continue;
      }

      if (opcode === 0x1 || opcode === 0x2) {
        if (fin) {
          this.emit("message", opcode === 0x1 ? payload.toString("utf8") : payload);
        } else {
          this.fragOpcode = opcode;
          this.fragChunks = [payload];
        }
      } else if (opcode === 0x0 && this.fragOpcode !== 0) {
        this.fragChunks.push(payload);
        if (fin) {
          const full = Buffer.concat(this.fragChunks);
          const op = this.fragOpcode;
          this.fragOpcode = 0;
          this.fragChunks = [];
          this.emit("message", op === 0x1 ? full.toString("utf8") : full);
        }
      }
    }
  }
}
