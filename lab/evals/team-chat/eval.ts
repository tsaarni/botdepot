/**
 * How agents work together in a team chat, end to end. Starts an isolated BotDepot server,
 * launches agents through `/ws/ui` as the browser does, picks a cheap model, links them with
 * `/invite`, and sends the prompts of each scenario, one scenario after another. It measures
 * nothing: the report shows who wrote to whom, and has the transcripts, thinking included, for a
 * person to read.
 */
import type { TimelineItem } from "../../../src/protocol/ws-ui.ts";
import {
  groupChatIntro,
  memberJoin,
  sentMessageNote,
  teamMessage,
} from "../../../src/server/prompts/prompts.ts";
import { formatPost } from "../../../src/shared/team-frame.ts";
import { Lab } from "../../lab.ts";
import type { ToolAccess } from "../../live/server.ts";
import { withEmptyDir } from "../shared/ask-model.ts";
import { type Case, defineEval } from "../shared/define-eval.ts";
import { reasonOf } from "../shared/jobs.ts";
import { commonOptions } from "../shared/options.ts";
import { plain } from "../shared/run-folder.ts";
import { chatSection, type Member } from "./chat.ts";

/** What a file in `cases/` holds. */
interface Scenario {
  about: string;
  /** The agents that the first invites. Each run adds the name of the case, also in the prompts. */
  teammates: string[];
  /** What the user types in the first's chat, in order. */
  prompts: string[];
}

function scenarioOf({ id, text }: Case) {
  const { about, teammates, prompts } = JSON.parse(text) as Scenario;
  const named = (prompt: string) =>
    teammates.reduce((all, name) => all.replaceAll(`@${name}`, `@${name}-${id}`), prompt);
  return { id, about, teammates: teammates.map((g) => `${g}-${id}`), prompts: prompts.map(named) };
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
    "An agent's intro (once per conversation, then a join frame per member):",
    "",
    groupChatIntro("reviewer"),
    "",
    memberJoin(tools, "@coder", "8a1bbb12"),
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

export const teamChat = defineEval(
  import.meta.dirname,
  {
    only: commonOptions.only,
    dryRun: commonOptions.dryRun,
    agent: "copilot",
    /** The agent of the teammates, by default the same as the first one. */
    teammateAgent: undefined as string | undefined,
    /** A part of the name of a model that the agents offer. */
    model: "mai-code-2-flash",
    effort: "low",
    /** How agents call the tools of BotDepot. */
    tools: "mcp" as ToolAccess,
  },
  async ({ options, cases, folder }) => {
    const { agent, model, effort, tools } = options;
    const teammateAgent = options.teammateAgent ?? agent;
    const scenarios = cases.map(scenarioOf);
    const prompts = promptsWith(tools);
    console.log(`${prompts}\n`);
    if (options.dryRun) {
      for (const { id, about, prompts } of scenarios)
        console.log([`${id}: ${about}`, ...prompts.map((one) => `  user: ${one}`)].join("\n"));
      return;
    }

    /** Plays one scenario in fresh sessions, so that no conversation steers the next one. */
    const play = async (
      lab: Lab,
      cwd: string,
      { id, teammates, prompts }: (typeof scenarios)[number],
    ) => {
      const setup = { model, effort, cwd, approve: true };
      const first = await lab.launch(agent, { ...setup, name: `coder-${id}` });
      const members = [first];
      for (const name of teammates) {
        members.push(await lab.launch(teammateAgent, { ...setup, name }));
        await first.send(`/invite @${name}`);
      }
      const names = members.map(({ name }) => `@${name}`).join(", ");
      console.log(`\n▶ ${id}: ${names} are ready`);
      for (const prompt of prompts) {
        console.log(`  user: ${prompt}`);
        await first.send(prompt);
        await lab.quiet(...members);
      }
      const shown = members.map(({ id, name, items }): Member => ({ sessionId: id, name, items }));
      // Before the agents end, which their sessions also show.
      const result = {
        chat: chatSection(id, shown),
        transcripts: shown
          .map(({ sessionId, name, items }) => transcript(`@${name}`, sessionId, items))
          .join("\n\n"),
      };
      for (const member of members) await member.close();
      return result;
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
    await withEmptyDir(async (cwd) => {
      await using lab = new Lab({ tools, minutes: 30 });
      try {
        for (const scenario of scenarios) {
          const { chat, transcripts } = await play(lab, cwd, scenario);
          console.log(`\n${transcripts}`);
          const { id, about, prompts } = scenario;
          results.push({ id, about, prompts, chat, transcripts });
        }
      } catch (err) {
        failure = reasonOf(err);
      }
    });
    const report = [
      "# Team chat eval",
      `First agent ${agent}, teammates ${teammateAgent}, model ${model}, tools ${tools}.`,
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
    folder.finish(report.join("\n\n"), { agent, teammateAgent, model, tools, failure, results });
    if (failure) throw new Error(failure);
  },
);
