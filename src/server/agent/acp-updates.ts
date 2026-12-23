/** ACP session updates, config options, and usage limits as BotDepot's own events and types. */
import type * as acp from "@agentclientprotocol/sdk/unstable";
import type {
  ConfigOption,
  PlanEntry,
  QuotaMeter,
  QuotaPool,
  ToolCallContentItem,
} from "../../protocol/ws-ui.ts";
import type { AgentEvent, RewindPoint } from "./agent.ts";
import { type AgentHooks, commandField } from "./agent-extension.ts";

/**
 * Follows `cursor_update`s and reports a cursor once it is open to `session/fork`. Updates patch a
 * cursor: the anchor comes first, the capability may follow. A cursor anchored before anything but
 * a user message is not a prompt boundary and is left out.
 */
export class CursorTracker {
  private readonly cursors = new Map<string, { atPrompt: boolean; reported: boolean }>();

  update(sessionId: string, update: acp.CursorUpdate): RewindPoint | undefined {
    const key = `${sessionId}\0${update.cursorId}`;
    const cursor = this.cursors.get(key) ?? { atPrompt: false, reported: false };
    this.cursors.set(key, cursor);
    if (update.anchor) {
      cursor.atPrompt =
        update.anchor.position === "after" ||
        (update.anchor.position === "before" && update.anchor.type === "user_message");
    }
    if (cursor.reported || !cursor.atPrompt || !update.capabilities?.fork) return undefined;
    cursor.reported = true;
    return { acpSessionId: sessionId, cursorId: update.cursorId };
  }
}

/**
 * Follows compactions and reports each one's end once as a notice, with the summary the agent kept
 * as its details. The summary streams as chunks; a `summary` on the update replaces them. Claude
 * Code may repeat an end to add metadata.
 */
export class CompactionTracker {
  /** The summary so far per open compaction; a missing entry once the compaction ended. */
  private readonly summaries = new Map<string, string>();
  private readonly ended = new Set<string>();

  update(
    sessionId: string,
    update:
      | ({ sessionUpdate: "compaction_update" } & acp.CompactionUpdate)
      | ({ sessionUpdate: "compaction_summary_chunk" } & acp.CompactionSummaryChunk),
  ): AgentEvent | null {
    const key = `${sessionId}\0${update.compactionId}`;
    if (this.ended.has(key)) return null;
    if (update.sessionUpdate === "compaction_summary_chunk") {
      this.summaries.set(key, (this.summaries.get(key) ?? "") + extractTextContent(update.content));
      return null;
    }
    if (update.summary) {
      this.summaries.set(key, update.summary.map(extractTextContent).join(""));
    }
    if (
      update.status !== "completed" &&
      update.status !== "failed" &&
      update.status !== "cancelled"
    ) {
      return null;
    }
    this.ended.add(key);
    const summary = this.summaries.get(key)?.trim();
    this.summaries.delete(key);
    if (update.status === "completed") {
      return {
        type: "notice",
        severity: "info",
        message: "The agent compacted the conversation. It now sees a summary of it.",
        ...(summary ? { details: summary } : {}),
      };
    }
    if (update.status === "failed") {
      return {
        type: "notice",
        severity: "warning",
        message: `The agent could not compact the conversation${update.error ? `: ${update.error}` : "."}`,
      };
    }
    return null;
  }
}

