/**
 * Unit tests for the ACP adapter's extension seams, against an in-process agent that answers like
 * `kiro-cli acp` 3.7.1: opt-ins in `initialize`, rewind by message id, scoped permission answers,
 * auto-approved tool calls, and compaction.
 */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import * as acp from "@agentclientprotocol/sdk/unstable";
import {
  type AgentElicitationPrompt,
  type AgentEvent,
  type AgentPermissionPrompt,
  commandField,
  connectAcpAgent,
  isPromptEchoTitle,
  permissionTitle,
} from "../../../src/server/agent-adapter.ts";
import type {
  AgentTransport,
  AgentTransportCallbacks,
} from "../../../src/server/agent-transport.ts";

const encoder = new TextEncoder();
const decoder = new TextDecoder();

/** An `AgentTransport` wired to an in-process ACP agent built by `build`. */
function inProcessAgent(build: (app: ReturnType<typeof acp.agent>) => void): AgentTransport {
  let callbacks: AgentTransportCallbacks = {};
  let toAgent: ReadableStreamDefaultController<Uint8Array> | undefined;
  const agentInput = new ReadableStream<Uint8Array>({
    start(c) {
      toAgent = c;
    },
  });
  const agentOutput = new WritableStream<Uint8Array>({
    write(chunk) {
      callbacks.onData?.(decoder.decode(chunk));
    },
  });
  const app = acp.agent({ name: "fake-kiro" });
  build(app);
  app.connect(acp.ndJsonStream(agentOutput, agentInput));
  return {
    send: (text) => toAgent?.enqueue(encoder.encode(text)),
    close: () => {
      try {
        toAgent?.close();
      } catch {
        // Already closed.
      }
      callbacks.onClosed?.();
    },
    setCallbacks: (cb) => {
      callbacks = cb;
    },
  };
}

const kiroInit: acp.InitializeResponse = {
  protocolVersion: 1,
  agentCapabilities: {
    loadSession: true,
    sessionCapabilities: { close: {}, fork: { _meta: { kiro: { messageId: true } } } },
    _meta: { kiro: { extensionMethods: ["_kiro/session/compact"] } },
  },
};

function info(kiro: Record<string, unknown>): acp.SessionUpdate {
  return { sessionUpdate: "session_info_update", _meta: { kiro } } as acp.SessionUpdate;
}

