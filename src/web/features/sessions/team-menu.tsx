/** `TeamMenu`, the top bar's team pill and its menu: the members, adding a session, and starting an agent. */

import * as stylex from "@stylexjs/stylex";
import {
  type KeyboardEvent,
  type ReactNode,
  useCallback,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import type { SessionData, SessionInfo, TeamMember } from "../../../protocol/ws-ui.ts";
import { isStopped } from "../../../shared/session-status.ts";
import { focusStep } from "../../base/keys.ts";
import { focus } from "../../base/style/focus.ts";
import { looks } from "../../base/style/looks.ts";
import { styled } from "../../base/style/styled.ts";
import {
  fontSize,
  fontWeight,
  lineHeight,
  radius,
  sizes,
  space,
  theme,
  when,
} from "../../base/style/theme.stylex.ts";
import { usePendingTask } from "../../base/use-pending-task.ts";
import { matchingAgent } from "../../data/matching-agent.ts";
import {
  launchTeammate,
  openSessionActions,
  useServerState,
  useSessionList,
} from "../../data/state/session-store.ts";
import { AppIcon } from "../../ui/app-icon.tsx";
import { IconButton } from "../../ui/icon-button.tsx";
import { InlineError } from "../../ui/inline-error.tsx";
import { Menu, MenuDivider, MenuItem } from "../../ui/menu.tsx";
import { Popover } from "../../ui/popover.tsx";
import { TextInput } from "../../ui/text-input.tsx";
import { fuzzyMatch } from "../../views/completion/fuzzy-match.ts";
import { AgentLogo } from "../../views/session/agent-logo.tsx";
import { AgentOptions } from "../../views/session/agent-picker.tsx";
import { PresenceDot } from "../../views/session/presence-dot.tsx";
import { formatStatus } from "../../views/session/status-label.ts";

/** How many members the pill shows a presence dot for. */
const PILL_DOTS = 5;
const PAGE_WIDTH = 320;

type Page = "members" | "add" | "launch";

export type TeamMenuSession = Pick<
  SessionData,
  "id" | "name" | "status" | "agentName" | "command" | "args" | "cwd" | "hostname" | "team"
>;

/**
 * The session's team at a glance, `Team of 3` with a presence dot per teammate, or a quiet
 * `Add to team` without one. It opens the menu that adds, removes, and opens the members.
 */
export function TeamMenu({
  session,
  onOpenSession,
}: {
  session: TeamMenuSession;
  onOpenSession: (sessionId: string) => void;
}) {
  const [page, setPage] = useState<Page | null>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const close = useCallback(() => setPage(null), []);
  const team = session.team ?? [];
  const inTeam = team.length > 0;
  const label = inTeam ? `Team of ${team.length + 1}` : "Add to team";
  const members = team.map((m) => `@${m.name} ${formatStatus(m.status)}`).join(", ");
  const anchor = triggerRef.current;
  /** A team that ended while its members showed leaves only adding. */
  const shown = page === "members" && !inTeam ? "add" : page;

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        data-ui-spot="team-chat"
        aria-haspopup={inTeam ? "menu" : "dialog"}
        aria-expanded={page !== null}
        aria-label={inTeam ? `${label}: ${members}` : label}
        title={inTeam ? members : "Let this agent work with others in a team chat"}
        onClick={() => setPage(page ? null : inTeam ? "members" : "add")}
        {...styled(
          "team-pill",
          styles.pill,
          inTeam ? styles.pillTeam : styles.pillEmpty,
          focus.ring,
        )}
      >
        <AppIcon name="team" size={12} />
        <span {...stylex.props(styles.pillLabel, inTeam && styles.pillLabelTeam)}>{label}</span>
        {team.slice(0, PILL_DOTS).map((m) => (
          <PresenceDot key={m.sessionId} status={m.status} />
        ))}
        {inTeam && <AppIcon name="down" size={12} />}
      </button>
      {shown === "members" && anchor && (
        <Menu anchor={anchor} onClose={close} label="Team" className="team-menu">
          <MembersPage
            session={session}
            team={team}
            onOpen={(id) => {
              close();
              onOpenSession(id);
            }}
            onAdd={() => setPage("add")}
            onClose={close}
          />
        </Menu>
      )}
      {shown === "add" && anchor && (
        <Popover
          anchor={anchor}
          onClose={close}
          label="Add to team"
          className="team-add"
          width={PAGE_WIDTH}
        >
          <AddPage
            session={session}
            onBack={inTeam ? () => setPage("members") : undefined}
            onAdded={() => setPage("members")}
            onLaunch={() => setPage("launch")}
          />
        </Popover>
      )}
      {shown === "launch" && anchor && (
        <Popover
          anchor={anchor}
          onClose={close}
          label="Start a new agent"
          className="team-launch"
          width={PAGE_WIDTH}
        >
          <LaunchPage
            session={session}
            onBack={() => setPage("add")}
            // Only from this page: the user may have gone back or closed the menu meanwhile.
            onLaunched={() => setPage((now) => (now === "launch" ? "members" : now))}
          />
        </Popover>
      )}
    </>
  );
}

