/** Unit tests for file artifacts: submitting by path, replacing, failures, storage, and served headers. */
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import type { ServerResponse } from "node:http";
import os from "node:os";
import path from "node:path";
import { after, before, describe, it } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";
import type { ArtifactEntry } from "../../../../src/protocol/ws-ui.ts";
import { LocalFileProvider } from "../../../../src/server/base/local-file-provider.ts";
import {
  loadSessionArtifacts,
  readArtifactData,
} from "../../../../src/server/base/session-files.ts";
import { artifactReference } from "../../../../src/server/documents/artifacts.ts";
import { picturePaintsOnce } from "../../../../src/server/documents/diagram-picture.ts";
import {
  artifactDataHeaders,
  rawFileHeaders,
  sendFile,
} from "../../../../src/server/http/responses.ts";
import { Session } from "../../../../src/server/sessions/session.ts";

const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]);
const DRAW = '```json\n{"nodes": {"a": "A"}}\n```';

describe("file artifacts", () => {
  let prevStateDir: string | undefined;
  let stateDir = "";
  let workspace = "";

  before(() => {
    prevStateDir = process.env.BOTDEPOT_STATE_DIR;
    stateDir = mkdtempSync(path.join(os.tmpdir(), "botdepot-artifact-state-"));
    workspace = mkdtempSync(path.join(os.tmpdir(), "botdepot-artifact-ws-"));
    process.env.BOTDEPOT_STATE_DIR = stateDir;
    writeFileSync(path.join(workspace, "shot.png"), PNG);
    writeFileSync(path.join(workspace, "page.html"), "<!doctype html><script>alert(1)</script>");
    writeFileSync(path.join(workspace, "empty.png"), "");
  });

  after(() => {
    if (prevStateDir === undefined) delete process.env.BOTDEPOT_STATE_DIR;
    else process.env.BOTDEPOT_STATE_DIR = prevStateDir;
    rmSync(stateDir, { recursive: true, force: true });
    rmSync(workspace, { recursive: true, force: true });
  });

  /** A session that reads files from `workspace`, as a launched agent's session does. */
  function makeSession(id: string, upserts: ArtifactEntry[] = []): Session {
    const session = new Session({
      id,
      cwd: workspace,
      command: "agent",
      args: [],
      emit: (msg) => {
        if (msg.type === "artifact.upsert") upserts.push(msg.artifact);
      },
    });
    // `launch()` sets this provider; tests read the workspace without starting an agent.
    (session as unknown as { localFiles: LocalFileProvider }).localFiles = new LocalFileProvider(
      workspace,
    );
    return session;
  }

  it("stores a copy of a submitted file with its detected kind and returns a Markdown image", async () => {
    const upserts: ArtifactEntry[] = [];
    const session = makeSession("files-1", upserts);
    const result = await session.artifacts.submitFile("shot", "shot.png");
    assert.deepEqual(result, {
      ok: true,
      kind: "image",
      rev: 1,
      diagnostics: [],
      reference: "![](artifact:shot)",
    });
    assert.deepEqual(upserts[0]?.file, {
      name: "shot.png",
      path: path.join(workspace, "shot.png"),
      mimeType: "image/png",
      size: PNG.length,
    });
    assert.deepEqual(readArtifactData("files-1", "shot"), PNG);
    assert.equal(loadSessionArtifacts("files-1")[0]?.kind, "image");
  });

  it("keeps an id a file or a diagram, so a chart never replaces its data", async () => {
    const session = makeSession("files-2");
    await session.artifacts.submitFile("thing", "shot.png");
    const asDiagram = await session.artifacts.submitDiagram("thing", DRAW);
    assert.equal(asDiagram.ok, false);
    assert.match(asDiagram.diagnostics[0]?.message ?? "", /"thing" is a file artifact/);
    assert.ok(readArtifactData("files-2", "thing"));
    const asFile = await session.artifacts.submitFile("thing", "page.html");
    assert.equal(asFile.kind, "html");
    await session.artifacts.submitDiagram("drawn", DRAW);
    const overDiagram = await session.artifacts.submitFile("drawn", "shot.png");
    assert.equal(overDiagram.ok, false);
    assert.equal(session.artifacts.get("drawn")?.kind, "diagram");
  });

  it("keeps the last good revision when a file cannot be read", async () => {
    const session = makeSession("files-3");
    await session.artifacts.submitFile("shot", "shot.png");
    const missing = await session.artifacts.submitFile("shot", "missing.png");
    assert.equal(missing.ok, false);
    assert.equal(missing.rev, 2);
    assert.equal(missing.diagnostics[0]?.code, "FILE_UNREADABLE");
    const empty = await session.artifacts.submitFile("shot", "empty.png");
    assert.equal(empty.diagnostics[0]?.code, "FILE_EMPTY");
    const entry = session.artifacts.get("shot");
    assert.equal(entry?.rev, 1);
    assert.equal(entry?.file?.name, "shot.png");
    assert.equal(entry?.error?.rev, 3);
  });

  it("rejects ids that are not short names", async () => {
    const session = makeSession("files-4");
    for (const id of ["../x", "a/b", "", "-x"]) {
      const result = await session.artifacts.submitFile(id, "shot.png");
      assert.equal(result.diagnostics[0]?.code, "INVALID_ID", id);
    }
  });

  it("references each kind with the Markdown a reply uses", () => {
    const file = { name: "r.pdf", mimeType: "application/pdf", size: 1 };
    assert.equal(artifactReference({ kind: "diagram", id: "flow" }), '<Diagram id="flow" />');
    assert.equal(artifactReference({ kind: "video", id: "demo" }), "![](artifact:demo)");
    assert.equal(artifactReference({ kind: "pdf", id: "r", file }), "[r.pdf](artifact:r)");
  });

  it("serves media inline and other files as downloads, always sandboxed", () => {
    const png = artifactDataHeaders("image", { name: "a.png", mimeType: "image/png", size: 1 });
    assert.match(png["content-disposition"] ?? "", /^inline;/);
    const html = artifactDataHeaders("file", {
      name: 'x".html',
      mimeType: "application/octet-stream",
      size: 1,
    });
    assert.equal(html["content-disposition"], 'attachment; filename="x_.html"');
    assert.equal(html["content-type"], "application/octet-stream");
    assert.match(html["content-security-policy"] ?? "", /sandbox/);
    assert.equal(html["x-content-type-options"], "nosniff");
  });

  it("lets the browser's own player page load audio and video, but nothing else", () => {
    const mp3 = artifactDataHeaders("audio", { name: "a.mp3", mimeType: "audio/mpeg", size: 1 });
    const csp = mp3["content-security-policy"] ?? "";
    assert.match(csp, /default-src 'none'; media-src 'self'/);
    assert.doesNotMatch(csp, /sandbox|script-src/);
    assert.equal(mp3["x-content-type-options"], "nosniff");
  });

  it("sends the part of a file a Range asks for, so players can seek", () => {
    const send = (headers: Record<string, string>) => {
      const sent = { status: 0, headers: {} as Record<string, string>, body: "" };
      const res = {
        set statusCode(code: number) {
          sent.status = code;
        },
        setHeader: (name: string, value: string) => (sent.headers[name] = value),
        end: (data?: Buffer) => (sent.body = data?.toString() ?? ""),
      };
      sendFile({ headers }, res as unknown as ServerResponse, {}, Buffer.from("0123456789"));
      return [sent.status, sent.headers["content-range"], sent.body];
    };
    const all = [200, undefined, "0123456789"];
    assert.deepEqual(send({}), all);
    assert.deepEqual(send({ range: "bytes=0-" }), [206, "bytes 0-9/10", "0123456789"]);
    assert.deepEqual(send({ range: "bytes=2-4" }), [206, "bytes 2-4/10", "234"]);
    assert.deepEqual(send({ range: "bytes=7-99" }), [206, "bytes 7-9/10", "789"]);
    assert.deepEqual(send({ range: "bytes=-3" }), [206, "bytes 7-9/10", "789"]);
    assert.deepEqual(send({ range: "bytes=10-" }), [416, "bytes */10", ""]);
    assert.deepEqual(send({ range: "bytes=4-2" }), all);
    assert.deepEqual(send({ range: "bytes=0-1,3-4" }), all);
    assert.deepEqual(send({ range: "bytes=0-1", "if-range": '"x"' }), all);
  });

  it("opens an HTML page sandboxed: scripts run, but never with BotDepot's origin", () => {
    const page = artifactDataHeaders("html", { name: "m.html", mimeType: "text/html", size: 1 });
    // The page kit in it changes with BotDepot, not with the page's revision.
    assert.equal(page["cache-control"], "no-store");
    const csp = page["content-security-policy"] ?? "";
    assert.match(page["content-disposition"] ?? "", /^inline;/);
    assert.match(csp, /sandbox allow-scripts/);
    assert.doesNotMatch(csp, /allow-same-origin/);
  });

  it("gives a submitted page the policy of a workspace HTML file", () => {
    const page = artifactDataHeaders("html", { name: "m.html", mimeType: "text/html", size: 1 });
    const file = rawFileHeaders({ mimeType: "text/html", inlineAllowed: true, fileName: "f" });
    for (const name of ["content-security-policy", "connection-allowlist"])
      assert.equal(page[name], file[name]);
  });

  it("runs scripts in a workspace HTML file only, without BotDepot's origin or open network access", () => {
    const cspOf = (mimeType: string) =>
      rawFileHeaders({ mimeType, inlineAllowed: true, fileName: "f" })["content-security-policy"] ??
      "";
    const html = cspOf("text/html");
    assert.match(html, /sandbox allow-scripts;/);
    assert.match(html, /default-src 'none'/);
    assert.match(html, /script-src 'unsafe-inline' https:\/\/cdn\.jsdelivr\.net /);
    assert.match(html, /img-src data: blob:;/);
    // Every source names a host: no wildcard, whole scheme, or BotDepot itself.
    assert.doesNotMatch(html, /allow-same-origin|connect-src|\*|https?:(?!\/\/)|'self'(?!$)/);
    // Without `webrtc=allow`, the header blocks WebRTC, which CSP leaves open.
    const page = rawFileHeaders({ mimeType: "text/html", inlineAllowed: true, fileName: "f" });
    assert.equal(
      page["connection-allowlist"],
      '("https://cdn.jsdelivr.net" "https://unpkg.com" "https://cdnjs.cloudflare.com");redirects=allow',
    );
    for (const mimeType of ["image/svg+xml", "application/pdf", "application/octet-stream"]) {
      assert.match(cspOf(mimeType), /sandbox/);
      assert.doesNotMatch(cspOf(mimeType), /allow-scripts/);
    }
  });

  it("stores an animation's script beside its diagram, which gives its picture", async () => {
    const session = makeSession("files-animation");
    const js = '```js\nstep("Go", () => pulse("a"));\n```';
    const result = await session.artifacts.submitDiagram("move", `${DRAW}\n\n${js}`);
    assert.equal(result.reference, '<Diagram id="move" />');
    const [stored] = loadSessionArtifacts("files-animation");
    assert.match(stored?.animation?.script ?? "", /^step/);
    assert.equal(stored?.source, '{"nodes": {"a": "A"}}');
    assert.equal((await session.artifacts.exportDiagram("move", "move.svg", "light")).ok, true);

    await session.artifacts.submitDiagram("move", js.replace('pulse("a")', 'box("A")'));
    const bare = await session.artifacts.exportDiagram("move", "move.svg", "light");
    assert.match(bare.text, /has no diagram to save/);

    await session.artifacts.submitDiagram("move", DRAW);
    assert.equal(session.artifacts.get("move")?.animation, undefined);
  });

  it("records an animation again when its stored recording cannot be played", async () => {
    const session = makeSession("files-old-animation");
    const js = '```js\nstep("Go", () => pulse("a"));\n```';
    await session.artifacts.submitDiagram("move", `${DRAW}\n\n${js}`);
    const [stored] = loadSessionArtifacts("files-old-animation");
    assert.ok(stored?.animation?.playable);
    const { script } = stored.animation;
    const { recording } = stored.animation.playable as { recording: object };
    const changed = { ...stored.animation.playable, recording: { ...recording, runs: [] } };
    session.artifacts.restore([
      { ...stored, id: "good" },
      { ...stored, id: "older", animation: { script } },
      { ...stored, id: "changed", animation: { script, playable: changed } },
      { ...stored, id: "broken", animation: { script: "gsap.to('a', {})" } },
    ]);
    // The browser must never get a recording that is not valid.
    assert.equal(session.artifacts.get("changed")?.animation?.playable, undefined);
    const playable = (id: string) => session.artifacts.get(id)?.animation?.playable;
    for (let i = 0; i < 100 && !playable("changed"); i += 1) await sleep(50);
    for (const id of ["good", "older", "changed"])
      assert.deepEqual(playable(id), stored.animation.playable, id);
    assert.equal(playable("broken"), undefined);
    const saved = loadSessionArtifacts("files-old-animation").find(({ id }) => id === "changed");
    assert.deepEqual(saved?.animation?.playable, stored.animation.playable);
  });

  it("saves a diagram as an SVG or PNG picture and refuses what has no picture", async () => {
    const session = makeSession("files-pictures");
    await session.artifacts.submitDiagram("flow", DRAW);
    await session.artifacts.submitFile("shot", "shot.png");

    const svg = await session.artifacts.exportDiagram("flow", "docs/flow-dark.svg", "dark");
    assert.equal(svg.ok, true, svg.text);
    assert.match(svg.text, /^Saved .*flow-dark\.svg: dark SVG, \d+ × \d+ px, [\d.]+ KB\.$/);
    const written = readFileSync(path.join(workspace, "docs", "flow-dark.svg"), "utf8");
    const { dark } = await picturePaintsOnce();
    assert.ok(written.includes(`fill:${dark.colors.surface}`));

    const png = await session.artifacts.exportDiagram("flow", "flow.PNG", "light", 300);
    assert.match(png.text, /light PNG, 300 × \d+ px/);
    assert.equal(readFileSync(path.join(workspace, "flow.PNG")).subarray(1, 4).toString(), "PNG");

    await session.artifacts.submitDiagram("flow", "```json\n{ not json\n```");
    const stale = await session.artifacts.exportDiagram("flow", "flow.svg", "light");
    assert.match(stale.text, /This is revision 1; revision 2 failed to compile\./);

    assert.match(
      (await session.artifacts.exportDiagram("shot", "a.svg", "light")).text,
      /already a file/,
    );
    assert.match(
      (await session.artifacts.exportDiagram("missing", "a.svg", "light")).text,
      /Diagrams in this session: flow/,
    );
    assert.match(
      (await session.artifacts.exportDiagram("flow", "a.jpg", "light")).text,
      /\.svg or \.png/,
    );
  });
});
