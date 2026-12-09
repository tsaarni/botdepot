/** Compact `⋯` menu in the top bar: Export Markdown, Settings, About BotDepot, and Quit/Delete confirmation. */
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
import { packageVersion, projectUrl } from "../../shared/cli-command.ts";
import { AppIcon } from "../controls/app-icon.tsx";
import { Button } from "../controls/button.tsx";
import { ConfirmPopover, type ConfirmRequest } from "../controls/confirm-popover.tsx";
import { Popover } from "../controls/popover.tsx";
import { Segmented } from "../controls/segmented.tsx";
import { focus } from "../style/focus.ts";
import {
  fontSize,
  fontWeight,
  letterSpacing,
  lineHeight,
  radius,
  space,
  theme,
} from "../style/theme.stylex.ts";
import { checkLatestVersion, type VersionCheckResult } from "../version-check.ts";
import { LogoMark } from "./logo-mark.tsx";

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
  const [copied, setCopied] = useState(false);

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
    navigator.clipboard.writeText(updateCmd).then(() => {
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1500);
    });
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
        <span {...stylex.props(styles.heading)}>About</span>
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
            <span {...stylex.props(styles.spinner)}>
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
                title={copied ? "Copied" : "Copy command"}
                onClick={copyUpdateCmd}
                {...stylex.props(styles.cmdButton, focus.ring)}
              >
                <code {...stylex.props(styles.cmdCode)}>{updateCmd}</code>
                <span {...stylex.props(styles.cmdCopy)}>
                  <AppIcon name={copied ? "check" : "copy"} size={12} />
                </span>
              </button>
            )}
          </div>
        )}
      </div>

      <hr {...stylex.props(styles.aboutDivider)} />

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
  const [confirm, setConfirm] = useState<ConfirmRequest | null>(null);
  const [diagramFormat, setDiagramFormat] = useState<"svg" | "png">("svg");
  const [diagramTheme, setDiagramTheme] = useState<"light" | "dark">(() => currentAppearance());
  const [includeSteps, setIncludeSteps] = useState(false);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const formatLabelId = useId();
  const themeLabelId = useId();
  const hasDestructive = session
    ? session.live
      ? Boolean(onTerminate)
      : Boolean(onDelete)
    : false;
  const closeView = useCallback(() => setView("closed"), []);
  const closeConfirm = useCallback(() => setConfirm(null), []);

  useImperativeHandle(
    ref,
    () => ({
      openMenu() {
        setConfirm(null);
        setDiagramTheme(currentAppearance());
        setView("menu");
      },
    }),
    [],
  );

  function toggle() {
    if (confirm) {
      setConfirm(null);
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
      setConfirm({
        key: `${session.id}-quit`,
        anchor,
        title: `Quit ${session.agentLabel}?`,
        body: "Keeps the transcript, so you can continue later.",
        confirmLabel: "Quit",
        onConfirm: onTerminate,
      });
    } else if (!session.live && onDelete) {
      setConfirm({
        key: `${session.id}-delete`,
        anchor,
        title: `Delete “${session.title}”?`,
        body: "Removes its transcript and artifacts. This cannot be undone.",
        confirmLabel: "Delete",
        onConfirm: onDelete,
      });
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
        aria-expanded={view !== "closed" || confirm !== null}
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
              <button
                type="button"
                role="menuitem"
                data-ui-spot="export-markdown"
                onClick={() => setView("export")}
                {...stylex.props(styles.item, focus.ring)}
              >
                <span {...stylex.props(styles.itemLeft)}>
                  <AppIcon name="download" size={14} />
                  Export Markdown…
                </span>
                <AppIcon name="next" size={14} />
              </button>
            )}
            <button
              type="button"
              role="menuitem"
              data-ui-spot="settings-button"
              onClick={openSettings}
              {...stylex.props(styles.item, focus.ring)}
            >
              <span {...stylex.props(styles.itemLeft)}>
                <AppIcon name="preferences" size={14} />
                Settings
              </span>
            </button>
            <button
              type="button"
              role="menuitem"
              data-ui-spot="about-button"
              onClick={() => setView("about")}
              {...stylex.props(styles.item, focus.ring)}
            >
              <span {...stylex.props(styles.itemLeft)}>
                <AppIcon name="note" size={14} />
                About BotDepot…
              </span>
              <AppIcon name="next" size={14} />
            </button>
            {session && hasDestructive && (
              <>
                <hr {...stylex.props(styles.divider)} />
                <button
                  type="button"
                  role="menuitem"
                  data-ui-spot="session-terminate"
                  onClick={openConfirm}
                  {...stylex.props(styles.item, styles.itemDanger, focus.ring)}
                >
                  <span {...stylex.props(styles.itemLeft)}>
                    <AppIcon name={session.live ? "terminate" : "trash"} size={14} />
                    {session.live ? "Quit agent…" : "Delete session…"}
                  </span>
                </button>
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
              <span {...stylex.props(styles.heading)}>Export Markdown</span>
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
              <hr {...stylex.props(styles.aboutDivider)} />
              <label {...stylex.props(styles.checkboxRow)}>
                <input
                  type="checkbox"
                  checked={includeSteps}
                  onChange={(e) => setIncludeSteps(e.target.checked)}
                  {...stylex.props(styles.checkbox, focus.ring)}
                />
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

      {confirm && <ConfirmPopover request={confirm} onClose={closeConfirm} />}
    </>
  );
}