function MembersPage({
  session,
  team,
  onOpen,
  onAdd,
  onClose,
}: {
  session: TeamMenuSession;
  team: TeamMember[];
  onOpen: (sessionId: string) => void;
  onAdd: () => void;
  onClose: () => void;
}) {
  /** Takes focus from a removed member's button, which goes away. */
  const listRef = useRef<HTMLDivElement>(null);
  const remove = (memberId: string) => {
    listRef.current?.querySelector<HTMLElement>(".team-add-item button")?.focus();
    openSessionActions.removeFromTeam(memberId);
  };
  return (
    <div ref={listRef} role="none">
      <div {...stylex.props(styles.row, styles.self)}>
        <MemberName
          name={session.name}
          agent={session.agentName ?? session.command}
          status={session.status}
          note="this session"
        />
      </div>
      {team.map((m) => (
        <div key={m.sessionId} role="none" {...styled("team-member", styles.member)}>
          <button
            type="button"
            role="menuitem"
            title={`Open the session of @${m.name}`}
            onClick={() => onOpen(m.sessionId)}
            {...stylex.props(styles.row, styles.action, focus.ring)}
          >
            <MemberName
              name={m.name}
              agent={m.agentName}
              status={m.status}
              note={formatStatus(m.status)}
            />
          </button>
          <IconButton
            role="menuitem"
            icon="close"
            label={`Remove @${m.name} from the team`}
            onClick={() => remove(m.sessionId)}
          />
        </div>
      ))}
      <MenuDivider />
      <div role="none" className="team-add-item">
        <MenuItem icon="add" opensPage onSelect={onAdd}>
          Add agent…
        </MenuItem>
      </div>
      <MenuItem
        icon="close"
        onSelect={() => {
          onClose();
          openSessionActions.removeFromTeam(session.id);
        }}
      >
        Leave team
      </MenuItem>
    </div>
  );
}

