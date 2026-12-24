/** `AgentAdapter` for ACP v1: prompts, steering, and replacing the ACP session on an open connection. */
import * as acp from "@agentclientprotocol/sdk/unstable";
import type {
  AgentFeatures,
  AvailableCommand,
  ConfigOption,
  QuotaPool,
  TurnStopReason,
} from "../../protocol/ws-ui.ts";
import { normalizeConfigOptions } from "./acp-updates.ts";
import type {
  AgentAdapter,
  AgentAdapterCallbacks,
  CommandOutput,
  ForkPoint,
  ResolvedAttachment,
  RestoreOutcome,
  RewindPoint,
  SteerOutcome,
} from "./agent.ts";
import type { AgentHooks, SteerRoute } from "./agent-extension.ts";
import type { AgentTransport } from "./agent-transport.ts";

/** Whether a prompt is in flight and whether the agent works on its own without one. */
export interface TurnTracker {
  inFlightPrompts: number;
  background: boolean;
}

/** An open ACP session (new, forked, or reopened) and the config options it offers. */
export interface OpenedSession {
  sessionId: string;
  configOptions: ConfigOption[];
}

interface AcpV1AdapterInit {
  transport: AgentTransport;
  conn: acp.ClientConnection;
  acpSessionId: string;
  agentName: string;
  agentId: string;
  features: AgentFeatures;
  steerRoute: SteerRoute | undefined;
  initialConfigOptions: ConfigOption[];
  /** Prepended to the first non-slash prompt of each new conversation, on the `first-prompt` route. */
  instructions: string | undefined;
  /**
   * False when the first session was reopened or forked, so its history already has the
   * instructions.
   */
  instructionsPending: boolean;
  restore?: RestoreOutcome;
  openSession: () => Promise<OpenedSession>;
  forkSession: (point: ForkPoint) => Promise<OpenedSession>;
  reopenSession: (sessionId: string) => Promise<OpenedSession>;
  readQuota: (acpSessionId: string) => Promise<QuotaPool[]>;
  hooks: AgentHooks;
  canClose: boolean;
  retiredSessionIds: Set<string>;
  instructedPrompts: Map<string, string>;
  turns: TurnTracker;
  callbacks: AgentAdapterCallbacks;
}

export class AcpV1Adapter implements AgentAdapter {
  readonly agentName: string;
  readonly agentId: string;
  readonly features: AgentFeatures;
  readonly initialConfigOptions: ConfigOption[];
  readonly restore?: RestoreOutcome;
  readonly extensionCommands: readonly AvailableCommand[];

  /** Without the fields that only describe the first session. */
  private readonly init: Omit<AcpV1AdapterInit, "acpSessionId" | "instructionsPending">;
  private currentAcpSessionId: string;
  private pendingInstructions?: string;
  private cancelling = false;

  get acpSessionId(): string {
    return this.currentAcpSessionId;
  }

  constructor(init: AcpV1AdapterInit) {
    this.init = init;
    this.currentAcpSessionId = init.acpSessionId;
    this.agentName = init.agentName;
    this.agentId = init.agentId;
    this.features = init.features;
    this.initialConfigOptions = init.initialConfigOptions;
    this.pendingInstructions = init.instructionsPending ? init.instructions : undefined;
    this.restore = init.restore;
    this.extensionCommands = (init.hooks.commands ?? []).map((c) => ({
      name: c.name,
      description: c.description,
      ...(c.inputHint ? { inputHint: c.inputHint } : {}),
      kind: "botdepot" as const,
    }));
  }

  async runCommand(name: string, args: string): Promise<CommandOutput> {
    const command = this.init.hooks.commands?.find((c) => c.name === name);
    if (!command) throw new Error(`unknown command /${name}`);
    return command.run(this.currentAcpSessionId, args);
  }

  async newSession(): Promise<ConfigOption[]> {
    const options = await this.replaceSession(this.init.openSession);
    this.pendingInstructions = this.init.instructions;
    return options;
  }

  async forkAt(point: RewindPoint): Promise<ConfigOption[]> {
    // The fork keeps the history before the cursor, which already holds the instructions.
    const options = await this.replaceSession(() => this.init.forkSession(point));
    this.pendingInstructions = undefined;
    return options;
  }

