/** Compact `⋯` menu in the top bar: Export Markdown, Settings, About BotDepot, and Terminate/Delete confirmation. */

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
import { AppIcon } from "../../base/controls/app-icon.tsx";
import { Button } from "../../base/controls/button.tsx";
import { Checkbox } from "../../base/controls/checkbox.tsx";
import { looks } from "../../base/controls/looks.ts";
import { MenuDivider, MenuItem } from "../../base/controls/menu-item.tsx";
import { Popover } from "../../base/controls/popover.tsx";
import { Segmented } from "../../base/controls/segmented.tsx";
import { useConfirm } from "../../base/controls/use-confirm.tsx";
import { canCopy, copyLabel, useCopy } from "../../base/controls/use-copy.ts";
import { focus } from "../../base/style/focus.ts";
import {
  fontSize,
  fontWeight,
  lineHeight,
  radius,
  space,
  theme,
} from "../../base/style/theme.stylex.ts";
import { deleteRequest, terminateRequest } from "../../ui/components/session-actions.tsx";
import { LogoMark } from "./logo-mark.tsx";
import { checkLatestVersion, type VersionCheckResult } from "./version-check.ts";

const FORMAT_CHOICES = [
  { value: "svg", name: "SVG" },
  { value: "png", name: "PNG" },
] as const;

const THEME_CHOICES = [
  { value: "light", name: "Light" },
  { value: "dark", name: "Dark" },
] as const;

type MenuView = "closed" | "menu" | "export" | "about";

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
        <button
          type="button"
          aria-label="Back"
          onClick={onBack}
          {...stylex.props(styles.backButton, focus.ring)}
        >
          <AppIcon name="previous" size={14} />
        </button>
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

export interface SessionMenuSession {
  id: string;
  title: string;
  agentLabel: string;
  live: boolean;
}

export interface SessionMenuHandle {
  /** Open the `⋯` menu popover programmatically (used by `#ui:` spotlight links). */
  openMenu: () => void;
}

export interface SessionMenuProps {
  ref?: Ref<SessionMenuHandle>;
  session?: SessionMenuSession;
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
  const hasDestructive = session
    ? session.live
      ? Boolean(onTerminate)
      : Boolean(onDelete)
    : false;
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
    if (session.live && onTerminate) {
      confirm.ask(terminateRequest(session.id, session.agentLabel, anchor, onTerminate));
    } else if (!session.live && onDelete) {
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
      <Button
        ref={triggerRef}
        variant="icon"
        size="small"
        data-ui-spot="session-action"
        aria-label="More"
        aria-expanded={view !== "closed" || confirm.request !== null}
        aria-haspopup="menu"
        title="More"
        onClick={toggle}
      >
        <AppIcon name="more" size={16} />
      </Button>

      {view === "menu" && anchor && (
        <Popover
          anchor={anchor}
          onClose={closeView}
          role="menu"
          ariaLabel="More"
          className="session-menu"
          compact
        >
          <div {...stylex.props(styles.menuList)}>
            {session && (
              <MenuItem
                icon="download"
                data-ui-spot="export-markdown"
                opensPage
                onClick={() => setView("export")}
              >
                Export Markdown…
              </MenuItem>
            )}
            <MenuItem icon="preferences" data-ui-spot="settings-button" onClick={openSettings}>
              Settings
            </MenuItem>
            <MenuItem
              icon="note"
              data-ui-spot="about-button"
              opensPage
              onClick={() => setView("about")}
            >
              About BotDepot…
            </MenuItem>
            {session && hasDestructive && (
              <>
                <MenuDivider />
                <MenuItem
                  icon={session.live ? "terminate" : "trash"}
                  tone="danger"
                  data-ui-spot="session-terminate"
                  onClick={openConfirm}
                >
                  {session.live ? "Terminate agent…" : "Delete session…"}
                </MenuItem>
              </>
            )}
          </div>
        </Popover>
      )}

      {view === "export" && session && anchor && (
        <Popover
          anchor={anchor}
          onClose={closeView}
          role="dialog"
          ariaLabel="Export Markdown"
          className="export-popover"
          width={296}
        >
          <div {...stylex.props(styles.subBody)}>
            <div {...stylex.props(styles.subHeader)}>
              <button
                type="button"
                aria-label="Back"
                onClick={() => setView("menu")}
                {...stylex.props(styles.backButton, focus.ring)}
              >
                <AppIcon name="previous" size={14} />
              </button>
              <span {...stylex.props(looks.caps)}>Export Markdown</span>
            </div>
            <div {...stylex.props(styles.optionsCard)}>
              <div {...stylex.props(styles.row)}>
                <span id={formatLabelId} {...stylex.props(styles.label)}>
                  Diagrams
                </span>
                <Segmented
                  value={diagramFormat}
                  choices={FORMAT_CHOICES}
                  labelledBy={formatLabelId}
                  onPick={(v) => setDiagramFormat(v === "png" ? "png" : "svg")}
                />
              </div>
              <div {...stylex.props(styles.row)}>
                <span id={themeLabelId} {...stylex.props(styles.label)}>
                  Theme
                </span>
                <Segmented
                  value={diagramTheme}
                  choices={THEME_CHOICES}
                  labelledBy={themeLabelId}
                  onPick={(v) => setDiagramTheme(v === "dark" ? "dark" : "light")}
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

      {view === "about" && anchor && (
        <Popover
          anchor={anchor}
          onClose={closeView}
          role="dialog"
          ariaLabel="About BotDepot"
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
  backButton: {
    display: "inline-flex",
    alignItems: "center",
    justifyContent: "center",
    width: 22,
    height: 22,
    marginInlineStart: -4,
    padding: 0,
    borderWidth: 0,
    borderRadius: radius.sm,
    backgroundColor: { default: "transparent", ":hover": theme.surfaceHover },
    color: { default: theme.textMuted, ":hover": theme.text },
    cursor: "pointer",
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