/** The other running sessions, to search and add, and a way to start a new agent. */
function AddPage({
  session,
  onBack,
  onAdded,
  onLaunch,
}: {
  session: TeamMenuSession;
  onBack?: () => void;
  onAdded: () => void;
  onLaunch: () => void;
}) {
  const [query, setQuery] = useState("");
  const sessions = useSessionList();
  const { launchAgents, launchHostname } = useServerState();
  const pageRef = useRef<HTMLDivElement>(null);
  // Else the popover would focus Back, which comes first.
  useLayoutEffect(() => {
    pageRef.current?.querySelector("input")?.focus();
  }, []);
  const mates = new Set(session.team?.map((m) => m.sessionId));
  const others = sessions.filter(
    (s) => s.id !== session.id && !mates.has(s.id) && !isStopped(s.status),
  );
  const wanted = query.trim().replace(/^@/, "");
  const found = others.filter(
    (s) =>
      !wanted ||
      fuzzyMatch(`${s.name} ${s.title} ${s.agentName ?? ""} ${s.displayCwd}`, wanted) !== undefined,
  );
  const canLaunch = launchAgents.length > 0 && session.hostname === launchHostname;

  const add = (memberId: string) => {
    openSessionActions.addToTeam(memberId);
    onAdded();
  };

  function onKeyDown(ev: KeyboardEvent<HTMLDivElement>) {
    const inField = ev.target instanceof HTMLInputElement;
    if (inField && ev.key === "Enter" && wanted && found[0]) {
      ev.preventDefault();
      add(found[0].id);
      return;
    }
    // Home and End move the caret in the search field.
    if (inField && ev.key !== "ArrowDown" && ev.key !== "ArrowUp") return;
    const items = [...(pageRef.current?.querySelectorAll<HTMLElement>(".team-option") ?? [])];
    if (!focusStep(ev.key, items, true)) return;
    ev.preventDefault();
    ev.stopPropagation();
  }

  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: The arrow keys move between the buttons inside.
    <div ref={pageRef} onKeyDown={onKeyDown}>
      <PageHeading onBack={onBack}>Add to team</PageHeading>
      {others.length > 0 && (
        <TextInput
          label="Find a session"
          placeholder="Find a session"
          value={query}
          onChange={setQuery}
        />
      )}
      {found.length > 0 ? (
        <ul {...stylex.props(styles.list)}>
          {found.map((s) => (
            <li key={s.id}>
              <button
                type="button"
                title={`${s.title} · ${s.displayCwd}`}
                onClick={() => add(s.id)}
                {...styled("team-option", styles.row, styles.action, focus.ring)}
              >
                <MemberName
                  name={s.name}
                  agent={s.agentName ?? s.command}
                  status={s.status}
                  note={joinNote(s, mates.size > 0)}
                />
              </button>
            </li>
          ))}
        </ul>
      ) : (
        <p {...stylex.props(styles.empty)}>
          {others.length > 0 ? "No session matches." : "No other session is running."}
        </p>
      )}
      {canLaunch && (
        <>
          <MenuDivider />
          <button
            type="button"
            onClick={onLaunch}
            {...styled("team-option", styles.row, styles.action, focus.ring)}
          >
            <AppIcon name="launch" size={14} />
            <span {...stylex.props(styles.grow)}>Start a new agent…</span>
            <AppIcon name="next" size={14} />
          </button>
        </>
      )}
    </div>
  );
}

/** What adding `s` does when it has a team already, else where it works. */
function joinNote(s: SessionInfo, haveTeam: boolean): string {
  if (!s.team?.length) return s.displayCwd;
  return haveTeam ? "leaves its current team" : `you join its team of ${s.team.length + 1}`;
}

/** The agents to start in the session's directory as a new teammate. */
function LaunchPage({
  session,
  onBack,
  onLaunched,
}: {
  session: TeamMenuSession;
  onBack: () => void;
  onLaunched: () => void;
}) {
  const { launchAgents } = useServerState();
  const { busy, error, run } = usePendingTask();
  const start = (agentId: string) =>
    run(() => launchTeammate(agentId, session.cwd, session.id), onLaunched);
  return (
    <>
      <PageHeading onBack={onBack}>{busy ? "Starting…" : "Start a new agent"}</PageHeading>
      <AgentOptions
        agents={launchAgents}
        agentId={matchingAgent(launchAgents, session)?.id ?? launchAgents[0]?.id}
        onChange={start}
      />
      {error && <InlineError style={styles.error}>{error}</InlineError>}
    </>
  );
}

function PageHeading({ onBack, children }: { onBack?: () => void; children: ReactNode }) {
  return (
    <div {...stylex.props(styles.heading)}>
      {onBack && <IconButton icon="previous" label="Back" onClick={onBack} style={styles.back} />}
      <span {...stylex.props(looks.caps)}>{children}</span>
    </div>
  );
}

