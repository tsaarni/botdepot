/** Compact `⋯` menu in the top bar: Export Markdown, Add to team, Settings, About BotDepot, and Terminate/Delete confirmation. */

import * as stylex from "@stylexjs/stylex";
import {
  type Ref,
  useCallback,
  useEffect,
  useId,
  useImperativeHandle,
  useRef,
  useState,
} from "react";
import { packageVersion, projectUrl } from "../../../shared/cli-command.ts";
import { isStopped } from "../../../shared/session-status.ts";
import { focus } from "../../base/style/focus.ts";
import { looks } from "../../base/style/looks.ts";
import {
  fontSize,
  fontWeight,
  lineHeight,
  radius,
  space,
  theme,
} from "../../base/style/theme.stylex.ts";
import { canCopy, copyLabel, useCopy } from "../../base/use-copy.ts";
import { AppIcon } from "../../ui/app-icon.tsx";
import { Button } from "../../ui/button.tsx";
import { Checkbox } from "../../ui/checkbox.tsx";
import { IconButton } from "../../ui/icon-button.tsx";
import { Menu, MenuDivider, MenuItem } from "../../ui/menu.tsx";
import { Popover } from "../../ui/popover.tsx";
import { SegmentedControl } from "../../ui/segmented-control.tsx";
import { useConfirm } from "../../ui/use-confirm.tsx";
import { deleteRequest, terminateRequest } from "../../views/session/session-actions.tsx";
import { LogoMark } from "./logo-mark.tsx";
import { AddToTeam, type TeamMenuSession } from "./team-menu.tsx";
import { checkLatestVersion, type VersionCheckResult } from "./version-check.ts";

const FORMAT_OPTIONS = [
  { value: "svg", label: "SVG" },
  { value: "png", label: "PNG" },
] as const;

const THEME_OPTIONS = [
  { value: "light", label: "Light" },
  { value: "dark", label: "Dark" },
] as const;

type MenuView = "closed" | "menu" | "export" | "team" | "about";

type VersionState =
  | { status: "loading" }
  | { status: "done"; data: VersionCheckResult }
  | { status: "error" };

function currentAppearance(): "light" | "dark" {
  return document.documentElement.dataset.appearance === "dark" ? "dark" : "light";
}

