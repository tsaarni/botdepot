/** A session of the lab with its agent, mock or real: sends prompts and tells what the agent did. */
import type {
  ArtifactEntry,
  SessionData,
  SessionStatus,
  TimelineItem,
  TurnStopReason,
  UsageInfo,
} from "../../src/protocol/ws-ui.ts";
import { callTool, type ServerAccess } from "../../tests/harness/server-access.ts";
import type { SessionClient } from "../../tests/harness/session-client.ts";

export type Cost = NonNullable<UsageInfo["cost"]>;

/** Why an agent stopped. `running` is only for the mock: its turn goes on until it is steered or stopped. */
export type Stopped =
  | "done"
  | "permission"
  | "question"
  | "failed"
  | "running"
  | Exclude<TurnStopReason, "end_turn">;

/** What the agent did since the last prompt that found it idle. */
export interface Reply {
  /** All its messages, with an empty line between them. */
  text: string;
  /** What the timeline got, the prompt included. */
  items: TimelineItem[];
  stopped: Stopped;
  /** Since the prompt, the time a user took to answer included. */
  seconds: number;
  /** Missing when the agent reports no cost, as Copilot and agy do. */
  cost?: Cost;
}

export interface SessionSetup {
  /** A part of the name of a model that the agent offers. */
  model?: string;
  /** How hard it thinks. Ignored when the model has no such level. */
  effort?: string;
  /** The title. In team chats the session is `@` and this. */
  name?: string;
  /** Allow each permission request, so that no turn stops for one. */
  approve?: boolean;
}

/** How long all agents must stay still before `Lab.quiet` returns: a message to a teammate wakes it a moment later. */
const STILL_MS = 5_000;

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
/** Whether the item is a prompt for this agent, which starts a turn. */
const isPrompt = (item: TimelineItem) => item.kind === "user_message" && !item.toGuests;
const hasEnded = ({ status }: SessionData) =>
  status === "ended" || status === "error" || status === "disconnected";

export class Session {
  /** `mock`, or the id of a real agent, such as `claude`. */
  readonly agent: string;
  /** Its server, which `Lab.open` needs. */
  readonly server: ServerAccess;
  protected readonly client: SessionClient;
  private readonly timeoutMs: number;
  /** The timeline items and the cost from before the current reply. */
  private before = new Set<string>();
  private costBefore = 0;
  private startedAt = 0;
  /** The requests that `wait` has reported or answered. */
  private readonly seen = new Set<string>();

  constructor(
    server: ServerAccess,
    client: SessionClient,
    agent: string,
    { approve = false, timeoutMs }: { approve?: boolean; timeoutMs: number },
  ) {
    this.server = server;
    this.client = client;
    this.agent = agent;
    this.timeoutMs = timeoutMs;
    this.mark();
    if (approve) {
      this.allowAll();
      client.onChange(() => this.allowAll());
    }
  }

  /** All that the web UI knows about the session, always current. */
  get data(): SessionData {
    return this.client.data;
  }
  get id(): string {
    return this.data.id;
  }
  /** Its name in team chats, without the `@`. */
  get name(): string {
    return this.data.name;
  }
  get status(): SessionStatus {
    return this.data.status;
  }
  /** Its timeline: prompts, replies, tool calls, and notices, oldest first. */
  get items(): TimelineItem[] {
    return this.data.items;
  }
  /** What the agent submitted. */
  get artifacts(): ArtifactEntry[] {
    return this.data.artifacts;
  }
  /** Its cost so far. Missing when the agent reports none. */
  get cost(): Cost | undefined {
    return this.data.usage?.cost;
  }

  /** Sends a prompt and waits as `wait` does. Fails when the agent is busy. */
  async turn(prompt: string): Promise<Reply> {
    if (!this.isIdle()) throw new Error(`turn: @${this.name} is ${this.status}. Use send or wait.`);
    await this.send(prompt);
    return this.wait();
  }

  /** Sends a prompt or a command such as `/invite`, and returns once the session shows it. A busy agent queues it. */
  async send(prompt: string): Promise<void> {
    if (hasEnded(this.data)) throw new Error(`send: @${this.name} is ${this.status}.`);
    const { items, queuedPrompts } = this.data;
    if (this.isIdle()) this.mark();
    const known = new Set([...items, ...queuedPrompts].map(({ id }) => id));
    this.client.prompt(prompt);
    await this.client.waitFor(
      (data) => [...data.items, ...data.queuedPrompts].some(({ id }) => !known.has(id)),
      "the prompt to arrive",
    );
  }

  /**
   * Waits until the agent has nothing left to do or needs the user, and returns what it did since
   * the last prompt that found it idle. A request that an earlier call returned for no longer counts.
   */
  async wait(): Promise<Reply> {
    const end = Date.now() + this.timeoutMs;
    for (;;) {
      const stopped = this.stopped();
      if (stopped) return this.reply(stopped);
      if (this.client.isClosed) throw new Error(`wait: the server of @${this.name} is gone`);
      if (Date.now() > end) {
        const { permissionRequests, elicitationRequests } = this.data;
        const open = permissionRequests.length + elicitationRequests.length;
        throw new Error(
          `wait: @${this.name} is still ${this.status} after ${this.timeoutMs / 1000} seconds${open ? "; a request waits for an answer" : ""}`,
        );
      }
      await sleep(25);
    }
  }