describe("connectAcpAgent with Kiro", () => {
  it("opts in, steers in the instructions, rewinds by message id, scopes permission answers, and compacts", async () => {
    const seen: {
      clientMeta?: unknown;
      newMeta?: unknown;
      prompts: string[];
      forks: unknown[];
      loads: unknown[];
      permission?: unknown;
      compacted: string[];
    } = { prompts: [], forks: [], loads: [], compacted: [] };
    let turn = 0;
    const transport = inProcessAgent((app) => {
      app
        .onRequest(acp.methods.agent.initialize, ({ params }) => {
          seen.clientMeta = params.clientCapabilities?._meta;
          return kiroInit;
        })
        .onRequest(acp.methods.agent.session.new, ({ params }) => {
          seen.newMeta = params._meta;
          return { sessionId: "s1" };
        })
        .onRequest(acp.methods.agent.session.fork, ({ params }) => {
          seen.forks.push(params);
          return { sessionId: "s2" };
        })
        .onRequest(acp.methods.agent.session.load, ({ params }) => {
          seen.loads.push(params);
          return {};
        })
        .onRequest(acp.methods.agent.session.close, () => ({}))
        .onRequest(acp.methods.agent.session.prompt, async ({ params, client }) => {
          turn++;
          seen.prompts.push(params.prompt.map((b) => (b.type === "text" ? b.text : "")).join(""));
          const update = (u: acp.SessionUpdate) =>
            client.notify(acp.methods.client.session.update, {
              sessionId: params.sessionId,
              update: u,
            });
          await update(info({ kind: "user_message_id_assigned", userMessageId: `u${turn}` }));
          await update({
            sessionUpdate: "tool_call",
            toolCallId: `c${turn}`,
            title: "touch a.txt",
            kind: "execute",
            status: "pending",
          });
          const res = await client.request(acp.methods.client.session.requestPermission, {
            sessionId: params.sessionId,
            toolCall: { toolCallId: `c${turn}`, title: "touch a.txt" },
            options: [
              { optionId: "accept", name: "Allow", kind: "allow_once" },
              { optionId: "always-accept", name: "Always allow", kind: "allow_always" },
            ],
            _meta: {
              kiro: {
                command: "touch a.txt",
                consent: { scopes: ["session", "workspace", "user"] },
              },
            },
          });
          seen.permission = res;
          await update({
            sessionUpdate: "tool_call_update",
            toolCallId: `c${turn}`,
            status: "completed",
            _meta: { kiro: { trustClassifierApproved: true } },
          });
          await update(info({ kind: "context_usage", usagePercentage: 50 }));
          await update(info({ kind: "turn_end", messageId: `t${turn}-turn-end` }));
          return { stopReason: "end_turn" };
        })
        .onRequest(
          "_kiro/session/compact",
          (params) => params as { sessionId: string },
          ({ params }) => {
            seen.compacted.push(params.sessionId);
            return { success: true };
          },
        );
    });

    const events: AgentEvent[] = [];
    const prompts: AgentPermissionPrompt[] = [];
    const adapter = await connectAcpAgent(
      transport,
      { cwd: "/tmp", command: "kiro-cli", instructions: "orient" },
      {
        onEvent: (e) => events.push(e),
        onTurnState: () => {},
        onPermissionRequest: async (req) => {
          prompts.push(req);
          return { outcome: "selected", optionId: "always-accept", scope: "workspace" };
        },
        onElicitationRequest: async () => ({ action: "cancel" }),
        onElicitationComplete: () => {},
        onError: (msg) => assert.fail(msg),
        onDisconnect: () => {},
      },
    );

    const steering = { steering: [{ name: "botdepot", inclusion: "always", content: "orient" }] };
    assert.deepEqual(seen.clientMeta, {
      "github.com/copilot": { interactive: true },
      kiro: { approveForMeOption: true, hooks: { enabled: true, v2: true } },
    });
    assert.deepEqual(seen.newMeta, { kiro: steering });
    assert.deepEqual(adapter.features, {
      canSteer: true,
      canRestore: true,
      canFork: true,
      canCompact: true,
      acceptedAttachmentTypes: [],
    });

    await adapter.sendPrompt("first");
    await adapter.sendPrompt("second");
    // The instructions reached Kiro as steering, so the prompts carry only the user's text.
    assert.deepEqual(seen.prompts, ["first", "second"]);

    assert.deepEqual(prompts[0].scopes, ["session", "workspace", "user"]);
    assert.equal(prompts[0].rawInput, undefined);
    assert.equal(prompts[0].command, "touch a.txt");
    assert.deepEqual(seen.permission, {
      outcome: { outcome: "selected", optionId: "always-accept" },
      _meta: { kiro: { consent: { scope: "workspace" } } },
    });

    const rewinds = events.filter((e) => e.type === "rewind_point");
    assert.deepEqual(rewinds, [
      { type: "rewind_point", point: { acpSessionId: "s1", cursorId: "t1-turn-end" } },
    ]);
    const approved = events.find(
      (e) => e.type === "tool_call_update" && e.update.autoApproved === true,
    );
    assert.ok(approved, "the auto-approved tool call update is marked");
    assert.ok(
      events.some((e) => e.type === "usage" && e.usage.context?.share === 0.5),
      "context usage arrives as a share",
    );

    await adapter.forkAt({ acpSessionId: "s1", cursorId: "t1-turn-end" });
    assert.deepEqual(seen.forks, [
      {
        sessionId: "s1",
        _meta: { kiro: { messageId: "t1-turn-end" } },
        cwd: "/tmp",
        mcpServers: [],
      },
    ]);
    // Kiro's fork only stores the copy; loading it opens it, with the instructions again.
    assert.deepEqual(seen.loads, [
      {
        sessionId: "s2",
        cwd: "/tmp",
        mcpServers: [],
        _meta: { kiro: { noReplay: true, requireExisting: true, ...steering } },
      },
    ]);
    assert.equal(adapter.acpSessionId, "s2");

    await adapter.compact();
    assert.deepEqual(seen.compacted, ["s2"]);
    adapter.close();
  });

  it("keeps choice groups and applies the extension's config option fixes", async () => {
    const transport = inProcessAgent((app) => {
      app
        .onRequest(acp.methods.agent.initialize, () => kiroInit)
        .onRequest(
          acp.methods.agent.session.new,
          (): acp.NewSessionResponse => ({
            sessionId: "s1",
            configOptions: [
              {
                id: "model",
                name: "Model",
                category: "model",
                type: "select",
                currentValue: "a/x",
                options: [
                  { group: "a", name: "Provider A", options: [{ value: "a/x", name: "X" }] },
                  { group: "b", name: "Provider B", options: [{ value: "b/y", name: "Y" }] },
                ],
              },
              {
                id: "thinking",
                name: "Thinking",
                category: "thinking",
                type: "select",
                currentValue: "on",
                options: [{ value: "on", name: "On" }],
              },
            ],
          }),
        );
    });
    const adapter = await connectAcpAgent(
      transport,
      { cwd: "/tmp", command: "kiro-cli" },
      {
        onEvent: () => {},
        onTurnState: () => {},
        onPermissionRequest: async () => ({ outcome: "cancelled" }),
        onElicitationRequest: async () => ({ action: "cancel" }),
        onElicitationComplete: () => {},
        onError: (msg) => assert.fail(msg),
        onDisconnect: () => {},
      },
    );
    const [model, thinking] = adapter.initialConfigOptions;
    assert.deepEqual(
      model.options.map((c) => [c.value, c.group]),
      [
        ["a/x", "Provider A"],
        ["b/y", "Provider B"],
      ],
    );
    assert.equal(thinking.category, "model_config");
    adapter.close();
  });
});

