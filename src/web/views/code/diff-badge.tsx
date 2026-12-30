/** Badge saying a file view shows changes: what it compares and how many lines were added and removed. */
import * as stylex from "@stylexjs/stylex";
import type { FileDiff } from "../../../protocol/rest-api.ts";
import type { HostRevision } from "../../../protocol/ws-host.ts";
import { fontSize, radius, space, theme, when } from "../../base/style/theme.stylex.ts";

/** A commit as a branch pointing at it, else its short SHA. */
function commitName(revision: HostRevision): string {
  return revision.branches[0] ?? revision.shortCommit;
}

function diffTitle(diff: FileDiff): string {
  const base = diff.mergeBase
    ? `${diff.base.shortCommit}, where ${diff.spec.replace("...", " and ")} split`
    : commitName(diff.base);
  const head = diff.head ? commitName(diff.head) : "the file on disk";
  return `Changes from ${base} to ${head}`;
}

export function DiffBadge({ diff }: { diff: FileDiff }) {
  const status =
    diff.status === "added"
      ? "new file"
      : diff.status === "deleted"
        ? "deleted"
        : diff.status === "unchanged"
          ? "no changes"
          : undefined;
  return (
    <span title={diffTitle(diff)} {...stylex.props(styles.badge)}>
      <span aria-hidden="true">±</span>
      <span {...stylex.props(styles.spec)}>{diff.spec}</span>
      {status && <span {...stylex.props(styles.status)}>{status}</span>}
      {diff.additions > 0 && <span {...stylex.props(styles.add)}>+{diff.additions}</span>}
      {diff.deletions > 0 && <span {...stylex.props(styles.remove)}>−{diff.deletions}</span>}
    </span>
  );
}

const styles = stylex.create({
  badge: {
    display: "inline-flex",
    alignItems: "center",
    gap: space.xs,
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
  /** The tooltip has it too. */
  spec: { display: { default: "inline", [when.narrowViewer]: "none" } },
  status: {
    color: theme.textMuted,
  },
  add: {
    color: theme.success,
  },
  remove: {
    color: theme.error,
  },
});