  /** Calls a BotDepot tool as the agent does, and returns its text. */
  async tool(name: string, input: Record<string, unknown>): Promise<string> {
    const { text, isError } = await callTool(this.server, this.id, name, input);
    if (isError) throw new Error(`${name}: ${text}`);
    return text;
  }

  /** Whether the agent does nothing now, and did nothing for a while. */
  isQuiet(): boolean {
    const { status } = this;
    if (status === "running" || status === "connecting") return false;
    if (status === "idle" && !this.isIdle()) return false;
    return Date.now() - this.client.lastChange > STILL_MS;
  }

  /** Names the session, and picks the model and the effort. */
  async setUp({ name, model, effort }: SessionSetup): Promise<void> {
    const { client } = this;
    if (name) {
      client.send({ type: "session.rename", sessionId: this.id, title: name });
      await client.waitFor((data) => data.title === name, "the new name");
    }
    if (model) {
      const option = client.data.configOptions.find(
        (o) => o.category === "model" || o.id === "model",
      );
      const choice = option?.options.find((o) =>
        `${o.name} ${o.value}`.toLowerCase().includes(model.toLowerCase()),
      );
      if (!option || !choice) {
        const names = option?.options.map((o) => `${o.name} (${o.value})`).join(", ") ?? "none";
        throw new Error(`${this.agent} has no model like "${model}". Models: ${names}`);
      }
      await this.configure(option.id, choice.value);
    }
    if (effort) {
      // The levels arrive with the model.
      const option = client.data.configOptions.find(
        (o) => o.category === "thought_level" || /effort|reasoning/i.test(o.id),
      );
      const level = option?.options.find(
        (o) => o.value === effort || o.name.toLowerCase() === effort,
      );
      if (option && level) await this.configure(option.id, level.value);
    }
  }

  /** Ends the agent. The lab does it at the end. */
  async close(): Promise<void> {
    if (!hasEnded(this.data) && !this.client.isClosed) {
      this.client.send({ type: "session.terminate", sessionId: this.id });
      await this.client.waitFor(hasEnded, "the agent to end", 5_000).catch(() => {});
    }
    this.client.close();
  }

  /** Why the agent has stopped, or undefined while it works. */
  protected stopped(): Stopped | undefined {
    if (hasEnded(this.data)) return "failed";
    if (this.isNew(this.data.permissionRequests)) return "permission";
    if (this.isNew(this.data.elicitationRequests)) return "question";
    if (!this.isIdle()) return undefined;
    const last = this.newItems().findLast((i) => isPrompt(i) || i.kind === "turn_end");
    // A command such as `/invite` starts no turn.
    if (last?.kind !== "turn_end") return "done";
    if (!last.stopReason) return "failed";
    return last.stopReason === "end_turn" ? "done" : last.stopReason;
  }

  /** Whether it can take a prompt now, with every earlier one answered. */
  private isIdle(): boolean {
    const { status, queuedPrompts } = this.data;
    if (status !== "idle" || queuedPrompts.length > 0) return false;
    // A prompt shows in the timeline a moment before the status says that the agent works on it.
    const last = this.newItems().findLast((i) => isPrompt(i) || i.kind === "turn_end");
    return last === undefined || last.kind === "turn_end";
  }

  private async configure(configId: string, value: string): Promise<void> {
    this.client.send({ type: "config.set", sessionId: this.id, configId, value });
    await this.client.waitFor(
      (data) => data.configOptions.find((o) => o.id === configId)?.currentValue === value,
      `${configId} ${value}`,
    );
  }

  private isNew(requests: { requestId: string }[]): boolean {
    const fresh = requests.filter(({ requestId }) => !this.seen.has(requestId));
    for (const { requestId } of fresh) this.seen.add(requestId);
    return fresh.length > 0;
  }

  private allowAll(): void {
    for (const { requestId, options } of this.data.permissionRequests) {
      if (this.seen.has(requestId)) continue;
      this.seen.add(requestId);
      const option = options.find((o) => o.kind === "allow_once") ?? options[0];
      this.client.send({
        type: "permission.respond",
        sessionId: this.id,
        requestId,
        optionId: option?.optionId ?? null,
      });
    }
  }

  private mark(): void {
    this.before = new Set(this.items.map(({ id }) => id));
    this.costBefore = this.cost?.amount ?? 0;
    this.startedAt = Date.now();
  }

  private newItems(): TimelineItem[] {
    return this.items.filter(({ id }) => !this.before.has(id));
  }

  private reply(stopped: Stopped): Reply {
    const items = structuredClone(this.newItems());
    const { cost } = this;
    // `/clear` starts the total again.
    const earlier = cost && cost.amount >= this.costBefore ? this.costBefore : 0;
    return {
      text: items.flatMap((i) => (i.kind === "agent_message" ? [i.text.trim()] : [])).join("\n\n"),
      items,
      stopped,
      seconds: (Date.now() - this.startedAt) / 1000,
      ...(cost ? { cost: { ...cost, amount: cost.amount - earlier } } : {}),
    };
  }
}
