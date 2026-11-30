/** Unit tests for CLI attach argument parsing, HTTPS connect/auth parsing, OS detection, and host UUID parsing. */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  detectClientOs,
  parseAttachArgs,
  parseMacOsPlatformUuid,
  resolveAttachTarget,
} from "../../../src/cli/attach.ts";
import { formatAuth, parseAuth, parseConnection } from "../../../src/protocol/connect.ts";

const SAMPLE_TOKEN = "a".repeat(43);
const SAMPLE_FP = "b".repeat(43);
const SAMPLE_AUTH = formatAuth(SAMPLE_TOKEN, SAMPLE_FP);
const SAMPLE_URL = "https://192.168.1.10:5173";

describe("detectClientOs", () => {
  it("maps darwin to macos and linux to linux", () => {
    assert.equal(detectClientOs("darwin"), "macos");
    assert.equal(detectClientOs("linux"), "linux");
  });

  it("rejects unsupported platforms", () => {
    assert.throws(() => detectClientOs("win32"), /Unsupported OS/);
  });
});

describe("parseMacOsPlatformUuid", () => {
  it("extracts IOPlatformUUID from ioreg output", () => {
    const sample = `
+-o J414sAP  <class IOPlatformExpertDevice, id 0x100000111>
    {
      "IOPlatformSerialNumber" = "C02XXXXXX"
      "IOPlatformUUID" = "12345678-90AB-CDEF-1234-567890ABCDEF"
    }
`;
    assert.equal(parseMacOsPlatformUuid(sample), "12345678-90AB-CDEF-1234-567890ABCDEF");
    assert.equal(parseMacOsPlatformUuid("no uuid here"), null);
  });
});