function AboutBody({ onBack }: { onBack: () => void }) {
  const [check, setCheck] = useState<VersionState>({ status: "loading" });
  const [copied, copy] = useCopy();

  useEffect(() => {
    const controller = new AbortController();
    checkLatestVersion(controller.signal)
      .then((data) => setCheck({ status: "done", data }))
      .catch(() => {
        if (!controller.signal.aborted) setCheck({ status: "error" });
      });
    return () => controller.abort();
  }, []);

  const updateCmd =
    check.status === "done" && check.data.updateAvailable && check.data.latest
      ? `npx botdepot@${check.data.latest} serve`
      : null;

  function copyUpdateCmd() {
    if (!updateCmd) return;
    copy(updateCmd);
  }

  return (
    <div {...stylex.props(styles.subBody)}>
      <div {...stylex.props(styles.subHeader)}>
        <IconButton icon="previous" label="Back" onClick={onBack} style={styles.back} />
        <span {...stylex.props(looks.caps)}>About</span>
      </div>

      <div {...stylex.props(styles.aboutBrand)}>
        <span {...stylex.props(styles.logoBadge)}>
          <LogoMark size={20} />
        </span>
        <div {...stylex.props(styles.aboutMeta)}>
          <div {...stylex.props(styles.aboutName)}>BotDepot</div>
          <div {...stylex.props(styles.aboutVersion)}>{packageVersion}</div>
        </div>
      </div>

      <div {...stylex.props(styles.updateSection)}>
        {check.status === "loading" && (
          <span {...stylex.props(styles.statusRow)}>
            <span {...stylex.props(styles.spinner, looks.spin)}>
              <AppIcon name="running" size={13} />
            </span>
            Checking for updates…
          </span>
        )}
        {(check.status === "error" || (check.status === "done" && check.data.error)) && (
          <span {...stylex.props(styles.statusRow)}>Could not check for updates</span>
        )}
        {check.status === "done" && !check.data.error && !check.data.updateAvailable && (
          <span {...stylex.props(styles.statusRow, styles.statusOk)}>
            <AppIcon name="done" size={13} />
            Up to date
          </span>
        )}
        {check.status === "done" && check.data.updateAvailable && check.data.latest && (
          <div {...stylex.props(styles.updateCard)}>
            <span {...stylex.props(styles.statusRow, styles.statusUpdate)}>
              <AppIcon name="download" size={13} />
              {check.data.latest} available
            </span>
            {updateCmd && (
              <button
                type="button"
                title={copyLabel(copied, "Copy command")}
                disabled={!canCopy}
                onClick={copyUpdateCmd}
                {...stylex.props(styles.cmdButton, canCopy && styles.cmdButtonActive, focus.ring)}
              >
                <code {...stylex.props(looks.truncate, styles.cmdCode)}>{updateCmd}</code>
                <span {...stylex.props(styles.cmdCopy, !canCopy && styles.cmdCopyOff)}>
                  <AppIcon name={copied ? "check" : "copy"} size={12} />
                </span>
              </button>
            )}
          </div>
        )}
      </div>

      <MenuDivider flush />

      <a
        href={projectUrl}
        target="_blank"
        rel="noreferrer"
        {...stylex.props(styles.repoLink, focus.ring)}
      >
        <span>{projectUrl.replace(/^https?:\/\//, "")}</span>
        <AppIcon name="external" size={12} />
      </a>
    </div>
  );
}

export interface SessionMenuHandle {
  /** Open the `⋯` menu popover programmatically (used by `#ui:` spotlight links). */
  openMenu: () => void;
}

export interface SessionMenuProps {
  ref?: Ref<SessionMenuHandle>;
  session?: TeamMenuSession & { title: string };
  onOpenSettings: () => void;
  onTerminate?: () => void;
  onDelete?: () => void;
}

export function SessionMenu({
  ref,
  session,
  onOpenSettings,
  onTerminate,
  onDelete,
}: SessionMenuProps) {
  const [view, setView] = useState<MenuView>("closed");
  const confirm = useConfirm();
  const [diagramFormat, setDiagramFormat] = useState<"svg" | "png">("svg");
  const [diagramTheme, setDiagramTheme] = useState<"light" | "dark">(() => currentAppearance());
  const [includeSteps, setIncludeSteps] = useState(false);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const formatLabelId = useId();
  const themeLabelId = useId();
  const stepsId = useId();
  const live = Boolean(session && !isStopped(session.status));
  const hasDestructive = session ? (live ? Boolean(onTerminate) : Boolean(onDelete)) : false;
  const closeView = useCallback(() => setView("closed"), []);

  useImperativeHandle(
    ref,
    () => ({
      openMenu() {
        confirm.close();
        setDiagramTheme(currentAppearance());
        setView("menu");
      },
    }),
    [confirm.close],
  );

  function toggle() {
    if (confirm.request) {
      confirm.close();
      return;
    }
    if (view !== "closed") {
      setView("closed");
    } else {
      setDiagramTheme(currentAppearance());
      setView("menu");
    }
  }

  function download() {
    if (!session) return;
    const params = new URLSearchParams({
      format: "markdown",
      diagramFormat,
      theme: diagramTheme,
      steps: includeSteps ? "1" : "0",
    });
    const url = `/api/sessions/${encodeURIComponent(session.id)}/export?${params.toString()}`;
    const link = document.createElement("a");
    link.href = url;
    link.download = "";
    document.body.appendChild(link);
    link.click();
    link.remove();
    setView("closed");
  }

  function openConfirm() {
    const anchor = triggerRef.current;
    setView("closed");
    if (!anchor || !session) return;
    if (live && onTerminate) {
      const agent = session.agentName ?? session.command;
      confirm.ask(terminateRequest(session.id, agent, anchor, onTerminate));
    } else if (!live && onDelete) {
      confirm.ask(deleteRequest(session.id, session.title, anchor, onDelete));
    }
  }

  function openSettings() {
    setView("closed");
    onOpenSettings();
  }

  const anchor = triggerRef.current;

  return (
    <>
      <IconButton
        icon="more"
        ref={triggerRef}
        data-ui-spot="session-action"
        label="More"
        expanded={view !== "closed" || confirm.request !== null}
        aria-haspopup="menu"
        onClick={toggle}
        iconSize={16}
      />

      {view === "menu" && anchor && (
        <Menu anchor={anchor} onClose={closeView} label="More" className="session-menu">
          <div {...stylex.props(styles.menuList)}>
            {session && (
              <MenuItem
                icon="download"
                data-ui-spot="export-markdown"
                opensPage
                onSelect={() => setView("export")}
              >
                Export Markdown…
              </MenuItem>
            )}
            {session && live && !session.team && (
              <MenuItem
                icon="team"
                data-ui-spot="add-to-team"
                opensPage
                onSelect={() => setView("team")}
              >
                Add to team…
              </MenuItem>
            )}
            <MenuItem icon="preferences" data-ui-spot="settings-button" onSelect={openSettings}>
              Settings
            </MenuItem>
            <MenuItem
              icon="note"
              data-ui-spot="about-button"
              opensPage
              onSelect={() => setView("about")}
            >
              About BotDepot…
            </MenuItem>
            {session && hasDestructive && (
              <>
                <MenuDivider />
                <MenuItem
                  icon={live ? "terminate" : "trash"}
                  tone="danger"
                  data-ui-spot="session-terminate"
                  onSelect={openConfirm}
                >
                  {live ? "Terminate agent…" : "Delete session…"}
                </MenuItem>
              </>
            )}
          </div>
        </Menu>
      )}

      {view === "export" && session && anchor && (
        <Popover
          anchor={anchor}
          onClose={closeView}
          label="Export Markdown"
          className="export-popover"
          width={296}
        >
          <div {...stylex.props(styles.subBody)}>
            <div {...stylex.props(styles.subHeader)}>
              <IconButton
                icon="previous"
                label="Back"
                onClick={() => setView("menu")}
                style={styles.back}
              />
              <span {...stylex.props(looks.caps)}>Export Markdown</span>
            </div>
            <div {...stylex.props(styles.optionsCard)}>
              <div {...stylex.props(styles.row)}>
                <span id={formatLabelId} {...stylex.props(styles.label)}>
                  Diagrams
                </span>
                <SegmentedControl
                  value={diagramFormat}
                  options={FORMAT_OPTIONS}
                  labelledBy={formatLabelId}
                  onChange={setDiagramFormat}
                />
              </div>
              <div {...stylex.props(styles.row)}>
                <span id={themeLabelId} {...stylex.props(styles.label)}>
                  Theme
                </span>
                <SegmentedControl
                  value={diagramTheme}
                  options={THEME_OPTIONS}
                  labelledBy={themeLabelId}
                  onChange={setDiagramTheme}
                />
              </div>
              <MenuDivider flush />
              <label htmlFor={stepsId} {...stylex.props(styles.checkboxRow)}>
                <Checkbox id={stepsId} checked={includeSteps} onChange={setIncludeSteps} />
                <span>Include work steps</span>
              </label>
            </div>
            <div {...stylex.props(styles.actions)}>
              <Button variant="ghost" size="small" onClick={closeView}>
                Cancel
              </Button>
              <Button variant="primary" size="small" onClick={download}>
                <AppIcon name="download" size={14} />
                Download
              </Button>
            </div>
          </div>
        </Popover>
      )}

      {view === "team" && session && anchor && (
        <AddToTeam
          session={session}
          anchor={anchor}
          onBack={() => setView("menu")}
          onAdded={closeView}
          onClose={closeView}
        />
      )}

      {view === "about" && anchor && (
        <Popover
          anchor={anchor}
          onClose={closeView}
          label="About BotDepot"
          className="about-popover"
          width={296}
        >
          <AboutBody onBack={() => setView("menu")} />
        </Popover>
      )}

      {confirm.popover}
    </>
  );
}

const styles = stylex.create({
  menuList: {
    display: "flex",
    flexDirection: "column",
    gap: 2,
  },
  subBody: {
    display: "flex",
    flexDirection: "column",
    gap: space.sm,
  },
  subHeader: {
    display: "flex",
    alignItems: "center",
    gap: space.xs,
    marginBlockEnd: space.xs,
  },
  /** Puts the icon, and not the button's edge, in line with the content below. */
  back: {
    marginInlineStart: -7,
  },
  aboutBrand: {
    display: "flex",
    alignItems: "center",
    gap: space.sm,
    paddingBlock: space.xs,
  },
  logoBadge: {
    display: "inline-flex",
    alignItems: "center",
    justifyContent: "center",
    width: 34,
    height: 34,
    borderRadius: radius.md,
    backgroundColor: theme.surface,
    borderWidth: 1,
    borderStyle: "solid",
    borderColor: theme.border,
    color: theme.text,
    flexShrink: 0,
  },
  aboutMeta: {
    display: "flex",
    flexDirection: "column",
    gap: 2,
    minWidth: 0,
  },
  aboutName: {
    fontSize: fontSize.sm,
    fontWeight: fontWeight.semibold,
    color: theme.text,
    lineHeight: lineHeight.tight,
  },
  aboutVersion: {
    fontSize: fontSize.xs,
    fontFamily: theme.mono,
    color: theme.textMuted,
    lineHeight: lineHeight.tight,
  },
  updateSection: {
    fontSize: fontSize.xs,
    color: theme.textMuted,
    lineHeight: lineHeight.normal,
  },
  statusRow: {
    display: "inline-flex",
    alignItems: "center",
    gap: space.xs,
  },
  statusOk: {
    color: theme.success,
  },
  statusUpdate: {
    color: theme.accent,
    fontWeight: fontWeight.medium,
  },
  spinner: {
    display: "inline-flex",
  },
  updateCard: {
    display: "flex",
    flexDirection: "column",
    gap: space.xs,
    paddingBlock: space.sm,
    paddingInline: space.sm,
    borderRadius: radius.md,
    backgroundColor: theme.surface,
    borderWidth: 1,
    borderStyle: "solid",
    borderColor: theme.border,
  },
  cmdButton: {
    display: "flex",
    alignItems: "center",
    justifyContent: "space-between",
    gap: space.xs,
    width: "100%",
    paddingBlock: space.xs,
    paddingInline: space.xs,
    borderWidth: 0,
    borderRadius: radius.sm,
    backgroundColor: theme.surfaceRaised,
    color: theme.textBody,
    textAlign: "left",
  },
  /** Hover and pointer only when the command can be copied: StyleX puts `:hover` after `:disabled`. */
  cmdButtonActive: {
    backgroundColor: { default: theme.surfaceRaised, ":hover": theme.surfaceHover },
    color: { default: theme.textBody, ":hover": theme.text },
    cursor: "pointer",
  },
  cmdCode: {
    fontFamily: theme.mono,
    fontSize: fontSize.xs,
  },
  cmdCopy: {
    display: "inline-flex",
    color: theme.textMuted,
    flexShrink: 0,
  },
  /** The copy icon of a command the page cannot copy; the command stays readable. */
  cmdCopyOff: {
    opacity: 0.45,
  },
  repoLink: {
    display: "flex",
    alignItems: "center",
    justifyContent: "space-between",
    gap: space.sm,
    paddingBlock: space.xs,
    paddingInline: space.sm,
    marginInline: `calc(-1 * ${space.sm})`,
    marginBlockEnd: `calc(-1 * ${space.xs})`,
    borderRadius: radius.sm,
    backgroundColor: { default: "transparent", ":hover": theme.surfaceHover },
    color: { default: theme.textMuted, ":hover": theme.text },
    fontSize: fontSize.xs,
    lineHeight: lineHeight.normal,
    textDecoration: "none",
  },
  optionsCard: {
    display: "flex",
    flexDirection: "column",
    gap: space.sm,
    paddingBlock: space.sm,
    paddingInline: space.sm,
    borderRadius: radius.md,
    backgroundColor: theme.surface,
    borderWidth: 1,
    borderStyle: "solid",
    borderColor: theme.border,
  },
  row: {
    display: "flex",
    alignItems: "center",
    justifyContent: "space-between",
    gap: space.sm,
  },
  label: {
    fontSize: fontSize.sm,
    color: theme.textBody,
  },
  checkboxRow: {
    display: "flex",
    alignItems: "center",
    gap: space.sm,
    fontSize: fontSize.sm,
    color: theme.textBody,
    cursor: "pointer",
    userSelect: "none",
  },
  actions: {
    display: "flex",
    justifyContent: "flex-end",
    gap: space.sm,
    marginBlockStart: space.xs,
  },
});
