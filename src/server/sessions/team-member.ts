/** What a session's agent still has to be told about its team chat, sent along with its prompts. */
import { formatMemberPart } from "../../shared/team-frame.ts";
import type { AppConfig } from "../base/config.ts";
import { groupChatIntro, memberJoin } from "../prompts/prompts.ts";
import type { Guests } from "./guests.ts";
import { TeamContext } from "./team-context.ts";

interface TeamMemberOptions {
  sessionId: string;
  /** Without it the session has no team chat. */
  guests?: Guests;
  tools: AppConfig["tools"];
  /** The posts a continued session's agent was not sent yet. */
  context?: TeamContext;
}

export class TeamMember {
  /** Posts this agent was not sent (`@guest` prompts, guest notes), for its next prompt. */
  readonly context: TeamContext;
  private readonly options: TeamMemberOptions;
  /** The agent's current conversation holds the one-time intro. */
  private introSent = false;
  /** `botdepot-team-join` and `botdepot-team-part` frames for the next team chat prompt. */
  private memberChanges: string[] = [];

  constructor(options: TeamMemberOptions) {
    this.options = options;
    this.context = options.context ?? new TeamContext();
  }

  /**
   * `promptText` after the one-time team chat intro (when `withIntro` or team context waits and it
   * was not sent yet) and the pending team context. Nothing changes until `commit()`, so a prompt
   * the agent does not take keeps both for the next one.
   */
  prefix(promptText: string, withIntro: boolean): { text: string; commit: () => void } {
    const { guests, sessionId } = this.options;
    const context = this.context.take();
    const members = guests?.memberNamesOf(sessionId) ?? [];
    const intro =
      guests && !this.introSent && members[0] && (withIntro || context)
        ? groupChatIntro(guests.nameOf(sessionId))
        : undefined;
    // The intro names the current members; before it, earlier joins and leaves mean nothing.
    const changes = intro
      ? members.flatMap((name) => this.joinFrame(name) ?? [])
      : this.introSent
        ? this.memberChanges.slice()
        : [];
    const text = [intro, changes.join("\n\n"), context?.text, promptText]
      .filter(Boolean)
      .join("\n\n");
    return {
      text,
      commit: () => {
        if (intro) {
          this.introSent = true;
          this.memberChanges = [];
        } else {
          this.memberChanges.splice(0, changes.length);
        }
        context?.commit();
      },
    };
  }

  /** Tell the agent, with its next team chat prompt, that `@name` joined or left its chat. */
  noteChange(name: string, change: "joined" | "left"): void {
    if (!this.introSent) return;
    const frame = change === "joined" ? this.joinFrame(name) : formatMemberPart(name);
    if (frame) this.memberChanges.push(frame);
  }

  /** The agent compacted its conversation, so it needs the intro again. */
  forgetIntro(): void {
    this.introSent = false;
  }

  /** The agent's conversation was replaced: what waited for it no longer applies. */
  reset(): void {
    this.introSent = false;
    this.context.clear();
    this.memberChanges = [];
  }

  /**
   * The join frame for member `name` (without `@`), with the calls that post to it, or `undefined`
   * when it is no longer a member.
   */
  private joinFrame(name: string): string | undefined {
    const { guests, sessionId, tools } = this.options;
    const host = (guests?.listHosts(sessionId) ?? []).find((m) => m.name === name);
    const member = host ?? (guests?.listGuests(sessionId) ?? []).find((m) => m.name === name);
    if (!member) return undefined;
    return memberJoin(tools, `@${name}`, member.sessionId, Boolean(host));
  }
}
