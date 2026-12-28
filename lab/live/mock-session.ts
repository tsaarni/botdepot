/** A session with the mock agent, whose turns can also be a list of steps. */
import { existsSync, rmSync, writeFileSync } from "node:fs";
import type { ServerAccess } from "../../tests/harness/server-access.ts";
import type { SessionClient } from "../../tests/harness/session-client.ts";
import type { MockStep } from "../../tests/mock-agent/turn-plans.ts";
import { type Reply, Session, type Stopped } from "./session.ts";

export class MockSession extends Session {
  /** What the mock gets as `--steps`. */
  private readonly stepsFile: string;

  constructor(
    server: ServerAccess,
    client: SessionClient,
    stepsFile: string,
    options: { approve?: boolean },
  ) {
    super(server, client, "mock", { ...options, timeoutMs: 15_000 });
    this.stepsFile = stepsFile;
  }

  /** Plays a command of the mock, such as `/diff`, or a list of steps with `prompt` as the user's message. */
  override async turn(what: string | MockStep[], prompt = "Go on"): Promise<Reply> {
    if (typeof what === "string") return super.turn(what);
    writeFileSync(this.stepsFile, JSON.stringify(what));
    return super.turn(prompt);
  }

  override send(prompt: string): Promise<void> {
    rmSync(`${this.stepsFile}.holds`, { force: true });
    return super.send(prompt);
  }

  protected override stopped(): Stopped | undefined {
    const holds = `${this.stepsFile}.holds`;
    if (!existsSync(holds)) return super.stopped();
    rmSync(holds);
    return "running";
  }
}
