/** The frame code excerpts, diffs, and fenced code blocks share: a bordered card under a header row. */
import * as stylex from "@stylexjs/stylex";
import { type ReactNode, useContext } from "react";
import type { PageBehavior } from "../../../shared/document-page.ts";
import { wrapLabel } from "../../base/format.ts";
import { StaticPageContext } from "../../base/static-page.tsx";
import { focus } from "../../base/style/focus.ts";
import { looks } from "../../base/style/looks.ts";
import { fontSize, radius, space, theme } from "../../base/style/theme.stylex.ts";
import { canCopy, copyLabel, useCopy } from "../../base/use-copy.ts";
import { AppIcon } from "../../ui/app-icon.tsx";
import { IconButton } from "../../ui/icon-button.tsx";

/** The file path in a card's header, followed by `children` such as a line range; opens it with `onOpen`, except on a static page. */
export function CodeCardPath({
  path,
  title,
  onOpen,
  children,
}: {
  path: string;
  title: string | undefined;
  onOpen?: () => void;
  children?: ReactNode;
}) {
  const content = (
    <>
      <AppIcon name="file" size={13} />
      <span {...stylex.props(looks.truncate)}>{path}</span>
      {children}
    </>
  );
  if (useContext(StaticPageContext))
    return <span {...stylex.props(codeCard.path, codeCard.pathStatic)}>{content}</span>;
  return (
    <button
      type="button"
      onClick={onOpen}
      disabled={!onOpen}
      title={title}
      {...stylex.props(codeCard.path, focus.ring)}
    >
      {content}
    </button>
  );
}

/**
 * The wrap and copy buttons of a card; `wrap` and `onToggleWrap` come from `useWrap`. On a static
 * page they are a mark that its script, `document-page/behaviors/code.ts`, puts buttons in place of.
 */
export function CodeActions({
  wrap,
  onToggleWrap,
  text,
  label,
  linesShowText = false,
}: {
  wrap: boolean;
  onToggleWrap: () => void;
  /** What the copy button copies; empty for no copy button. */
  text?: string;
  /** Says what is copied, such as "Copy code". */
  label: string;
  /** The card's lines have all of `text`, so a static page takes it from there. */
  linesShowText?: boolean;
}) {
  const [copied, copy] = useCopy();
  if (useContext(StaticPageContext))
    return (
      <template
        data-behavior={"code" satisfies PageBehavior}
        data-label={text ? label : undefined}
        data-text={linesShowText ? undefined : text}
      />
    );
  return (
    <>
      <IconButton
        variant="quiet"
        icon="wrap"
        label={wrapLabel(wrap)}
        pressed={wrap}
        onClick={onToggleWrap}
      />
      {text && (
        <IconButton
          variant="quiet"
          icon={copied ? "check" : "copy"}
          label={copyLabel(copied, label)}
          disabled={!canCopy}
          onClick={() => copy(text)}
        />
      )}
    </>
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
  pathStatic: { color: theme.text, cursor: "auto" },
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