/** The event an ACP `session/update` stands for, or null when BotDepot shows nothing for it. */
export function normalizeSessionUpdate(
  update: acp.SessionUpdate,
  hooks: AgentHooks,
): AgentEvent | null {
  switch (update.sessionUpdate) {
    case "agent_message_chunk": {
      const text = extractTextContent(update.content);
      return text ? { type: "agent_message_delta", text } : null;
    }
    case "agent_thought_chunk": {
      const text = extractTextContent(update.content);
      return text ? { type: "agent_thought_delta", text } : null;
    }
    case "tool_call":
      return {
        type: "tool_call",
        toolCall: {
          toolCallId: update.toolCallId,
          title: update.title,
          kind: update.kind ?? undefined,
          status: update.status ?? "pending",
          rawInput: update.rawInput,
          rawOutput: update.rawOutput,
          ...commandField(update.rawInput),
          content: normalizeToolCallContent(update.content),
          locations: toLocations(update.locations),
          ...hooks.toolCall?.(update),
        },
      };
    case "tool_call_update":
      return {
        type: "tool_call_update",
        update: {
          toolCallId: update.toolCallId,
          ...(update.title !== undefined && update.title !== null ? { title: update.title } : {}),
          ...(update.kind !== undefined && update.kind !== null ? { kind: update.kind } : {}),
          ...(update.status !== undefined && update.status !== null
            ? { status: update.status }
            : {}),
          ...(update.rawInput !== undefined
            ? { rawInput: update.rawInput, ...commandField(update.rawInput) }
            : {}),
          ...(update.rawOutput !== undefined ? { rawOutput: update.rawOutput } : {}),
          ...(update.content !== undefined
            ? { content: normalizeToolCallContent(update.content) }
            : {}),
          ...(update.locations !== undefined ? { locations: toLocations(update.locations) } : {}),
          ...hooks.toolCall?.(update),
        },
      };
    case "plan":
      return {
        type: "plan_update",
        plan: {
          id: "default",
          entries: toPlanEntries(update.entries),
        },
      };
    case "plan_update":
      if (update.plan.type === "items") {
        return {
          type: "plan_update",
          plan: {
            id: update.plan.planId,
            entries: toPlanEntries(update.plan.entries),
          },
        };
      }
      return null;
    case "plan_removed":
      return { type: "plan_removed", planId: update.planId };
    case "config_option_update":
      return {
        type: "config_options",
        configOptions: normalizeConfigOptions(update.configOptions ?? [], hooks),
      };
    case "current_mode_update":
      return { type: "current_mode", modeId: update.currentModeId };
    case "available_commands_update":
      return {
        type: "available_commands",
        commands: (update.availableCommands ?? []).map((c) => ({
          name: c.name,
          description: c.description,
          ...(c.input?.hint ? { inputHint: c.input.hint } : {}),
          kind: "agent" as const,
        })),
      };
    case "session_info_update":
      return update.title ? { type: "session_info", title: update.title } : null;
    case "usage_update":
      if (typeof update.used === "number" && typeof update.size === "number") {
        const { used, size } = update;
        return {
          type: "usage",
          usage: {
            context: { share: size > 0 ? used / size : 0, used, size },
            ...(update.cost
              ? { cost: { amount: update.cost.amount, unit: update.cost.currency } }
              : {}),
          },
          ...(update.cost && hooks.costIsPerMessage ? { addCost: true as const } : {}),
        };
      }
      return null;
    default:
      return null;
  }
}

/** A tool call's content items; undefined when there are none BotDepot can show. */
export function normalizeToolCallContent(
  raw: acp.ToolCallContent[] | null | undefined,
): ToolCallContentItem[] | undefined {
  if (!raw || raw.length === 0) return undefined;
  const items: ToolCallContentItem[] = [];
  for (const entry of raw) {
    switch (entry.type) {
      case "diff":
        items.push({
          type: "diff",
          path: entry.path,
          oldText: entry.oldText ?? null,
          newText: entry.newText,
        });
        break;
      case "terminal":
        items.push({ type: "terminal", terminalId: entry.terminalId });
        break;
      case "content": {
        const c = entry.content;
        if (c.type === "text") {
          items.push({ type: "content", content: { type: "text", text: c.text } });
        } else if (c.type === "image") {
          items.push({
            type: "content",
            content: { type: "image", data: c.data, mimeType: c.mimeType, uri: c.uri ?? null },
          });
        } else if (c.type === "audio") {
          items.push({
            type: "content",
            content: { type: "audio", data: c.data, mimeType: c.mimeType },
          });
        } else if (c.type === "resource_link") {
          items.push({
            type: "content",
            content: {
              type: "resource_link",
              uri: c.uri,
              name: c.name,
              title: c.title ?? null,
              mimeType: c.mimeType ?? null,
            },
          });
        } else if (c.type === "resource") {
          const r = c.resource;
          items.push({
            type: "content",
            content: {
              type: "resource",
              resource: {
                uri: r.uri,
                mimeType: r.mimeType ?? null,
                ...("text" in r ? { text: r.text } : {}),
                ...("blob" in r ? { blob: r.blob } : {}),
              },
            },
          });
        }
        break;
      }
      case "session":
        items.push({
          type: "session",
          sessionId: "sessionId" in entry ? String(entry.sessionId) : undefined,
        });
        break;
    }
  }
  return items.length > 0 ? items : undefined;
}

