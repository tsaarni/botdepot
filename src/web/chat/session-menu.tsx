/** Compact `⋯` session menu in the top bar: Export Markdown and Quit/Delete confirmation, built on `Popover`. */
import * as stylex from "@stylexjs/stylex";
import { useCallback, useId, useRef, useState } from "react";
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

const FORMAT_CHOICES = [
  { value: "svg", name: "SVG" },
  { value: "png", name: "PNG" },
] as const;

const THEME_CHOICES = [
  { value: "light", name: "Light" },
  { value: "dark", name: "Dark" },
] as const;

type MenuView = "closed" | "menu" | "export";

function currentAppearance(): "light" | "dark" {
  return document.documentElement.dataset.appearance === "dark" ? "dark" : "light";
}

export interface SessionMenuProps {
  sessionId: string;
  sessionTitle: string;
  agentLabel: string;
  live: boolean;
  onTerminate?: () => void;
  onDelete?: () => void;
}

export function SessionMenu({
  sessionId,
  sessionTitle,
  agentLabel,
  live,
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
  const hasDestructive = live ? Boolean(onTerminate) : Boolean(onDelete);
  const closeView = useCallback(() => setView("closed"), []);
  const closeConfirm = useCallback(() => setConfirm(null), []);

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
    const params = new URLSearchParams({
      format: "markdown",
      diagramFormat,
      theme: diagramTheme,
      steps: includeSteps ? "1" : "0",
    });
    const url = `/api/sessions/${encodeURIComponent(sessionId)}/export?${params.toString()}`;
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
    if (!anchor) return;
    if (live && onTerminate) {
      setConfirm({
        key: `${sessionId}-quit`,
        anchor,
        title: `Quit ${agentLabel}?`,
        body: "Keeps the transcript, so you can continue later.",
        confirmLabel: "Quit",
        onConfirm: onTerminate,
      });
    } else if (!live && onDelete) {
      setConfirm({
        key: `${sessionId}-delete`,
        anchor,
        title: `Delete “${sessionTitle}”?`,
        body: "Removes its transcript and artifacts. This cannot be undone.",
        confirmLabel: "Delete",
        onConfirm: onDelete,
      });
    }
  }

  const anchor = triggerRef.current;

  return (
    <>
      <Button
        ref={triggerRef}
        variant="icon"
        size="small"
        data-ui-spot="session-action"
        aria-label="Session actions"
        aria-expanded={view !== "closed" || confirm !== null}
        aria-haspopup="menu"
        title="Session actions"
        onClick={toggle}
      >
        <AppIcon name="more" size={16} />
      </Button>

      {view === "menu" && anchor && (
        <Popover
          anchor={anchor}
          onClose={closeView}
          role="menu"
          ariaLabel="Session actions"
          className="session-menu"
          compact
        >
          <div {...stylex.props(styles.menuList)}>
            <button
              type="button"
              role="menuitem"
              onClick={() => setView("export")}
              {...stylex.props(styles.item, focus.ring)}
            >
              <span {...stylex.props(styles.itemLeft)}>
                <AppIcon name="download" size={14} />
                Export Markdown…
              </span>
              <AppIcon name="next" size={14} />
            </button>
            {hasDestructive && (
              <>
                <hr {...stylex.props(styles.divider)} />
                <button
                  type="button"
                  role="menuitem"
                  onClick={openConfirm}
                  {...stylex.props(styles.item, styles.itemDanger, focus.ring)}
                >
                  <span {...stylex.props(styles.itemLeft)}>
                    <AppIcon name={live ? "terminate" : "trash"} size={14} />
                    {live ? "Quit agent…" : "Delete session…"}
                  </span>
                </button>
              </>
            )}
          </div>
        </Popover>
      )}

      {view === "export" && anchor && (
        <Popover
          anchor={anchor}
          onClose={closeView}
          role="dialog"
          ariaLabel="Export Markdown"
          className="export-popover"
          width={264}
        >
          <div {...stylex.props(styles.exportBody)}>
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
            <label {...stylex.props(styles.checkboxRow)}>
              <input
                type="checkbox"
                checked={includeSteps}
                onChange={(e) => setIncludeSteps(e.target.checked)}
                {...stylex.props(styles.checkbox, focus.ring)}
              />
              <span>Include work steps</span>
            </label>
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

      {confirm && <ConfirmPopover request={confirm} onClose={closeConfirm} />}
    </>
  );
}

const styles = stylex.create({
  menuList: {
    display: "flex",
    flexDirection: "column",
    gap: 2,
  },
  exportBody: {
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
    gap: space.xs,
    fontSize: fontSize.sm,
    color: theme.textBody,
    cursor: "pointer",
    userSelect: "none",
    paddingBlock: space.xs,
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
