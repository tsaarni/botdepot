/** Config option values the user last chose per agent (`<stateDir>/agent-preferences.json`), applied to new sessions. */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import type { ConfigOption } from "../protocol/ws-ui.ts";
import { stateDir } from "../shared/paths.ts";

/** Config option values by agent id (ACP `agentInfo.name`), then by config option id. */
type PreferenceFile = Record<string, Record<string, string>>;

/** Remembers the config values (model, effort, mode, ...) a user picks, separately for each agent. */
export class AgentPreferences {
  private readonly file: string;
  private values?: PreferenceFile;

  constructor(file = path.join(stateDir(), "agent-preferences.json")) {
    this.file = file;
  }

  /** The values last chosen for `agentId`; empty when none. */
  get(agentId: string): Record<string, string> {
    return { ...this.load()[agentId] };
  }

  /**
   * Remember that the user set `configId` for `agentId`. Every option remembered earlier takes its
   * current value from `options` too, since one choice can change another (a model resets effort).
   */
  remember(agentId: string, configId: string, options: ConfigOption[]): void {
    const all = this.load();
    const next = { ...all[agentId] };
    for (const option of options) {
      if (option.id === configId || option.id in next) next[option.id] = option.currentValue;
    }
    if (JSON.stringify(next) === JSON.stringify(all[agentId])) return;
    all[agentId] = next;
    mkdirSync(path.dirname(this.file), { recursive: true });
    writeFileSync(this.file, `${JSON.stringify(all, null, 2)}\n`, { mode: 0o600 });
  }

  private load(): PreferenceFile {
    if (!this.values) {
      try {
        this.values = existsSync(this.file)
          ? (JSON.parse(readFileSync(this.file, "utf8")) as PreferenceFile)
          : {};
      } catch {
        this.values = {};
      }
    }
    return this.values;
  }
}
