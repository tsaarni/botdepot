/**
 * How agents work together in a team chat, end to end. Starts an isolated BotDepot server,
 * launches agents through `/ws/ui` as the browser does, picks a cheap model, links them with
 * `/invite`, and sends the prompts of each scenario, one scenario after another. It measures
 * nothing: the report shows who wrote to whom, and has the transcripts, thinking included, for a
 * person to read.
 */
import { rmSync } from "node:fs";
import path from "node:path";
import type { TimelineItem } from "../../src/protocol/ws-ui.ts";
import {
  groupChatIntro,
  memberJoin,
  sentMessageNote,
  teamMessage,
} from "../../src/server/prompts/prompts.ts";
import { formatPost } from "../../src/shared/team-frame.ts";
import { withEmptyDir } from "../lib/ask-model.ts";
import { type Case, defineEval } from "../lib/define-eval.ts";
import { reasonOf } from "../lib/jobs.ts";
import { commonOptions } from "../lib/options.ts";
import { plain } from "../lib/run-folder.ts";
import { chatSection, type Member } from "./chat.ts";
import { startServer, Ui } from "./server.ts";

/** What a file in `cases/` holds. */
interface Scenario {
  about: string;
  /** The agents that the host invites. Each run adds the name of the case, also in the prompts. */
  guests: string[];
  /** What the user types in the host's chat, in order. */
  prompts: string[];
}

function scenarioOf({ id, text }: Case) {
  const { about, guests, prompts } = JSON.parse(text) as Scenario;
  const named = (prompt: string) =>
    guests.reduce((all, guest) => all.replaceAll(`@${guest}`, `@${guest}-${id}`), prompt);
  return { id, about, guests: guests.map((g) => `${g}-${id}`), prompts: prompts.map(named) };
}

function configValue(ui: Ui, sessionId: string, configId: string): string | undefined {
  return ui.sessions.get(sessionId)?.configOptions.find((o) => o.id === configId)?.currentValue;
}

/** Name session `id` `title` and switch it to the chosen model and effort. */
async function setUp(
  ui: Ui,
  id: string,
  title: string,
  wanted: { model: string; effort: string },
): Promise<void> {
  ui.send({ type: "session.rename", sessionId: id, title });
  const model = ui.sessions
    .get(id)
    ?.configOptions.find((o) => o.category === "model" || o.id === "model");
  const choice = model?.options.find((o) =>
    `${o.name} ${o.value}`.toLowerCase().includes(wanted.model.toLowerCase()),
  );
  if (!model || !choice) {
    const names = model?.options.map((o) => `${o.name} (${o.value})`).join(", ") ?? "none";
    throw new Error(`No model matching "${wanted.model}" for ${id}. Models: ${names}`);
  }
  ui.send({ type: "config.set", sessionId: id, configId: model.id, value: choice.value });
  await ui.until(
    () => configValue(ui, id, model.id) === choice.value,
    30_000,
    `model ${choice.name}`,
  );
  // The model's own reasoning levels arrive with it; agents without one keep their default.
  const effort = ui.sessions
    .get(id)
    ?.configOptions.find((o) => o.category === "thought_level" || /effort|reasoning/i.test(o.id));
  const level = effort?.options.find(
    (o) => o.value === wanted.effort || o.name.toLowerCase() === wanted.effort,
  );
  if (effort && level) {
    ui.send({ type: "config.set", sessionId: id, configId: effort.id, value: level.value });
  }
  await ui.until(() => ui.sessions.get(id)?.title === title, 10_000, "the rename");
}

/** What a session shows, thinking included, as one list. */
function transcript(title: string, sessionId: string, items: readonly TimelineItem[]): string {
  const lines = [`### ${title}`];
  for (const item of items) {
    if (item.kind === "user_message") {
      const via = item.fromSession
        ? ` (via @${item.fromSession.name ?? item.fromSession.title})`
        : "";
      lines.push(`- user${via}: ${item.text}`);
    } else if (item.kind === "agent_message") {
      const from = item.from?.sessionId === sessionId ? "self" : (item.from?.name ?? "self");
      const to = item.from?.to ? ` → ${item.from.to}` : "";
      lines.push(`- ${from}${to}: ${item.text.trim()}`);
    } else if (item.kind === "agent_thought") {
      lines.push(`- (thinking) ${item.text.trim().replace(/\s+/g, " ")}`);
    } else if (item.kind === "tool_call") {
      lines.push(`- tool ${item.toolCall.title} (${item.toolCall.status})`);
    } else if (item.kind === "notice") {
      lines.push(`- notice: ${item.message}`);
    }
  }
  return lines.join("\n");
}

/** The prompt text the agents get, rendered with example names (each run uses its own). */
const promptsWith = (tools: "mcp" | "cli") =>
  [
    "A guest's intro (once per conversation, then a join frame per member):",
    "",
    groupChatIntro("reviewer"),
    "",
    memberJoin(tools, "@coder", "8a1bbb12", true),
    "",
    "Each team message or forwarded user prompt:",
    "",
    teamMessage(
      tools,
      formatPost({
        from: "user",
        sessionId: "8a1bbb12",
        to: "@reviewer",
        body: "What is the capital of Finland?",
      }),
      "user",
      "8a1bbb12",
    ),
    "",
    "Appended to the send_message result:",
    "",
    sentMessageNote(),
  ].join("\n");