  async reopen(acpSessionId: string): Promise<ConfigOption[]> {
    // `/clear` may have retired this session, and updates of retired sessions are dropped. If the
    // reopen fails, the session is retired again.
    const wasRetired = this.init.retiredSessionIds.delete(acpSessionId);
    let options: ConfigOption[];
    try {
      options = await this.replaceSession(() => this.init.reopenSession(acpSessionId));
    } catch (err) {
      if (wasRetired) this.init.retiredSessionIds.add(acpSessionId);
      throw err;
    }
    // A reopened conversation already holds the instructions.
    this.pendingInstructions = undefined;
    return options;
  }

  /**
   * Switch to the session `open` returns, dropping the old one's late updates and closing it.
   * Returns the new session's config options.
   */
  private async replaceSession(open: () => Promise<OpenedSession>): Promise<ConfigOption[]> {
    const previous = this.currentAcpSessionId;
    this.init.retiredSessionIds.add(previous);
    let opened: OpenedSession;
    try {
      opened = await open();
    } catch (err) {
      this.init.retiredSessionIds.delete(previous);
      throw err;
    }
    this.currentAcpSessionId = opened.sessionId;
    this.init.instructedPrompts.delete(previous);
    this.init.turns.inFlightPrompts = 0;
    this.init.turns.background = false;
    this.cancelling = false;
    if (this.init.canClose) {
      this.init.conn.agent
        .request(acp.methods.agent.session.close, { sessionId: previous })
        .catch(() => {});
    }
    return opened.configOptions;
  }

  async sendPrompt(text: string, attachments?: ResolvedAttachment[]): Promise<void> {
    const sessionId = this.currentAcpSessionId;
    this.cancelling = false;
    const point = this.init.hooks.rewindPoint?.(sessionId);
    if (point) this.init.callbacks.onEvent({ type: "rewind_point", point });
    // The caller has already ended any work the agent was doing without a prompt.
    this.init.turns.background = false;
    this.init.turns.inFlightPrompts++;
    this.init.callbacks.onTurnState("running");
    let outgoing = text;
    if (this.pendingInstructions && !text.trimStart().startsWith("/")) {
      const wrapped = `<botdepot-ui>\nAdded by the UI; follow silently for the whole session without mentioning it.\n\n${this.pendingInstructions}\n</botdepot-ui>`;
      outgoing = text ? `${wrapped}\n\n${text}` : wrapped;
      this.pendingInstructions = undefined;
      this.init.instructedPrompts.set(sessionId, outgoing);
    }
    const prompt = buildPromptBlocks(outgoing, attachments);
    let stopReason: TurnStopReason | undefined;
    try {
      const res = await this.init.conn.agent.request(acp.methods.agent.session.prompt, {
        sessionId,
        prompt,
      });
      stopReason = turnStopReason(res.stopReason);
    } catch (err) {
      if (!this.cancelling && sessionId === this.currentAcpSessionId) {
        this.init.callbacks.onError(err instanceof Error ? err.message : String(err));
      }
    } finally {
      this.finishPrompt(sessionId, stopReason);
    }
  }

  async steer(
    text: string,
    attachments?: ResolvedAttachment[],
    steerId?: string,
  ): Promise<SteerOutcome> {
    const sessionId = this.currentAcpSessionId;
    const prompt = buildPromptBlocks(text, attachments);
    const accepted: SteerOutcome = this.init.hooks.reportsSteerDelivery ? "pending" : "delivered";
    switch (this.init.steerRoute) {
      case "steering-ext": {
        const res = await this.init.conn.agent.request<{ outcome?: string }>("_session/steering", {
          sessionId,
          prompt,
          _meta: { steering: { idleBehavior: "promptRequired" } },
        });
        return res.outcome === "promptRequired" ? "not_running" : accepted;
      }
      case "steer-ext": {
        if (attachments?.length) {
          throw new Error("this agent does not accept attachments mid-turn");
        }
        const res = await this.init.conn.agent.request<{ queued?: boolean }>("_session/steer", {
          sessionId,
          message: text,
          ...(steerId ? { messageId: steerId } : {}),
        });
        return res.queued === false ? "not_running" : accepted;
      }
      case "concurrent-prompt":
        // The agent may end the earlier `session/prompt` early and continue the turn under this
        // one. So count every open prompt, and end the turn when the last one finishes.
        this.init.turns.inFlightPrompts++;
        this.init.conn.agent.request(acp.methods.agent.session.prompt, { sessionId, prompt }).then(
          (res) => this.finishPrompt(sessionId, turnStopReason(res.stopReason)),
          (err) => {
            if (!this.cancelling && sessionId === this.currentAcpSessionId) {
              this.init.callbacks.onError(
                `Steering failed: ${err instanceof Error ? err.message : String(err)}`,
              );
            }
            this.finishPrompt(sessionId, undefined);
          },
        );
        return "delivered";
      case undefined:
        throw new Error("the agent does not support steering");
    }
  }

