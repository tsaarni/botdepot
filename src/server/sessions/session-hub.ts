/** `SessionHub`, the sessions of one server: loading, launching, attaching, copying, and deleting them, and what links them. */
import { existsSync, readFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { setImmediate as nextTick } from "node:timers/promises";
import type { SearchGroup } from "../../protocol/rest-api.ts";
import type { AttachRequest, ClientOs } from "../../protocol/ws-agent.ts";
import type {
  ArtifactEntry,
  ServerToUiMessage,
  SessionInfo,
  TimelineItem,
} from "../../protocol/ws-ui.ts";
import { isStopped } from "../../shared/session-status.ts";
import type { McpServerConfig } from "../agent/agent.ts";
import {
  type AgentCommand,
  resolveAgentCommands,
  resolveLaunchEnv,
} from "../agent/agent-commands.ts";
import type { AppConfig } from "../base/config.ts";
import { isDirectory, resolveHomePath } from "../base/home-path.ts";
import {
  copyAttachment,
  deleteSessionData,
  readArtifactData,
  sessionLogPath,
  writeArtifact,
  writeArtifactData,
} from "../base/session-files.ts";
import { earlierConversationList } from "../conversation/conversation-archive.ts";
import {
  earlierSearchTexts,
  findHits,
  type SearchText,
  searchTexts,
  searchWords,
} from "../conversation/conversation-search.ts";
import { appendSessionLog } from "../conversation/session-log.ts";
import { sessionName } from "../conversation/session-name.ts";
import { replaySessionLog } from "../conversation/session-replay.ts";
import { SHIPPED_SKILLS } from "../prompts/skills.ts";
import { AgentPreferences } from "./agent-preferences.ts";
import { loadArchivedSessions } from "./archived-sessions.ts";
import { copyTitle } from "./copy-title.ts";
import { Session, type SessionInit } from "./session.ts";
import type { SessionExportSource } from "./session-export.ts";
import { newSessionId } from "./session-id.ts";
import { teamCallbacks } from "./team-callbacks.ts";
import { Teams } from "./teams.ts";
import { BOTDEPOT_MCP_SERVER } from "./tools.ts";

/** The session a request started or found, or why it could not. */
type SessionResult = { session: Session } | { error: string };

export class SessionHub {
  readonly teams: Teams;
  private readonly onMessage: (msg: ServerToUiMessage) => void;
  private readonly sessions = new Map<string, Session>();
  private readonly agentPreferences = new AgentPreferences();
  /** The searched texts of earlier conversations by id. These never change, and reading them is slow. */
  private readonly earlierTexts = new Map<string, SearchText[]>();
  private currentConfig: AppConfig;
  private agents: AgentCommand[];

  /**
   * Loads the saved sessions. `onMessage` gets every message for the browsers, whichever session
   * they view; none is sent before the constructor returns.
   */
  constructor(config: AppConfig, onMessage: (msg: ServerToUiMessage) => void) {
    this.onMessage = onMessage;
    this.currentConfig = config;
    this.agents = resolveAgentCommands(config.agents);
    this.teams = new Teams(
      teamCallbacks(this.sessions, (sessionId, artifact) =>
        this.emit({ type: "artifact.upsert", sessionId, artifact }),
      ),
      { limits: () => this.config.teamChat.limits },
    );

    // Load oldest first so the original session keeps its name if two logs collide on disk.
    const archived = loadArchivedSessions().sort((a, b) => a.data.createdAt - b.data.createdAt);
    for (const data of archived) {
      const unique = this.teams.uniqueTitle(data.data.id, data.data.title);
      if (unique !== data.data.title) {
        data.data.title = unique;
        data.data.name = sessionName(unique);
      }
      const session = Session.fromArchived(data, (msg) => this.emit(msg), this.teams);
      this.sessions.set(session.id, session);
    }
    this.teams.restore();
  }

  get config(): AppConfig {
    return this.currentConfig;
  }

  /** The agents the config lets browsers launch. */
  get launchAgents(): readonly AgentCommand[] {
    return this.agents;
  }

  /** Use `config` for sessions started from now on; running ones keep theirs. */
  applyConfig(config: AppConfig): void {
    this.agents = resolveAgentCommands(config.agents);
    this.currentConfig = config;
  }

  get(id: string): Session | undefined {
    return this.sessions.get(id);
  }

  /** What browsers list, the last active session first. */
  list(): SessionInfo[] {
    return [...this.sessions.values()]
      .map((s) => s.info())
      .sort((a, b) => b.updatedAt - a.updatedAt);
  }

  /**
   * Finds `query` in the conversations of every session, also in those from before `/clear`. The
   * last active session comes first, and in it the current conversation. Stops early, with what it
   * has, once `isGone` says that nobody waits for the answer.
   */
  async search(query: string, isGone: () => boolean): Promise<SearchGroup[]> {
    const words = searchWords(query);
    if (words.length === 0) return [];
    const groups: SearchGroup[] = [];
    const gone = new Set(this.earlierTexts.keys());
    for (const { id, title } of this.list()) {
      const session = this.sessions.get(id);
      if (!session) continue;
      const add = (texts: SearchText[], earlier?: SearchGroup["earlier"]) => {
        const found = findHits(texts, words);
        if (found.total === 0) return;
        groups.push({ sessionId: id, sessionTitle: title, ...(earlier && { earlier }), ...found });
      };
      add(searchTexts(session.items));
      for (const earlier of earlierConversationList(id)) {
        gone.delete(earlier.id);
        // Reading a log blocks the server, so let other work in before each.
        await nextTick();
        if (isGone()) return groups;
        const texts = this.earlierTexts.get(earlier.id) ?? earlierSearchTexts(id, earlier.id);
        if (!texts) continue;
        this.earlierTexts.set(earlier.id, texts);
        add(texts, earlier);
      }
    }
    for (const id of gone) this.earlierTexts.delete(id);
    return groups;
  }

  close(): void {
    for (const session of this.sessions.values()) session.close();
  }

  /**
   * Start agent `agentId` on the server host in `dir` as a new session. The agent runs with the
   * server's environment plus its `env`. With `teamWith`, the new session is named after its agent,
   * since a name stays fixed in a team, and joins the team of that session.
   */
  launch(agentId: string, dir: string, teamWith?: string): SessionResult {
    if (!this.config.launch.enabled) return { error: LAUNCH_OFF };
    const agent = this.agents.find((a) => a.id === agentId);
    if (!agent) return { error: `Unknown agent: ${agentId}` };
    const cwd = resolveHomePath(dir);
    if (!cwd) return { error: "Enter an absolute directory or one that starts with ~/." };
    if (!isDirectory(cwd)) return { error: `Not a directory: ${dir}` };
    if (!teamWith) return { session: this.startLaunched(agent, cwd) };
    const mate = this.sessions.get(teamWith);
    if (!mate) return { error: "The session to team up with no longer exists." };
    const session = this.startLaunched(agent, cwd, { title: agent.name });
    mate.addToTeam(session.id);
    return { session };
  }

  /**
   * Continue an ended session, or start a copy's first agent, on the server host. Only a
   * configured agent with exactly the session's command and arguments runs, so a command an
   * attached session recorded never runs on the server by itself.
   */
  continueLaunched(sessionId: string): SessionResult {
    if (!this.config.launch.enabled) return { error: LAUNCH_OFF };
    const previous = this.sessions.get(sessionId);
    if (!previous) return { error: `No session ${sessionId}` };
    if (!isStopped(previous.info().status)) return { error: "The session still has an agent." };
    const agent = this.agents.find(
      (a) =>
        a.command === previous.command &&
        a.args.length === previous.args.length &&
        a.args.every((arg, i) => arg === previous.args[i]),
    );
    if (!agent) {
      return {
        error: `No configured agent runs ${[previous.command, ...previous.args].join(" ")}`,
      };
    }
    if (!isDirectory(previous.cwd)) {
      return { error: `Not a directory on this host: ${previous.cwd}` };
    }
    return { session: this.startLaunched(agent, previous.cwd, { previous }) };
  }

  /** List a session for an agent that `botdepot attach` runs; it starts once the agent is ready. */
  attach(hello: AttachRequest): SessionResult {
    let previous: Session | undefined;
    if (hello.continue) {
      const found = this.findSessionToContinue(hello);
      if ("error" in found) return found;
      previous = found.session;
    }
    const id = previous?.id ?? newSessionId(this.sessions);
    const session = this.add({
      id,
      cwd: hello.cwd,
      title: hello.title,
      command: hello.agentCommand,
      args: hello.agentArgs ?? [],
      hostId: hello.hostId,
      hostname: hello.hostname,
      os: hello.os,
      homeDir: hello.homeDir,
      hostCommand: hello.hostCommand,
      hostCliEntry: hello.hostCliEntry,
      mcpServers: mcpServers(id, hello.hostCommand, hello.hostCliEntry),
      continueFrom: previous,
    });
    return { session };
  }

  /**
   * Write a copy of a session as a new ended session, load it, and list it. Its first agent attaches
   * with `botdepot attach --continue <id>` and forks the source's history.
   */
  copy(sourceId: string): void {
    const source = this.sessions.get(sourceId);
    const info = source?.info();
    if (!source || !info?.features?.canFork || info.awaitingAgent) return;
    const copyId = newSessionId(this.sessions);
    const titles = new Set([...this.sessions.values()].map((s) => s.info().title));
    const title = this.teams.uniqueTitle(copyId, copyTitle(source.info().title, titles));
    const copy = source.copyLog(copyId, title);
    for (const record of copy.records) {
      appendSessionLog(copyId, record);
      if (record.type === "user_message" && record.attachments) {
        for (const att of record.attachments) copyAttachment(sourceId, copyId, att.id);
      }
    }
    for (const artifact of copy.artifacts) {
      writeArtifact(copyId, artifact);
      const data = artifact.file ? readArtifactData(sourceId, artifact.id) : null;
      if (data) writeArtifactData(copyId, artifact.id, data);
    }
    const archived = replaySessionLog(readFileSync(sessionLogPath(copyId), "utf8"));
    if (!archived) return;
    const session = Session.fromArchived(archived, (msg) => this.emit(msg), this.teams);
    this.sessions.set(copyId, session);
    this.emit({ type: "session.info", session: session.info() });
  }

  /** Close and delete the given sessions, live or ended, then send one updated list. */
  delete(ids: Iterable<string>): void {
    const deleted: string[] = [];
    for (const id of ids) {
      const session = this.sessions.get(id);
      if (!session) continue;
      deleted.push(id);
      this.teams.removeSession(id);
      this.sessions.delete(id);
      session.dispose();
      try {
        deleteSessionData(id);
      } catch {
        // Ignore already-deleted or unreadable session directory.
      }
    }
    if (deleted.length > 0) {
      this.emit({ type: "session.list", sessions: this.list(), deleted });
    }
  }

  deleteEnded(): void {
    this.delete(
      [...this.sessions.values()].filter((s) => isStopped(s.info().status)).map((s) => s.id),
    );
  }

  /** Remember a config value as the default of `session`'s agent, and show it in its other sessions. */
  setConfigDefault(session: Session, configId: string, value: string | null): void {
    const agentId = session.setConfigDefault(configId, value);
    if (!agentId) return;
    for (const other of this.sessions.values()) {
      if (other !== session && other.agentId() === agentId) other.syncConfigDefaults();
    }
  }

  /** The artifacts of the teammates of `sessionId` and of the sessions `items` quote. */
  linkedArtifacts(
    sessionId: string,
    items: readonly TimelineItem[],
  ): Record<string, ArtifactEntry[]> | undefined {
    const foreignIds = new Set<string>(this.teams.teammateIds(sessionId));
    for (const item of items) {
      if (item.kind === "agent_message" && item.from && item.from.sessionId !== sessionId) {
        foreignIds.add(item.from.sessionId);
      }
    }
    const result: Record<string, ArtifactEntry[]> = {};
    let count = 0;
    for (const sid of foreignIds) {
      const s = this.sessions.get(sid);
      if (!s) continue;
      const list = s.artifacts.list();
      if (list.length > 0) {
        result[sid] = list;
        count++;
      }
    }
    return count > 0 ? result : undefined;
  }

  /** What an export of `session` reads; artifacts shown from team sessions resolve in their own session. */
  exportSource(session: Session): SessionExportSource {
    const data = session.info();
    return {
      id: data.id,
      title: data.title,
      agentName: data.agentName,
      command: data.command,
      displayCwd: data.displayCwd,
      items: session.uiItems(),
      getArtifact: (id, ownerId) =>
        (ownerId ? this.sessions.get(ownerId)?.artifacts.get(id) : undefined) ??
        session.artifacts.get(id),
      fileProvider: session.getFileProvider(),
    };
  }

  /**
   * Create session `init.id` and list it. A copy's first agent forks from the source session's
   * rewind point for where the copy ends, when the source has one.
   */
  private add(
    init: Omit<SessionInit, "config" | "agentPreferences" | "emit" | "teams" | "skills">,
  ): Session {
    const session = new Session({
      ...init,
      config: this.config,
      agentPreferences: this.agentPreferences,
      emit: (msg) => this.emit(msg),
      teams: this.teams,
      skills: SHIPPED_SKILLS,
    });
    const source =
      init.continueFrom && this.sessions.get(init.continueFrom.info().copiedFrom?.sessionId ?? "");
    if (source) session.refineForkSource(source);
    this.sessions.set(init.id, session);
    this.emit({ type: "session.info", session: session.info() });
    return session;
  }

  /** Create a session for `agent` in `cwd`, or continue `previous`, and run the agent. */
  private startLaunched(
    agent: AgentCommand,
    cwd: string,
    { previous, title }: { previous?: Session; title?: string } = {},
  ): Session {
    const id = previous?.id ?? newSessionId(this.sessions);
    const session = this.add({
      id,
      cwd,
      title,
      command: agent.command,
      args: agent.args,
      hostname: os.hostname(),
      os: serverOs(),
      homeDir: os.homedir(),
      mcpServers: mcpServers(id),
      continueFrom: previous,
    });
    void session.launch({
      command: agent.command,
      args: agent.args,
      cwd,
      env: { ...resolveLaunchEnv(agent, cwd), BOTDEPOT_SESSION_ID: id },
    });
    return session;
  }

  /**
   * The ended session an attach asks to continue: by id, or the newest ended one on the same host
   * in the same cwd with the same agent command. Close reasons must stay under 123 bytes.
   */
  private findSessionToContinue(hello: AttachRequest): SessionResult {
    const isEnded = (s: Session) => isStopped(s.info().status);
    const sameAgent = (s: Session) => s.cwd === hello.cwd && s.command === hello.agentCommand;
    const wanted = hello.continue?.sessionId;
    if (wanted) {
      const session = this.sessions.get(wanted);
      if (!session) return { error: `No session ${wanted}` };
      if (!isEnded(session)) return { error: `Session ${wanted} is still attached` };
      if (session.cwd !== hello.cwd) return { error: `Session ${wanted} ran in another directory` };
      if (session.command !== hello.agentCommand) {
        return { error: `Session ${wanted} ran another agent: ${session.command}`.slice(0, 120) };
      }
      return { session };
    }
    const newest = [...this.sessions.values()]
      .filter((s) => isEnded(s) && sameAgent(s) && (!s.hostId || s.hostId === hello.hostId))
      .sort((a, b) => b.info().updatedAt - a.info().updatedAt)[0];
    return newest ? { session: newest } : { error: "No ended session here to continue" };
  }

  /** Send `msg`, and with a session's info that of its teammates, which show its title and status. */
  private emit(msg: ServerToUiMessage): void {
    this.onMessage(msg);
    if (msg.type !== "session.info") return;
    for (const id of this.teams.teammateIds(msg.session.id)) {
      const mate = this.sessions.get(id);
      if (mate) this.onMessage({ type: "session.info", session: mate.info() });
    }
  }
}

const LAUNCH_OFF = "Launching agents from the web UI is turned off (launch.enabled in Settings).";

/**
 * BotDepot's MCP server for session `sessionId`: always the stdio `botdepot mcp` bridge, so the
 * agent's own HTTP client never needs to trust self-signed or custom server certificates. An
 * attached agent runs the bridge with its host's own command and CLI.
 */
function mcpServers(
  sessionId: string,
  hostCommand?: string,
  hostCliEntry?: string,
): McpServerConfig[] {
  const env = [{ name: "BOTDEPOT_SESSION_ID", value: sessionId }];
  if (process.env.BOTDEPOT_CONFIG_DIR) {
    env.push({ name: "BOTDEPOT_CONFIG_DIR", value: process.env.BOTDEPOT_CONFIG_DIR });
  }
  return [
    {
      name: BOTDEPOT_MCP_SERVER,
      command: hostCommand || process.execPath,
      args: [hostCliEntry || resolveCliEntry(), "mcp"],
      env,
    },
  ];
}

function resolveCliEntry(): string {
  const siblingCli = path.join(import.meta.dirname, "cli.js");
  if (existsSync(siblingCli)) return siblingCli;
  const projectRoot = path.resolve(import.meta.dirname, "../../..");
  const builtCli = path.join(projectRoot, "dist", "cli.js");
  return existsSync(builtCli) ? builtCli : path.join(projectRoot, "src", "cli", "index.ts");
}

/** The server host's OS, as `botdepot attach` reports a client's. */
function serverOs(): ClientOs | undefined {
  if (process.platform === "darwin") return "macos";
  if (process.platform === "linux") return "linux";
  return undefined;
}
