/** The frame code excerpts, diffs, and fenced code blocks share: a bordered card under a header row. */
import * as stylex from "@stylexjs/stylex";
import type { ReactNode } from "react";
import { AppIcon } from "../../base/controls/app-icon.tsx";
import { looks } from "../../base/controls/looks.ts";
import { focus } from "../../base/style/focus.ts";
import { fontSize, radius, space, theme } from "../../base/style/theme.stylex.ts";

/** The file path in a card's header, followed by `children` such as a line range; opens it with `onOpen`. */
export function CodeCardPath({
  path,
  title,
  onOpen,
  children,
}: {
  path: string;
  title: string;
  onOpen?: () => void;
  children?: ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onOpen}
      disabled={!onOpen}
      title={title}
      {...stylex.props(codeCard.path, focus.ring)}
    >
      <AppIcon name="file" size={13} />
      <span {...stylex.props(looks.truncate)}>{path}</span>
      {children}
    </button>
  );
}

export const codeCard = stylex.create({
  frame: {
    borderWidth: 1,
    borderStyle: "solid",
    borderColor: theme.border,
    borderRadius: radius.md,
    overflow: "hidden",
  },
  header: {
    display: "flex",
    alignItems: "center",
    justifyContent: "space-between",
    gap: space.sm,
    paddingBlock: space.xs,
    paddingInline: space.sm,
    backgroundColor: theme.surfaceRaised,
    borderBottomWidth: 1,
    borderBottomStyle: "solid",
    borderBottomColor: theme.border,
  },
  path: {
    display: "inline-flex",
    alignItems: "center",
    gap: space.xs,
    minWidth: 0,
    paddingBlock: 0,
    paddingInline: 0,
    borderWidth: 0,
    backgroundColor: "transparent",
    color: { default: theme.text, ":hover": theme.accent },
    fontFamily: theme.mono,
    fontSize: fontSize.xs,
    cursor: "pointer",
    textAlign: "left",
  },
  actions: {
    display: "inline-flex",
    alignItems: "center",
    gap: space.xs,
    flexShrink: 0,
  },
  lang: {
    fontFamily: theme.mono,
    fontSize: fontSize.xs,
    color: theme.textMuted,
  },
  status: {
    paddingBlock: space.sm,
    paddingInline: space.md,
    color: theme.textMuted,
    fontSize: fontSize.xs,
  },
});