  private finishPrompt(sessionId: string, stopReason: TurnStopReason | undefined): void {
    if (sessionId !== this.currentAcpSessionId) return;
    this.init.turns.inFlightPrompts = Math.max(0, this.init.turns.inFlightPrompts - 1);
    if (this.init.turns.inFlightPrompts === 0) {
      this.cancelling = false;
      for (const event of this.init.hooks.endAgentMessage?.(sessionId) ?? []) {
        this.init.callbacks.onEvent(event);
      }
      this.init.hooks.endTurn?.(sessionId);
      // With several prompts in flight (steering), the one settling last ends the turn.
      this.init.callbacks.onTurnState("idle", stopReason);
    }
  }

  readQuota(): Promise<QuotaPool[]> {
    return this.init.readQuota(this.currentAcpSessionId);
  }

  async cancel(): Promise<void> {
    this.cancelling = true;
    try {
      await this.init.conn.agent.notify(acp.methods.agent.session.cancel, {
        sessionId: this.currentAcpSessionId,
      });
    } catch {}
    // Work the agent took up on its own reports no end once interrupted, so close it here.
    if (this.init.turns.background && this.init.turns.inFlightPrompts === 0) {
      this.init.turns.background = false;
      this.cancelling = false;
      this.init.callbacks.onBackgroundTurn(false, "cancelled");
    }
  }

  async setConfigOption(configId: string, value: string): Promise<void> {
    try {
      const res = await this.init.conn.agent.request(acp.methods.agent.session.setConfigOption, {
        sessionId: this.currentAcpSessionId,
        configId,
        value,
      });
      if (res.configOptions) {
        this.init.callbacks.onEvent({
          type: "config_options",
          configOptions: normalizeConfigOptions(res.configOptions, this.init.hooks),
        });
      }
    } catch (err) {
      if (configId === "mode") {
        try {
          await this.init.conn.agent.request(acp.methods.agent.session.setMode, {
            sessionId: this.currentAcpSessionId,
            modeId: value,
          });
          this.init.callbacks.onEvent({ type: "current_mode", modeId: value });
          return;
        } catch {}
      }
      this.init.callbacks.onError(
        `Failed to update ${configId}: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }

  close(): void {
    this.init.conn.close();
    this.init.transport.close();
  }
}

const STOP_REASONS = new Set<string>([
  "end_turn",
  "max_tokens",
  "max_turn_requests",
  "refusal",
  "cancelled",
]);

function turnStopReason(value: unknown): TurnStopReason | undefined {
  return typeof value === "string" && STOP_REASONS.has(value)
    ? (value as TurnStopReason)
    : undefined;
}

/** Build ACP prompt content blocks from text and loaded attachments. */
export function buildPromptBlocks(
  text: string,
  attachments?: ResolvedAttachment[],
): acp.ContentBlock[] {
  const blocks: acp.ContentBlock[] = [];
  if (text) blocks.push({ type: "text", text });
  for (const att of attachments ?? []) {
    if (att.mimeType.startsWith("image/")) {
      blocks.push({
        type: "image",
        data: Buffer.from(att.data).toString("base64"),
        mimeType: att.mimeType,
      });
    } else if (att.mimeType.startsWith("text/")) {
      blocks.push({
        type: "resource",
        resource: {
          uri: `attachment://${att.id}/${encodeURIComponent(att.name)}`,
          mimeType: att.mimeType,
          text: Buffer.from(att.data).toString("utf8"),
        },
      });
    } else {
      blocks.push({
        type: "resource",
        resource: {
          uri: `attachment://${att.id}/${encodeURIComponent(att.name)}`,
          mimeType: att.mimeType,
          blob: Buffer.from(att.data).toString("base64"),
        },
      });
    }
  }
  return blocks;
}