const agyInit: acp.InitializeResponse = {
  protocolVersion: 1,
  agentCapabilities: {
    loadSession: true,
    _meta: { antigravity: { systemPrompt: { append: true } } },
  },
};

function deferred<T = void>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

describe("connectAcpAgent instructions", () => {
  const callbacks = {
    onEvent: () => {},
    onTurnState: () => {},
    onPermissionRequest: async () => ({ outcome: "cancelled" as const }),
    onElicitationRequest: async () => ({ action: "cancel" as const }),
    onElicitationComplete: () => {},
    onError: () => {},
    onDisconnect: () => {},
  };

  /** Starts, reconnects to, and forks one session; returns what each request carried. */
  async function lifecycle(sessionCapabilities: acp.SessionCapabilities) {
    const requests: Array<[string, unknown]> = [];
    const prompts: string[] = [];
    const agent = () =>
      inProcessAgent((app) => {
        app
          .onRequest(acp.methods.agent.initialize, () => ({
            protocolVersion: 1,
            agentCapabilities: {
              sessionCapabilities: { resume: {}, fork: {}, ...sessionCapabilities },
            },
          }))
          .onRequest(acp.methods.agent.session.new, ({ params }) => {
            requests.push(["new", params.systemPrompt]);
            return { sessionId: "s1" };
          })
          .onRequest(acp.methods.agent.session.resume, ({ params }) => {
            requests.push(["resume", params.systemPrompt]);
            return {};
          })
          .onRequest(acp.methods.agent.session.fork, ({ params }) => {
            requests.push(["fork", params.systemPrompt]);
            return { sessionId: "s2" };
          })
          .onRequest(acp.methods.agent.session.prompt, ({ params }) => {
            prompts.push(params.prompt.map((b) => (b.type === "text" ? b.text : "")).join(""));
            return { stopReason: "end_turn" };
          });
      });
    const opts = { cwd: "/tmp", command: "agent", instructions: "orient" };
    const fresh = await connectAcpAgent(agent(), opts, callbacks);
    await fresh.sendPrompt("hello");
    fresh.close();
    const reopened = await connectAcpAgent(agent(), { ...opts, restoreSessionId: "s1" }, callbacks);
    await reopened.sendPrompt("again");
    reopened.close();
    const copied = await connectAcpAgent(
      agent(),
      { ...opts, forkFrom: { acpSessionId: "s1" } },
      callbacks,
    );
    await copied.sendPrompt("copy");
    copied.close();
    return { requests, prompts };
  }

  it("sends the standard systemPrompt on every lifecycle request and keeps prompts clean", async () => {
    const systemPrompt = { mode: "append", content: [{ type: "text", text: "orient" }] };
    assert.deepEqual(await lifecycle({ systemPrompt: {} }), {
      requests: [
        ["new", systemPrompt],
        ["resume", systemPrompt],
        ["fork", systemPrompt],
      ],
      prompts: ["hello", "again", "copy"],
    });
  });

  it("puts the instructions before the first prompt only, not again after a reconnect or fork", async () => {
    const { requests, prompts } = await lifecycle({});
    assert.deepEqual(
      requests.map(([, systemPrompt]) => systemPrompt),
      [undefined, undefined, undefined],
    );
    assert.deepEqual(prompts, [
      "<botdepot-ui>\nAdded by the UI; follow silently for the whole session without mentioning it.\n\norient\n</botdepot-ui>\n\nhello",
      "again",
      "copy",
    ]);
  });
});

