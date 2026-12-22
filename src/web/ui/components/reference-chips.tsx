/** Clickable reference chips for attached diagram elements, chat quotes, and file lines, used in Composer and sent bubbles. */

import * as stylex from "@stylexjs/stylex";
import type { PromptReference } from "../../../protocol/ws-ui.ts";
import { AppIcon } from "../../base/controls/app-icon.tsx";
import { looks } from "../../base/controls/looks.ts";
import { focus } from "../../base/style/focus.ts";
import { styled } from "../../base/style/styled.ts";
import { fontSize, radius, space, theme } from "../../base/style/theme.stylex.ts";
import { referenceKey, usePromptReferences } from "../../data/prompt-references.ts";

export interface ReferenceChipsProps {
  references: PromptReference[];
  /** When set, each chip shows a remove button (composer mode) that passes its `referenceKey`. */
  onRemove?: (key: string) => void;
  /** Compact styling inside sent user message bubbles. */
  inBubble?: boolean;
}

/**
 * `server.ts:42-57`, or `server.ts:42` for one line; with columns `server.ts:42:5-20`, or
 * `server.ts:42:5-44:3` across lines. A file at a git revision shows it, as `server.ts@main:42`.
 */
function linesLabel(ref: Extract<PromptReference, { kind: "lines" }>): string {
  const base = ref.path.slice(ref.path.lastIndexOf("/") + 1);
  const name = ref.rev ? `${base}@${shortRev(ref.rev)}` : base;
  const { startLine, endLine, startColumn, endColumn } = ref;
  if (startColumn !== undefined && endColumn !== undefined) {
    return startLine === endLine
      ? `${name}:${startLine}:${startColumn}-${endColumn}`
      : `${name}:${startLine}:${startColumn}-${endLine}:${endColumn}`;
  }
  return startLine === endLine ? `${name}:${startLine}` : `${name}:${startLine}-${endLine}`;
}

const chipIcons = { quote: "quote", lines: "fileCode", diagram: "shapes" } as const;

function chipLabel(ref: PromptReference): string {
  if (ref.kind === "lines") return linesLabel(ref);
  if (ref.kind === "diagram") {
    return ref.elementId === undefined ? ref.diagramId : `${ref.diagramId} › ${ref.label}`;
  }
  if (ref.wholeReply && ref.author) {
    // The author carries the agent in parentheses for the prompt; the chip needs only the sender.
    return `${ref.author.replace(/ \(.*\)$/, "")}'s reply`;
  }
  const singleLine = ref.text.replace(/\s+/g, " ").trim();
  const preview = singleLine.length > 48 ? `${singleLine.slice(0, 48)}…` : singleLine;
  return `“${preview}”`;
}

/** A revision for a chip: a full SHA cut to 7 characters, other names as they are. */
function shortRev(rev: string): string {
  return /^[0-9a-f]{40}$/i.test(rev) ? rev.slice(0, 7) : rev;
}

function chipTitle(ref: PromptReference): string {
  if (ref.kind === "lines") {
    const { startLine, endLine, startColumn, endColumn } = ref;
    const file = ref.rev ? `${ref.path}?rev=${ref.rev}` : ref.path;
    return startColumn !== undefined && endColumn !== undefined
      ? `${file}#L${startLine}C${startColumn}-L${endLine}C${endColumn}`
      : `${file}#L${startLine}-L${endLine}`;
  }
  if (ref.kind === "diagram") {
    return `diagram:${ref.diagramId}${ref.elementId === undefined ? "" : `#${ref.elementId}`}`;
  }
  return ref.text;
}

export function ReferenceChips({ references, onRemove, inBubble = false }: ReferenceChipsProps) {
  const ctx = usePromptReferences();
  if (references.length === 0) return null;

  return (
    <div {...styled("reference-chips", styles.list, inBubble && styles.listInBubble)}>
      {references.map((ref) => {
        const label = chipLabel(ref);
        const title = chipTitle(ref);
        const key = referenceKey(ref);
        return (
          <div key={key} {...stylex.props(styles.item)}>
            <button
              type="button"
              title={title}
              onClick={() => ctx?.jumpToReference(ref)}
              {...stylex.props(
                styles.chip,
                inBubble && styles.chipInBubble,
                onRemove && styles.chipRemovable,
                focus.ring,
              )}
            >
              <AppIcon name={chipIcons[ref.kind]} size={13} />
              <span {...stylex.props(looks.truncate)}>{label}</span>
            </button>
            {onRemove && (
              <button
                type="button"
                aria-label={`Remove reference ${label}`}
                title="Remove reference"
                onClick={() => onRemove(key)}
                {...stylex.props(styles.remove, focus.ring)}
              >
                <AppIcon name="close" size={12} />
              </button>
            )}
          </div>
        );
      })}
    </div>
  );
}

const styles = stylex.create({
  list: {
    display: "flex",
    flexWrap: "wrap",
    alignItems: "center",
    gap: space.xs,
  },
  listInBubble: {
    marginBottom: space.xxs,
  },
  item: {
    position: "relative",
    display: "inline-flex",
    alignItems: "center",
    maxWidth: "100%",
  },
  chip: {
    display: "inline-flex",
    alignItems: "center",
    gap: space.xs,
    height: 28,
    maxWidth: 260,
    paddingBlock: 0,
    paddingInline: space.sm,
    borderRadius: radius.md,
    borderWidth: 1,
    borderStyle: "solid",
    borderColor: { default: theme.border, ":hover": theme.borderStrong },
    backgroundColor: { default: theme.surfaceRaised, ":hover": theme.surfaceHover },
    color: { default: theme.textBody, ":hover": theme.text },
    fontFamily: "inherit",
    fontSize: fontSize.xs,
    cursor: "pointer",
  },
  chipInBubble: {
    height: 24,
    backgroundColor: { default: theme.surface, ":hover": theme.surfaceHover },
  },
  chipRemovable: {
    paddingInlineEnd: space.xl,
  },
  remove: {
    position: "absolute",
    top: -5,
    right: -5,
    display: "inline-flex",
    alignItems: "center",
    justifyContent: "center",
    width: 18,
    height: 18,
    padding: 0,
    borderWidth: 1,
    borderStyle: "solid",
    borderColor: theme.borderControl,
    borderRadius: radius.full,
    backgroundColor: theme.surface,
    color: { default: theme.textMuted, ":hover": theme.text },
    cursor: "pointer",
  },
});