function extractTextContent(content: acp.ContentBlock | undefined): string {
  if (!content) return "";
  if (content.type === "text") return content.text;
  return "";
}

/** The fields `session/new`, `session/resume`, and `session/load` responses share. */
type SessionSetupResponse = Pick<acp.NewSessionResponse, "configOptions" | "modes">;

/** The config options an opened session offers; an agent with only ACP modes gets a `mode` option. */
export function extractInitialConfigOptions(
  res: SessionSetupResponse,
  hooks: AgentHooks,
): ConfigOption[] {
  if (res.configOptions && res.configOptions.length > 0) {
    return normalizeConfigOptions(res.configOptions, hooks);
  }
  if (res.modes?.availableModes?.length) {
    return [
      {
        id: "mode",
        name: "Mode",
        category: "mode",
        currentValue: res.modes.currentModeId,
        options: res.modes.availableModes.map((m) => ({
          value: m.id,
          name: m.name,
          description: m.description ?? undefined,
        })),
      },
    ];
  }
  return [];
}

/** BotDepot's select options from ACP's, choice groups kept, with the extension's fixes applied. */
export function normalizeConfigOptions(
  raw: acp.SessionConfigOption[],
  hooks: AgentHooks,
): ConfigOption[] {
  const result: ConfigOption[] = [];
  for (const opt of raw) {
    if (opt.type !== "select") continue;
    const choices = opt.options.flatMap((entry) =>
      "options" in entry
        ? entry.options.map((o) => ({
            value: o.value,
            name: o.name,
            description: o.description ?? undefined,
            group: entry.name,
          }))
        : [
            {
              value: entry.value,
              name: entry.name,
              description: entry.description ?? undefined,
            },
          ],
    );
    result.push({
      id: opt.id,
      name: opt.name,
      category: opt.category ?? undefined,
      currentValue: opt.currentValue,
      options: choices,
    });
  }
  return hooks.configOptions ? hooks.configOptions(result) : result;
}

const QUOTA_POOL_STATES = new Set<string>(["available", "exhausted", "unavailable"]);
const QUOTA_METER_STATUSES = new Set<string>(["ok", "warning", "exceeded"]);

/** ACP quota pools as BotDepot's; unknown states and statuses are left out. */
export function quotaPoolsFromAcp(pools: acp.QuotaPool[]): QuotaPool[] {
  return pools.map((p) => ({
    id: p.poolId,
    label: p.label || p.poolId,
    ...(p.description ? { description: p.description } : {}),
    // The browser renders it as a link: only web pages.
    ...(p.url && /^https?:\/\//i.test(p.url) ? { url: p.url } : {}),
    ...(p.state && QUOTA_POOL_STATES.has(p.state)
      ? { state: p.state as NonNullable<QuotaPool["state"]> }
      : {}),
    meters: p.meters.map(
      (m): QuotaMeter => ({
        id: m.meterId,
        label: m.label || m.meterId,
        ...(typeof m.usedPercent === "number" ? { usedPercent: m.usedPercent } : {}),
        ...(typeof m.used === "number" ? { used: m.used } : {}),
        ...(typeof m.limit === "number" ? { limit: m.limit } : {}),
        ...(m.unit ? { unit: m.unit } : {}),
        ...(m.resetsAt ? { resetsAt: m.resetsAt } : {}),
        ...(m.status && QUOTA_METER_STATUSES.has(m.status)
          ? { status: m.status as NonNullable<QuotaMeter["status"]> }
          : {}),
      }),
    ),
  }));
}

export function toLocations(locations: acp.ToolCallLocation[] | null | undefined) {
  return locations?.map((l) => ({ path: l.path, line: l.line ?? undefined }));
}

function toPlanEntries(entries: acp.PlanEntry[] | null | undefined): PlanEntry[] {
  return (entries ?? []).map((e) => ({
    content: e.content,
    status: e.status,
    priority: e.priority,
  }));
}
