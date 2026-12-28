/** A shell command with a prompt sign and a copy button that confirms on itself. */

import * as stylex from "@stylexjs/stylex";
import { AppIcon } from "../../base/controls/app-icon.tsx";
import { Button } from "../../base/controls/button.tsx";
import { canCopy, copyLabel, useCopy } from "../../base/controls/use-copy.ts";
import { styled } from "../../base/style/styled.ts";
import { fontSize, radius, sizes, space, theme } from "../../base/style/theme.stylex.ts";

export function CommandLine({ command }: { command: string }) {
  const [copied, copy] = useCopy();
  return (
    <div {...styled("command-line", styles.command)}>
      <span aria-hidden="true" {...stylex.props(styles.prompt)}>
        $
      </span>
      <code {...stylex.props(styles.commandText)}>{command}</code>
      <Button
        variant="icon"
        size="small"
        aria-label={copyLabel(copied, "Copy command")}
        title={copyLabel(copied, "Copy command")}
        disabled={!canCopy}
        onClick={() => copy(command)}
      >
        <AppIcon name={copied ? "check" : "copy"} />
      </Button>
    </div>
  );
}

const styles = stylex.create({
  command: {
    display: "flex",
    alignItems: "center",
    gap: space.sm,
    boxSizing: "border-box",
    minHeight: sizes.control,
    paddingBlock: 0,
    paddingInline: `${space.md} ${space.xxs}`,
    borderWidth: 1,
    borderStyle: "solid",
    borderColor: theme.border,
    borderRadius: radius.md,
    backgroundColor: theme.surface,
    fontFamily: theme.mono,
    fontSize: fontSize.sm,
  },
  prompt: {
    color: theme.accent,
    userSelect: "none",
  },
  commandText: {
    // Browsers give `code` a font of its own.
    fontFamily: "inherit",
    flex: 1,
    minWidth: 0,
    color: theme.text,
    overflowWrap: "anywhere",
  },
});
