/** Badge naming the git commit a file is shown at: its branch, when one points there, and short SHA. */
import * as stylex from "@stylexjs/stylex";
import type { HostRevision } from "../../../protocol/ws-host.ts";
import { AppIcon } from "../../base/controls/app-icon.tsx";
import { fontSize, radius, space, theme } from "../../base/style/theme.stylex.ts";

export function RevisionBadge({ revision }: { revision: HostRevision }) {
  const branch = revision.branches[0];
  const label = branch ? `${branch} · ${revision.shortCommit}` : revision.shortCommit;
  const asked =
    revision.rev !== revision.commit && revision.rev !== branch ? ` (${revision.rev})` : "";
  return (
    <span title={`At commit ${revision.commit}${asked}`} {...stylex.props(styles.badge)}>
      <AppIcon name="commit" size={12} />
      {label}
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
    whiteSpace: "nowrap",
  },
});