describe("HTTPS connection & auth codec", () => {
  it("parses https:// URLs and <token>.<fp> auth values", () => {
    assert.deepEqual(parseAuth(SAMPLE_AUTH), { token: SAMPLE_TOKEN, fingerprint: SAMPLE_FP });

    const ipv4 = parseConnection(SAMPLE_URL, SAMPLE_AUTH);
    assert.equal(ipv4.host, "192.168.1.10");
    assert.equal(ipv4.port, 5173);
    assert.equal(ipv4.url, "https://192.168.1.10:5173");
    assert.equal(ipv4.token, SAMPLE_TOKEN);
    assert.equal(ipv4.fingerprint, SAMPLE_FP);
    assert.equal(ipv4.auth, SAMPLE_AUTH);

    const ipv6 = parseConnection("https://[::1]:6443/", SAMPLE_AUTH);
    assert.equal(ipv6.host, "::1");
    assert.equal(ipv6.port, 6443);
    assert.equal(ipv6.url, "https://[::1]:6443");
  });

  it("parses http:// URLs with a bare token for insecure servers", () => {
    const plain = parseConnection("http://192.168.1.10:5174", SAMPLE_TOKEN);
    assert.equal(plain.secure, false);
    assert.equal(plain.url, "http://192.168.1.10:5174");
    assert.equal(plain.token, SAMPLE_TOKEN);
    assert.equal(plain.fingerprint, undefined);
    assert.equal(plain.auth, SAMPLE_TOKEN);
    assert.equal(parseConnection(SAMPLE_URL, SAMPLE_AUTH).secure, true);
  });

  it("rejects other schemes, mismatched --auth forms, and malformed --auth values", () => {
    assert.throws(
      () => parseConnection("http://192.168.1.10:5173", SAMPLE_AUTH),
      /without a fingerprint/,
    );
    assert.throws(() => parseConnection(SAMPLE_URL, SAMPLE_TOKEN), /<token>\.<fingerprint>/);
    assert.throws(() => parseConnection("ws://192.168.1.10:5173", SAMPLE_AUTH), /https:\/\//);
    assert.throws(() => parseAuth("nodot"), /expected <token>\.<fingerprint>/);
    assert.throws(() => parseAuth("short.fp"), /letters and digits/);
    assert.throws(() => parseAuth(`${"a".repeat(20)}_x.${"b".repeat(43)}`), /letters and digits/);
    assert.throws(
      () => parseConnection("http://192.168.1.10:5173", `${"a".repeat(20)}-x`),
      /<token>/,
    );
  });
});

describe("parseAttachArgs", () => {
  it("parses optional --config-dir and agent command + args", () => {
    assert.deepEqual(parseAttachArgs(["--config-dir", "/tmp/cfg", "--", "agy", "acp"]), {
      configDir: "/tmp/cfg",
      connect: undefined,
      auth: undefined,
      title: undefined,
      command: "agy",
      args: ["acp"],
    });
  });

  it("parses --connect, --auth, and --title in both space and equals forms", () => {
    assert.deepEqual(
      parseAttachArgs([
        "--title",
        "Prod debug",
        "--connect",
        SAMPLE_URL,
        "--auth",
        SAMPLE_AUTH,
        "--",
        "agy",
        "acp",
      ]),
      {
        configDir: undefined,
        connect: SAMPLE_URL,
        auth: SAMPLE_AUTH,
        title: "Prod debug",
        command: "agy",
        args: ["acp"],
      },
    );

    assert.deepEqual(
      parseAttachArgs([
        "--title=API refactor",
        `--connect=${SAMPLE_URL}`,
        `--auth=${SAMPLE_AUTH}`,
        "--",
        "kiro-cli",
        "acp",
      ]),
      {
        configDir: undefined,
        connect: SAMPLE_URL,
        auth: SAMPLE_AUTH,
        title: "API refactor",
        command: "kiro-cli",
        args: ["acp"],
      },
    );
  });

  it("rejects missing values and unknown flags", () => {
    assert.throws(() => parseAttachArgs(["--connect"]), /Missing value for --connect/);
    assert.throws(() => parseAttachArgs(["--auth"]), /Missing value for --auth/);
    assert.throws(() => parseAttachArgs(["--title"]), /Missing value for --title/);
    assert.throws(() => parseAttachArgs(["--title=   "]), /Missing value for --title/);
    assert.throws(() => parseAttachArgs(["--unknown", "--", "agy"]), /Unknown option/);
  });
});

describe("resolveAttachTarget", () => {
  it("resolves explicit --connect + --auth and BOTDEPOT_CONNECT + BOTDEPOT_AUTH without server.json", () => {
    const fromFlag = resolveAttachTarget({
      cwd: "/nonexistent-dir",
      connect: SAMPLE_URL,
      auth: SAMPLE_AUTH,
      env: {},
    });
    assert.equal(fromFlag.kind, "remote");
    assert.equal(fromFlag.target.url, SAMPLE_URL);
    assert.equal(fromFlag.target.token, SAMPLE_TOKEN);
    assert.equal(fromFlag.target.fingerprint, SAMPLE_FP);

    const fromEnv = resolveAttachTarget({
      cwd: "/nonexistent-dir",
      env: { BOTDEPOT_CONNECT: SAMPLE_URL, BOTDEPOT_AUTH: SAMPLE_AUTH },
    });
    assert.equal(fromEnv.kind, "remote");
    assert.equal(fromEnv.target.auth, SAMPLE_AUTH);

    assert.throws(
      () => resolveAttachTarget({ cwd: "/nonexistent-dir", connect: SAMPLE_URL, env: {} }),
      /Missing --auth/,
    );
    assert.throws(
      () => resolveAttachTarget({ cwd: "/nonexistent-dir", auth: SAMPLE_AUTH, env: {} }),
      /Missing --connect/,
    );
  });
});

describe("parseAttachArgs --continue", () => {
  it("continues by id, or the newest ended session when no id is given", () => {
    assert.deepEqual(parseAttachArgs(["--continue", "ab12", "--", "agy", "acp"]).continue, {
      sessionId: "ab12",
    });
    assert.deepEqual(parseAttachArgs(["--continue=ab12", "--", "agy"]).continue, {
      sessionId: "ab12",
    });
    assert.deepEqual(parseAttachArgs(["--continue", "--", "agy", "acp"]).continue, {});
    assert.equal(parseAttachArgs(["--", "agy"]).continue, undefined);
  });
});