function MemberName({
  name,
  agent,
  status,
  note,
}: {
  name: string;
  agent?: string;
  status: TeamMember["status"];
  note: string;
}) {
  return (
    <>
      <PresenceDot status={status} />
      <span title={agent} {...stylex.props(styles.logo)}>
        <AgentLogo agent={agent} size={12} />
      </span>
      <span {...stylex.props(looks.truncate, styles.name)}>@{name}</span>
      <span {...stylex.props(looks.truncate, styles.note)}>{note}</span>
    </>
  );
}

const styles = stylex.create({
  pill: {
    display: "inline-flex",
    alignItems: "center",
    gap: space.xs,
    flexShrink: 0,
    paddingBlock: space.xxs,
    paddingInline: space.sm,
    borderRadius: radius.full,
    borderWidth: 1,
    borderStyle: "solid",
    fontFamily: "inherit",
    fontSize: fontSize.xs,
    lineHeight: lineHeight.snug,
    whiteSpace: "nowrap",
    cursor: "pointer",
  },
  /** A quiet accent pill, so a team is noticeable without competing with the title. */
  pillTeam: {
    borderColor: {
      default: theme.accentBorder,
      ":hover": theme.accent,
      ':is([aria-expanded="true"])': theme.accent,
    },
    backgroundColor: theme.accentSurface,
    color: theme.textBody,
  },
  pillEmpty: {
    borderColor: "transparent",
    backgroundColor: {
      default: "transparent",
      ":hover": theme.surfaceHover,
      ':is([aria-expanded="true"])': theme.surfaceHover,
    },
    color: { default: theme.textMuted, ":hover": theme.text },
  },
  /** The icon and the dots stay in a narrow app column. */
  pillLabel: {
    display: { default: "inline", [when.narrowApp]: "none" },
  },
  pillLabelTeam: {
    color: theme.accentStrong,
    fontWeight: fontWeight.medium,
  },
  member: {
    display: "flex",
    alignItems: "center",
    gap: space.xs,
  },
  row: {
    display: "flex",
    alignItems: "center",
    gap: space.sm,
    boxSizing: "border-box",
    width: "100%",
    minWidth: 0,
    paddingBlock: space.xs,
    paddingInline: space.sm,
    fontSize: fontSize.sm,
    lineHeight: lineHeight.normal,
    color: theme.textBody,
  },
  self: {
    cursor: "default",
  },
  /** Raised while focused, so the next row does not cover the ring's lower edge. */
  action: {
    position: "relative",
    zIndex: { default: null, ":focus-visible": 1 },
    borderWidth: 0,
    borderRadius: radius.sm,
    backgroundColor: {
      default: "transparent",
      ":hover": theme.surfaceHover,
      ":focus-visible": theme.surfaceHover,
    },
    fontFamily: "inherit",
    textAlign: "start",
    cursor: "pointer",
  },
  grow: {
    flexGrow: 1,
  },
  logo: {
    display: "inline-flex",
    flexShrink: 0,
    color: theme.textMuted,
  },
  name: {
    flexShrink: 1,
    color: theme.text,
    fontWeight: fontWeight.medium,
  },
  /** Gives way before the name does. */
  note: {
    flexGrow: 1,
    flexShrink: 1000,
    minWidth: 0,
    color: theme.textMuted,
    fontSize: fontSize.xs,
  },
  heading: {
    display: "flex",
    alignItems: "center",
    gap: space.xs,
    marginBlockEnd: space.sm,
  },
  /** Puts the icon, and not the button's edge, in line with the content below. */
  back: {
    marginInlineStart: -7,
  },
  list: {
    maxHeight: sizes.listMaxHeight,
    margin: 0,
    marginBlockStart: space.xs,
    padding: 0,
    overflowY: "auto",
    listStyle: "none",
  },
  empty: {
    margin: 0,
    paddingBlock: space.xs,
    color: theme.textMuted,
    fontSize: fontSize.sm,
  },
  error: {
    paddingBlock: space.xs,
    paddingInline: space.sm,
  },
});
