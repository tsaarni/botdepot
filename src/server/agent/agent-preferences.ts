/** Explicit per-agent default config option values (`<stateDir>/agent-preferences.json`), applied to new sessions. */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { stateDir } from "../../shared/paths.ts";

/** Config option values by agent id (ACP `agentInfo.name`), then by config option id. */
type PreferenceFile = Record<string, Record<string, string>>;

/** Stores explicit default config values (model, effort, mode, ...) separately for each agent. */
export class AgentPreferences {
  private readonly file: string;
  private values?: PreferenceFile;

  constructor(file = path.join(stateDir(), "agent-preferences.json")) {
    this.file = file;
  }

  /** Saved defaults for `agentId`; empty when none. */
  get(agentId: string): Record<string, string> {
    return { ...this.load()[agentId] };
  }

  /** Pin `value` as the default for `configId` on `agentId`, or clear it when `value` is `null`. */
  setDefault(agentId: string, configId: string, value: string | null): Record<string, string> {
    const all = this.load();
    const prev = all[agentId] ?? {};
    const next = { ...prev };
    if (value === null) {
      delete next[configId];
    } else {
      next[configId] = value;
    }
    if (JSON.stringify(next) === JSON.stringify(prev)) return { ...next };
    if (Object.keys(next).length === 0) {
      delete all[agentId];
    } else {
      all[agentId] = next;
    }
    mkdirSync(path.dirname(this.file), { recursive: true });
    writeFileSync(this.file, `${JSON.stringify(all, null, 2)}\n`, { mode: 0o600 });
    return { ...next };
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
