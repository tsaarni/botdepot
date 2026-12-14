/** `Notice`: a session or turn status event, as a quiet chip or, for an error, a box. */
import * as stylex from "@stylexjs/stylex";
import type { TimelineItem } from "../../protocol/ws-ui.ts";
import { AppIcon, type AppIconName } from "../controls/app-icon.tsx";
import { Disclosure } from "../controls/disclosure.tsx";
import { CompactMarkdown } from "../mdx-renderer.tsx";
import { styled } from "../style/styled.ts";
import { fontSize, lineHeight, radius, sizes, space, theme } from "../style/theme.stylex.ts";

type NoticeItem = Extract<TimelineItem, { kind: "notice" }>;

const noticeIcons: Record<"info" | "warning" | "error", AppIconName> = {
  info: "note",
  warning: "warning",
  error: "caution",
};

/** A notice with `details` opens like a disclosure to show them as Markdown. */
export function Notice({ notice }: { notice: NoticeItem }) {
  const isError = notice.severity === "error";
  if (notice.details && !isError) {
    return (
      <div data-item-id={notice.id} data-severity={notice.severity} {...styled("notice")}>
        <Disclosure toggleStyle={styles.notice} summary={<NoticeText notice={notice} />}>
          <div {...stylex.props(styles.details)}>
            <CompactMarkdown text={notice.details} />
          </div>
        </Disclosure>
      </div>
    );
  }
  return (
    <div
      data-item-id={notice.id}
      data-severity={notice.severity}
      {...styled("notice", isError ? styles.noticeError : styles.notice)}
    >
      <NoticeText notice={notice} />
    </div>
  );
}

function NoticeText({ notice }: { notice: NoticeItem }) {
  return (
    <>
      <span
        aria-hidden="true"
        {...stylex.props(styles.icon, notice.severity === "warning" && styles.iconWarning)}
      >
        <AppIcon name={noticeIcons[notice.severity]} />
      </span>
      <span {...stylex.props(styles.text)}>
        {notice.message}
        {notice.severity !== "error" && (
          <time dateTime={new Date(notice.timestamp).toISOString()} {...stylex.props(styles.time)}>
            {" · "}
            {new Date(notice.timestamp).toLocaleTimeString([], {
              hour: "2-digit",
              minute: "2-digit",
            })}
          </time>
        )}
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
  /** A failure keeps a box: it needs attention. */
  noticeError: {
    display: "flex",
    alignItems: "flex-start",
    gap: space.sm,
    width: sizes.textWidth,
    maxWidth: "100%",
    paddingBlock: space.sm,
    paddingInline: space.md,
    borderWidth: 1,
    borderStyle: "solid",
    borderColor: theme.errorBorder,
    borderRadius: radius.md,
    backgroundColor: theme.errorSurface,
    color: theme.error,
    fontSize: fontSize.sm,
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
