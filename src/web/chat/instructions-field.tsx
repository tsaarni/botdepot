/**
 * `InstructionsField`, the settings row for the agent instructions: BotDepot's own text, read-only
 * and folded to a preview, joined to a field for the user's additions sent after it.
 */
import * as stylex from "@stylexjs/stylex";
import { useState } from "react";
import { AppIcon } from "../controls/app-icon.tsx";
import { Button } from "../controls/button.tsx";
import { focus } from "../style/focus.ts";
import { styled } from "../style/styled.ts";
import {
  fontSize,
  fontWeight,
  letterSpacing,
  lineHeight,
  radius,
  sizes,
  space,
  theme,
} from "../style/theme.stylex.ts";
import { SettingsField } from "./settings-field.tsx";

export interface InstructionsFieldProps {
  /** BotDepot's instructions for the chosen tool channel. */
  builtin: string;
  additions: string;
  onChange: (additions: string) => void;
}

export function InstructionsField({ builtin, additions, onChange }: InstructionsFieldProps) {
  const [expanded, setExpanded] = useState(false);
  return (
    <SettingsField
      label="Agent instructions"
      description="BotDepot's instructions come first. Your additions follow them in each new session."
      layout="wide"
      control={(ids) => {
        const builtinId = `${ids.control}-builtin`;
        const additionsLabel = `${ids.control}-additions`;
        return (
          <div {...styled("instructions-editor", styles.editor)}>
            <div {...stylex.props(styles.bar)}>
              <span {...stylex.props(styles.heading)}>
                <AppIcon name="locked" />
                BotDepot
              </span>
              <Button
                variant="ghost"
                size="small"
                aria-expanded={expanded}
                aria-controls={builtinId}
                onClick={() => setExpanded(!expanded)}
              >
                <AppIcon name={expanded ? "collapseAll" : "expandAll"} />
                {expanded ? "Show less" : "Show all"}
              </Button>
            </div>
            <pre
              id={builtinId}
              // Scrolls when expanded, so it takes keyboard focus to scroll by keys.
              tabIndex={expanded ? 0 : undefined}
              {...stylex.props(
                styles.builtin,
                focus.ring,
                styles.insetRing,
                expanded ? styles.expanded : styles.folded,
              )}
            >
              {builtin}
            </pre>
            <div {...stylex.props(styles.bar, styles.divider)}>
              <span id={additionsLabel} {...stylex.props(styles.heading)}>
                <AppIcon name="edit" />
                Your additions
              </span>
            </div>
            <textarea
              id={ids.control}
              aria-labelledby={`${ids.label} ${additionsLabel}`}
              aria-describedby={ids.description}
              value={additions}
              placeholder="For example: Keep diagrams small. Answer in British English."
              spellCheck={false}
              rows={Math.max(3, additions.split("\n").length)}
              onChange={(e) => onChange(e.target.value)}
              {...stylex.props(styles.additions, focus.ring, styles.insetRing)}
            />
          </div>
        );
      }}
    />
  );
}

const styles = stylex.create({
  /** One box for both parts; it takes the accent edge while focus is inside it. */
  editor: {
    display: "flex",
    flexDirection: "column",
    overflowX: "hidden",
    overflowY: "hidden",
    borderWidth: 1,
    borderStyle: "solid",
    borderColor: { default: theme.borderControl, ":focus-within": theme.accent },
    borderRadius: radius.md,
    backgroundColor: theme.canvas,
  },
  bar: {
    display: "flex",
    alignItems: "center",
    justifyContent: "space-between",
    gap: space.sm,
    minHeight: sizes.controlSmall,
    paddingBlock: space.xxs,
    paddingInlineStart: space.md,
    paddingInlineEnd: space.xxs,
    backgroundColor: theme.surface,
  },
  divider: {
    borderTopWidth: 1,
    borderTopStyle: "solid",
    borderTopColor: theme.border,
  },
  heading: {
    display: "inline-flex",
    alignItems: "center",
    gap: space.xs,
    color: theme.textMuted,
    fontSize: fontSize.xs,
    fontWeight: fontWeight.semibold,
    letterSpacing: letterSpacing.caps,
    textTransform: "uppercase",
  },
  builtin: {
    margin: 0,
    paddingBlock: space.sm,
    paddingInline: space.md,
    backgroundColor: theme.surface,
    color: theme.textMuted,
    fontFamily: theme.mono,
    fontSize: fontSize.xs,
    lineHeight: lineHeight.normal,
    whiteSpace: "pre-wrap",
    overflowWrap: "anywhere",
  },
  /** About six lines, fading out to show there is more. */
  folded: {
    maxHeight: "9em",
    overflowY: "hidden",
    maskImage: "linear-gradient(to bottom, black 55%, transparent)",
  },
  expanded: {
    maxHeight: sizes.outputMaxHeight,
    overflowY: "auto",
  },
  additions: {
    boxSizing: "border-box",
    width: "100%",
    margin: 0,
    paddingBlock: space.sm,
    paddingInline: space.md,
    borderWidth: 0,
    backgroundColor: "transparent",
    color: theme.text,
    fontFamily: theme.mono,
    fontSize: fontSize.sm,
    lineHeight: lineHeight.normal,
    resize: "vertical",
  },
  /** The box clips its children, so their focus rings sit inside their edges. */
  insetRing: {
    outlineOffset: -2,
  },
});