export default defineEval({
  options: {
    only: commonOptions.only,
    "dry-run": commonOptions["dry-run"],
    agent: { type: "string", default: "copilot" },
    /** The agent of the guests; the same as the host's without it. */
    "guest-agent": { type: "string" },
    /** A part of the name of a model that the agents offer. */
    model: { type: "string", default: "mai-code-2-flash" },
    effort: { type: "string", default: "low" },
    /** How agents call the tools of BotDepot: `mcp` or `cli`. */
    tools: { type: "string", default: "mcp" },
  },
  async run({ values, cases, folder }) {
    const { agent, model, effort, tools } = values;
    if (tools !== "mcp" && tools !== "cli") throw new Error("--tools must be mcp or cli.");
    const guestAgent = values["guest-agent"] ?? agent;
    const scenarios = cases.map(scenarioOf);
    const prompts = promptsWith(tools);
    console.log(`${prompts}\n`);
    if (values["dry-run"]) {
      for (const { id, about, prompts } of scenarios)
        console.log([`${id}: ${about}`, ...prompts.map((one) => `  user: ${one}`)].join("\n"));
      return;
    }

    /** Plays one scenario in fresh sessions, so that no conversation steers the next one. */
    const play = async (
      ui: Ui,
      cwd: string,
      { id, guests, prompts }: (typeof scenarios)[number],
    ) => {
      const members: Array<[id: string, name: string]> = [
        [await ui.launch(agent, cwd), `coder-${id}`],
      ];
      const [[host]] = members as [[string, string]];
      for (const guest of guests) members.push([await ui.launch(guestAgent, cwd), guest]);
      for (const [session, name] of members) await setUp(ui, session, name, { model, effort });
      for (const [guest, name] of members.slice(1)) {
        ui.send({ type: "prompt.send", sessionId: host, text: `/invite @${name}` });
        await ui.until(
          () => (ui.sessions.get(host)?.guests ?? []).some((g) => g.sessionId === guest),
          10_000,
          "the invite",
        );
      }
      const ids = members.map(([session]) => session);
      console.log(`\n▶ ${id}: ${members.map(([, name]) => `@${name}`).join(", ")} are ready`);
      for (const prompt of prompts) {
        console.log(`  user: ${prompt}`);
        ui.send({ type: "prompt.send", sessionId: host, text: prompt });
        await ui.until(
          () => ids.some((one) => ui.sessions.get(one)?.status !== "idle"),
          30_000,
          "a turn to start",
        );
        await ui.settle(ids);
      }
      const shown = members.map(
        ([sessionId, name]): Member => ({
          sessionId,
          name,
          items: ui.sessions.get(sessionId)?.items ?? [],
        }),
      );
      for (const session of ids) ui.send({ type: "session.terminate", sessionId: session });
      return {
        chat: chatSection(id, shown),
        transcripts: shown
          .map(({ sessionId, name, items }) => transcript(`@${name}`, sessionId, items))
          .join("\n\n"),
      };
    };

    const results: Array<{
      id: string;
      about: string;
      prompts: string[];
      chat: string;
      transcripts: string;
    }> = [];
    let failure: string | undefined;
    folder.make();
    const serverDir = path.join(folder.dir, "server");
    await withEmptyDir(async (cwd) => {
      const server = await startServer(serverDir, tools, [agent, guestAgent]);
      const ui = await Ui.connect(server);
      try {
        for (const scenario of scenarios) {
          const { chat, transcripts } = await play(ui, cwd, scenario);
          console.log(`\n${transcripts}`);
          const { id, about, prompts } = scenario;
          results.push({ id, about, prompts, chat, transcripts });
        }
      } catch (err) {
        failure = reasonOf(err);
      }
      ui.close();
      // Give the agents a moment to exit before the server goes away.
      await new Promise((resolve) => setTimeout(resolve, 1000));
      await server.close();
    });
    // It holds a token.
    rmSync(serverDir, { recursive: true, force: true });
    const report = [
      "# Team chat eval",
      `Host ${agent}, guests ${guestAgent}, model ${model}, tools ${tools}.`,
      ...(failure ? [`**Cut short:** ${plain(failure)}`] : []),
      ...results.flatMap(({ id, about, prompts, chat, transcripts }) => [
        `## ${id}`,
        prompts.map((prompt) => `> ${prompt}`).join("\n>\n"),
        `**Look for:** ${plain(about)}`,
        chat,
        plain(transcripts),
      ]),
      "## Prompts",
      plain(prompts),
    ];
    folder.finish(report.join("\n\n"), { agent, guestAgent, model, tools, failure, results });
    if (failure) throw new Error(failure);
  },
});