describe("connectAcpAgent with concurrent-prompt steering", () => {
  it("keeps the turn running when a steered prompt supersedes and resolves the first prompt early", async () => {
    const prompts: Array<{
      text: string;
      done: ReturnType<typeof deferred<acp.PromptResponse>>;
    }> = [];
    const seenPrompt = [deferred(), deferred(), deferred()];
    const transport = inProcessAgent((app) => {
      app
        .onRequest(acp.methods.agent.initialize, () => agyInit)
        .onRequest(acp.methods.agent.session.new, () => ({ sessionId: "s1" }))
        .onRequest(acp.methods.agent.session.prompt, ({ params }) => {
          const idx = prompts.length;
          const done = deferred<acp.PromptResponse>();
          prompts.push({
            text: params.prompt.map((b) => (b.type === "text" ? b.text : "")).join(""),
            done,
          });
          seenPrompt[idx]?.resolve();
          return done.promise;
        });
    });

    const states: Array<"running" | "idle"> = [];
    const errors: string[] = [];
    const adapter = await connectAcpAgent(
      transport,
      { cwd: "/tmp", command: "agy" },
      {
        onEvent: () => {},
        onTurnState: (s) => states.push(s),
        onPermissionRequest: async () => ({ outcome: "cancelled" }),
        onElicitationRequest: async () => ({ action: "cancel" }),
        onElicitationComplete: () => {},
        onError: (msg) => errors.push(msg),
        onDisconnect: () => {},
      },
    );
    assert.equal(adapter.features.canSteer, true);
    assert.equal(adapter.features.canFork, false);

    const first = adapter.sendPrompt("first");
    await seenPrompt[0].promise;
    assert.deepEqual(states, ["running"]);

    assert.equal(await adapter.steer("second"), "delivered");
    await seenPrompt[1].promise;

    // Prompt A is superseded and resolves early while Prompt B owns the rest of the turn.
    prompts[0].done.resolve({ stopReason: "end_turn" });
    await first;
    assert.deepEqual(states, ["running"]);

    // Chaining another steer keeps the turn running until the last prompt settles.
    assert.equal(await adapter.steer("third"), "delivered");
    await seenPrompt[2].promise;
    prompts[1].done.resolve({ stopReason: "end_turn" });
    await new Promise((r) => setTimeout(r, 20));
    assert.deepEqual(states, ["running"]);

    prompts[2].done.resolve({ stopReason: "end_turn" });
    await new Promise((r) => setTimeout(r, 20));
    assert.deepEqual(states, ["running", "idle"]);
    assert.deepEqual(errors, []);
    adapter.close();
  });

  it("suppresses cancel errors for every in-flight prompt and ends the turn once", async () => {
    const prompts: Array<ReturnType<typeof deferred<acp.PromptResponse>>> = [];
    const seenPrompt = [deferred(), deferred()];
    const transport = inProcessAgent((app) => {
      app
        .onRequest(acp.methods.agent.initialize, () => agyInit)
        .onRequest(acp.methods.agent.session.new, () => ({ sessionId: "s1" }))
        .onRequest(acp.methods.agent.session.prompt, () => {
          const idx = prompts.length;
          const done = deferred<acp.PromptResponse>();
          prompts.push(done);
          seenPrompt[idx]?.resolve();
          return done.promise;
        })
        .onNotification(acp.methods.agent.session.cancel, () => {});
    });

    const states: Array<"running" | "idle"> = [];
    const errors: string[] = [];
    const adapter = await connectAcpAgent(
      transport,
      { cwd: "/tmp", command: "agy" },
      {
        onEvent: () => {},
        onTurnState: (s) => states.push(s),
        onPermissionRequest: async () => ({ outcome: "cancelled" }),
        onElicitationRequest: async () => ({ action: "cancel" }),
        onElicitationComplete: () => {},
        onError: (msg) => errors.push(msg),
        onDisconnect: () => {},
      },
    );

    const first = adapter.sendPrompt("first");
    await seenPrompt[0].promise;
    await adapter.steer("second");
    await seenPrompt[1].promise;

    await adapter.cancel();
    prompts[0].reject(new Error("cancelled"));
    await first;
    assert.deepEqual(states, ["running"]);

    prompts[1].reject(new Error("cancelled"));
    await new Promise((r) => setTimeout(r, 20));
    assert.deepEqual(states, ["running", "idle"]);
    assert.deepEqual(errors, []);
    adapter.close();
  });
});

