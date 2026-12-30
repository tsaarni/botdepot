/** Badge naming the git commit a file is shown at: its branch, when one points there, and short SHA. */
import * as stylex from "@stylexjs/stylex";
import type { HostRevision } from "../../../protocol/ws-host.ts";
import { fontSize, radius, space, theme, when } from "../../base/style/theme.stylex.ts";
import { AppIcon } from "../../ui/app-icon.tsx";

export function RevisionBadge({ revision }: { revision: HostRevision }) {
  const branch = revision.branches[0];
  const asked =
    revision.rev !== revision.commit && revision.rev !== branch ? ` (${revision.rev})` : "";
  return (
    <span
      title={`At commit ${revision.commit}${branch ? ` of ${branch}` : ""}${asked}`}
      {...stylex.props(styles.badge)}
    >
      <AppIcon name="commit" size={12} />
      {branch && <span {...stylex.props(styles.branch)}>{branch} · </span>}
      {revision.shortCommit}
    </span>
  );
}

const styles = stylex.create({
  badge: {
    display: "inline-flex",
    alignItems: "center",
    gap: space.xxs,
    fontFamily: theme.mono,
    fontSize: fontSize.xs,
    color: theme.text,
    backgroundColor: theme.surfaceRaised,
    paddingBlock: space.xxs,
    paddingInline: space.xs,
    borderRadius: radius.sm,
    flexShrink: 0,
    whiteSpace: "pre",
  },
  /** The tooltip has it too. */
  branch: { display: { default: "inline", [when.narrowViewer]: "none" } },
});