const spin = stylex.keyframes({
  from: { transform: "rotate(0deg)" },
  to: { transform: "rotate(360deg)" },
});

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
  item: {
    display: "flex",
    alignItems: "center",
    justifyContent: "space-between",
    gap: space.sm,
    width: "100%",
    paddingBlock: space.xs,
    paddingInline: space.sm,
    borderWidth: 0,
    borderRadius: radius.sm,
    backgroundColor: { default: "transparent", ":hover": theme.surfaceHover },
    color: { default: theme.textBody, ":hover": theme.text },
    fontFamily: "inherit",
    fontSize: fontSize.sm,
    lineHeight: lineHeight.normal,
    whiteSpace: "nowrap",
    cursor: "pointer",
    textAlign: "left",
  },
  itemDanger: {
    color: { default: theme.error, ":hover": theme.error },
  },
  itemLeft: {
    display: "inline-flex",
    alignItems: "center",
    gap: space.sm,
  },
  divider: {
    height: 1,
    borderWidth: 0,
    backgroundColor: theme.border,
    marginBlock: space.xs,
    marginInline: space.xs,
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
  heading: {
    fontSize: fontSize.xs,
    fontWeight: fontWeight.semibold,
    letterSpacing: letterSpacing.caps,
    textTransform: "uppercase",
    color: theme.textMuted,
    lineHeight: lineHeight.tight,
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
    animationName: spin,
    animationDuration: "1s",
    animationTimingFunction: "linear",
    animationIterationCount: "infinite",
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
    backgroundColor: { default: theme.surfaceRaised, ":hover": theme.surfaceHover },
    color: { default: theme.textBody, ":hover": theme.text },
    cursor: "pointer",
    textAlign: "left",
  },
  cmdCode: {
    fontFamily: theme.mono,
    fontSize: fontSize.xs,
    whiteSpace: "nowrap",
    overflow: "hidden",
    textOverflow: "ellipsis",
  },
  cmdCopy: {
    display: "inline-flex",
    color: theme.textMuted,
    flexShrink: 0,
  },
  aboutDivider: {
    height: 1,
    borderWidth: 0,
    backgroundColor: theme.border,
    marginBlock: 0,
    marginInline: 0,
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
  checkbox: {
    margin: 0,
    cursor: "pointer",
  },
  actions: {
    display: "flex",
    justifyContent: "flex-end",
    gap: space.sm,
    marginBlockStart: space.xs,
  },
});
