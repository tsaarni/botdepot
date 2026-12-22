/** `Notice`: a session or turn status event, as a quiet chip or, for an error, an `ErrorBox`. */
import * as stylex from "@stylexjs/stylex";
import type { TimelineItem } from "../../../protocol/ws-ui.ts";
import { AppIcon } from "../../base/controls/app-icon.tsx";
import { Disclosure } from "../../base/controls/disclosure.tsx";
import { ErrorBox } from "../../base/controls/error-box.tsx";
import { styled } from "../../base/style/styled.ts";
import {
  fontSize,
  lineHeight,
  radius,
  sizes,
  space,
  theme,
} from "../../base/style/theme.stylex.ts";
import { CompactMarkdown } from "../../ui/prose/markdown-renderer.tsx";

type NoticeItem = Extract<TimelineItem, { kind: "notice" }>;

/** A notice with `details` opens like a disclosure to show them as Markdown. */
export function Notice({ notice }: { notice: NoticeItem }) {
  if (notice.severity === "error") {
    return (
      <div data-item-id={notice.id} data-severity={notice.severity} {...styled("notice")}>
        <ErrorBox>{notice.message}</ErrorBox>
      </div>
    );
  }
  if (notice.details) {
    return (
      <div data-item-id={notice.id} data-severity={notice.severity} {...styled("notice")}>
        <Disclosure toggleStyle={styles.notice} summary={<NoticeText notice={notice} />}>
          <div {...stylex.props(styles.details)}>
            <CompactMarkdown text={notice.details} blocks={notice.blocks} />
          </div>
        </Disclosure>
      </div>
    );
  }
  return (
    <div
      data-item-id={notice.id}
      data-severity={notice.severity}
      {...styled("notice", styles.notice)}
    >
      <NoticeText notice={notice} />
    </div>
  );
}

/** The icon, message, and time of an info or warning notice. */
function NoticeText({ notice }: { notice: NoticeItem }) {
  return (
    <>
      <span
        aria-hidden="true"
        {...stylex.props(styles.icon, notice.severity === "warning" && styles.iconWarning)}
      >
        <AppIcon name={notice.severity === "warning" ? "warning" : "note"} />
      </span>
      <span {...stylex.props(styles.text)}>
        {notice.command && (
          <>
            <code {...styled("notice-command", styles.command)}>{notice.command}</code>
            {" · "}
          </>
        )}
        {notice.message}
        <time dateTime={new Date(notice.timestamp).toISOString()} {...stylex.props(styles.time)}>
          {" · "}
          {new Date(notice.timestamp).toLocaleTimeString([], {
            hour: "2-digit",
            minute: "2-digit",
          })}
        </time>
      </span>
    </>
  );
}

const styles = stylex.create({
  /** A quiet chip as wide as its text, so it never reads as content. */
  notice: {
    display: "flex",
    alignItems: "flex-start",
    alignSelf: "flex-start",
    gap: space.xs,
    maxWidth: `min(100%, ${sizes.textWidth})`,
    paddingBlock: space.xs,
    paddingInline: space.md,
    borderRadius: radius.lg,
    backgroundColor: theme.surfaceRaised,
    color: theme.textMuted,
    fontSize: fontSize.xs,
    lineHeight: lineHeight.normal,
  },
  /** A long summary scrolls inside its box, so it never pushes the turn away. */
  details: {
    width: sizes.textWidth,
    maxWidth: "100%",
    maxHeight: sizes.outputMaxHeight,
    overflowY: "auto",
    paddingBlock: space.sm,
    paddingInline: space.md,
    borderWidth: 1,
    borderStyle: "solid",
    borderColor: theme.border,
    borderRadius: radius.md,
    color: theme.textMuted,
  },
  /** The slash command that led to the notice, in the font it was typed in. */
  command: {
    fontFamily: theme.mono,
  },
  text: {
    minWidth: 0,
    whiteSpace: "pre-wrap",
    overflowWrap: "anywhere",
  },
  time: {
    whiteSpace: "nowrap",
  },
  /** Centers the icon on the first line of text. */
  icon: {
    display: "inline-flex",
    flexShrink: 0,
    paddingTop: space.xxs,
  },
  iconWarning: {
    color: theme.warning,
  },
});
