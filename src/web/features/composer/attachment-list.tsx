/** `AttachmentList`, the files attached to a draft prompt, with upload progress and errors. */
import * as stylex from "@stylexjs/stylex";
import type { PromptAttachment } from "../../../protocol/ws-ui.ts";
import { AppIcon } from "../../base/controls/app-icon.tsx";
import { looks } from "../../base/controls/looks.ts";
import { focus } from "../../base/style/focus.ts";
import { styled } from "../../base/style/styled.ts";
import { fontSize, radius, space, theme } from "../../base/style/theme.stylex.ts";
import { attachmentUrl } from "../../data/attachments.ts";

/**
 * Images as thumbnails and other files as named chips, each with a remove button. Renders nothing
 * when there are no attachments, uploads, or error.
 */
export function AttachmentList({
  sessionId,
  attachments,
  uploading,
  error,
  onRemove,
}: {
  sessionId: string;
  attachments: PromptAttachment[];
  uploading: boolean;
  error: string | null;
  onRemove: (id: string) => void;
}) {
  if (attachments.length === 0 && !uploading && !error) return null;
  return (
    <div {...styled("composer-attachments", styles.list)}>
      {attachments.map((att) => (
        <div key={att.id} {...stylex.props(styles.item)}>
          {att.mimeType.startsWith("image/") ? (
            <img
              src={attachmentUrl(sessionId, att.id)}
              alt={att.name}
              title={att.name}
              {...stylex.props(styles.thumb)}
            />
          ) : (
            <span title={att.name} {...stylex.props(styles.chip)}>
              <AppIcon name="page" size={14} />
              <span {...stylex.props(looks.truncate)}>{att.name}</span>
            </span>
          )}
          <button
            type="button"
            aria-label={`Remove ${att.name}`}
            title="Remove attachment"
            onClick={() => onRemove(att.id)}
            {...stylex.props(styles.remove, focus.ring)}
          >
            <AppIcon name="close" size={12} />
          </button>
        </div>
      ))}
      {uploading && <span {...stylex.props(styles.uploading)}>Uploading…</span>}
      {error && (
        <span role="alert" {...stylex.props(styles.error)}>
          {error}
        </span>
      )}
    </div>
  );
}

const styles = stylex.create({
  list: {
    display: "flex",
    flexWrap: "wrap",
    alignItems: "center",
    gap: space.sm,
    paddingTop: space.sm,
    paddingInline: space.md,
  },
  item: {
    position: "relative",
    display: "inline-flex",
    alignItems: "center",
  },
  thumb: {
    display: "block",
    width: 48,
    height: 48,
    objectFit: "cover",
    borderRadius: radius.md,
    borderWidth: 1,
    borderStyle: "solid",
    borderColor: theme.border,
  },
  chip: {
    display: "inline-flex",
    alignItems: "center",
    gap: space.xs,
    height: 32,
    maxWidth: 200,
    paddingInlineStart: space.sm,
    paddingInlineEnd: space.xl,
    borderRadius: radius.md,
    borderWidth: 1,
    borderStyle: "solid",
    borderColor: theme.border,
    backgroundColor: theme.surfaceRaised,
    color: theme.textBody,
    fontSize: fontSize.xs,
  },
  remove: {
    position: "absolute",
    top: -6,
    right: -6,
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
  error: {
    color: theme.error,
    fontSize: fontSize.xs,
  },
  uploading: {
    color: theme.textMuted,
    fontSize: fontSize.xs,
    whiteSpace: "nowrap",
  },
});
