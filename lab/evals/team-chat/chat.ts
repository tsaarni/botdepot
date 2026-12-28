/** Who wrote to whom in a team chat, from what its sessions show: the diagram and the counts. */
import type { TimelineItem } from "../../../src/protocol/ws-ui.ts";
import { plain } from "../shared/run-folder.ts";

/** A session of the chat with all that it shows. The first one is the host. */
export interface Member {
  sessionId: string;
  name: string;
  items: readonly TimelineItem[];
}

type Event = { time: number; from: number } & (
  | { kind: "message"; to: number | "user"; text: string }
  | { kind: "asked"; text: string }
  | { kind: "failed"; tool: string }
);

/** The room for a message in the diagram, in characters. */
const LABEL = 44;

/** What each member wrote or failed at, and what the user asked it, in the order it happened. */
function eventsOf(members: readonly Member[]): Event[] {
  const indexOf = (name: string) => members.findIndex((one) => `@${one.name}` === name);
  const events = members.flatMap(({ sessionId, items }, from) =>
    items.flatMap((item): Event[] => {
      const time = item.timestamp;
      if (item.kind === "tool_call" && item.toolCall.status === "failed")
        return [{ kind: "failed", time, from, tool: item.toolCall.title }];
      // The teammates get a copy of what the user writes to them in the first agent's chat.
      if (item.kind === "user_message" && from === 0) {
        const to = (item.toGuests ?? []).map((name) => indexOf(`@${name.replace(/^@/, "")}`));
        const known = to.filter((index) => index >= 0);
        return (known.length ? known : [0]).map((index) => ({
          kind: "asked",
          time,
          from: index,
          text: item.text.replace(/^(@\S+\s+)+/, ""),
        }));
      }
      if (item.kind !== "agent_message") return [];
      if (item.from && item.from.sessionId !== sessionId) return [];
      const to = item.from?.to;
      // What a teammate writes in its own session is not part of the chat.
      if (!to && from > 0) return [];
      const receiver = to ? indexOf(to) : -1;
      return [
        { kind: "message", time, from, to: receiver < 0 ? "user" : receiver, text: item.text },
      ];
    }),
  );
  return events.sort((a, b) => a.time - b.time);
}

const short = (text: string) => {
  const line = text.replace(/[*_`]/g, "").replace(/\s+/g, " ").trim();
  return line.length > LABEL ? `${line.slice(0, LABEL - 1).trimEnd()}…` : line;
};

/** The chat as a sequence diagram, and what code can count in it. */
export function chatSection(id: string, members: readonly Member[]): string {
  const events = eventsOf(members);
  const lines: string[] = [];
  for (const [i, event] of events.entries()) {
    const who = `m${event.from}`;
    if (event.kind === "asked") lines.push(`user ->> ${who}: ${short(event.text)}`);
    else if (event.kind === "message")
      lines.push(
        `${who} ->> ${event.to === "user" ? "user" : `m${event.to}`}: ${short(event.text)}`,
      );
    else {
      const isSame = (one: Event | undefined) =>
        one?.kind === "failed" && one.from === event.from && one.tool === event.tool;
      if (isSame(events[i - 1])) continue;
      const end = events.findIndex((one, j) => j > i && !isSame(one));
      const count = (end < 0 ? events.length : end) - i;
      lines.push(`note ${who}: ${count} failed: ${short(event.tool)}`);
    }
  }
  const nodes = Object.fromEntries(
    members.map(({ name }, i) => [`m${i}`, i ? name : { box: name, sub: "host" }]),
  );
  const source = {
    nodes: {
      user: { actor: "User" },
      ...nodes,
      seq: { sequence: ["user", ...Object.keys(nodes)], do: lines },
    },
    grid: ["seq"],
  };
  const messages = events.filter((one) => one.kind === "message");
  const failed = events.flatMap((one) => (one.kind === "failed" ? [one.tool] : []));
  const tools = [...new Set(failed)].map((tool) => `\`${plain(tool)}\``).join(", ");
  return [
    `<Diagram id="chat-${id}" caption="Who wrote to whom. Long messages are cut.">`,
    `\`\`\`json\n${JSON.stringify(source, null, 2)}\n\`\`\``,
    "</Diagram>",
    [
      "| Count | |",
      "|---|---:|",
      `| Messages between agents | ${messages.filter(({ to }) => to !== "user").length} |`,
      `| Messages to the user | ${messages.filter(({ to }) => to === "user").length} |`,
      `| Failed tool calls | ${failed.length}${failed.length ? `: ${tools}` : ""} |`,
    ].join("\n"),
  ].join("\n\n");
}