describe("connectAcpAgent elicitation", () => {
  it("advertises form and url capabilities and forwards create/complete", async () => {
    let clientElicitation: unknown;
    let formRes: acp.CreateElicitationResponse | undefined;
    let urlRes: acp.CreateElicitationResponse | undefined;

    const transport = inProcessAgent((app) => {
      app
        .onRequest(acp.methods.agent.initialize, ({ params }) => {
          clientElicitation = params.clientCapabilities?.elicitation;
          return { protocolVersion: 1 };
        })
        .onRequest(acp.methods.agent.session.new, () => ({ sessionId: "s1" }))
        .onRequest(acp.methods.agent.session.prompt, async ({ client }) => {
          formRes = await client.request(acp.methods.client.elicitation.create, {
            sessionId: "s1",
            mode: "form",
            message: "Pick a target",
            requestedSchema: {
              type: "object",
              title: "Target",
              properties: {
                env: {
                  type: "string",
                  oneOf: [{ const: "prod", title: "Production" }],
                },
                count: { type: "integer", default: 1 },
              },
              required: ["env"],
            },
          });
          urlRes = await client.request(acp.methods.client.elicitation.create, {
            sessionId: "s1",
            mode: "url",
            elicitationId: "e-1",
            message: "Sign in",
            url: "https://example.com/login",
          });
          await client.notify(acp.methods.client.elicitation.complete, { elicitationId: "e-1" });
          return { stopReason: "end_turn" };
        });
    });

    const received: AgentElicitationPrompt[] = [];
    const completed: string[] = [];
    const adapter = await connectAcpAgent(
      transport,
      { cwd: "/tmp", command: "mock" },
      {
        onEvent: () => {},
        onTurnState: () => {},
        onPermissionRequest: async () => ({ outcome: "cancelled" }),
        onElicitationRequest: async (req) => {
          received.push(req);
          if (req.mode === "form") {
            return { action: "accept", content: { env: "prod", count: 2 } };
          }
          return { action: "accept" };
        },
        onElicitationComplete: (id) => completed.push(id),
        onError: (msg) => assert.fail(msg),
        onDisconnect: () => {},
      },
    );

    assert.deepEqual(clientElicitation, { form: {}, url: {} });
    await adapter.sendPrompt("go");

    assert.equal(received.length, 2);
    assert.equal(received[0].mode, "form");
    if (received[0].mode === "form") {
      assert.equal(received[0].schema.title, "Target");
      assert.deepEqual(received[0].schema.required, ["env"]);
    }
    assert.deepEqual(formRes, { action: "accept", content: { env: "prod", count: 2 } });
    assert.deepEqual(urlRes, { action: "accept" });
    assert.deepEqual(completed, ["e-1"]);
    adapter.close();
  });
});

describe("commandField", () => {
  it("reads the command under the key each agent uses", () => {
    assert.deepEqual(commandField({ command: " git status " }), { command: "git status" });
    assert.deepEqual(commandField({ CommandLine: "ls -la" }), { command: "ls -la" });
    assert.deepEqual(commandField({ cmd: "pwd" }), { command: "pwd" });
    assert.deepEqual(commandField({ command: "  " }), {});
    assert.deepEqual(commandField("echo hi"), {});
  });
});

describe("permissionTitle", () => {
  it("includes MCP server name from rawInput when absent from the title", () => {
    assert.equal(
      permissionTitle("MCP Tool navigate_page", {
        ServerName: "chrome-devtools",
        ToolName: "navigate_page",
      }),
      "MCP Tool chrome-devtools/navigate_page",
    );
    assert.equal(
      permissionTitle("MCP Tool chrome-devtools/navigate_page", {
        ServerName: "chrome-devtools",
        ToolName: "navigate_page",
      }),
      "MCP Tool chrome-devtools/navigate_page",
    );
    assert.equal(permissionTitle("Run command", { serverName: "db" }), "Run command (db)");
    assert.equal(permissionTitle(undefined, undefined), "Permission requested");
  });
});

describe("isPromptEchoTitle", () => {
  const sent = "Use the tools.\n\nFormat replies as Markdown.\n\nRename a.txt";

  it("matches the prompt as a title, whitespace collapsed and cut with an ellipsis", () => {
    assert.equal(
      isPromptEchoTitle("Use the tools. Format replies as Markdown. Rename a.txt", sent),
      true,
    );
    assert.equal(isPromptEchoTitle("Use the tools. Format replies ...", sent), true);
    assert.equal(isPromptEchoTitle("Use the tools. Format…", sent), true);
  });

  it("keeps other titles, such as one set with /rename", () => {
    assert.equal(isPromptEchoTitle("Probe five", sent), false);
    assert.equal(isPromptEchoTitle("Rename a.txt", sent), false);
    assert.equal(isPromptEchoTitle("...", sent), false);
    assert.equal(isPromptEchoTitle(" ", sent), false);
  });
});
