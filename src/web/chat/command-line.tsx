/** A shell command with a prompt sign and a copy button that confirms on itself. */
import * as stylex from "@stylexjs/stylex";
import { useState } from "react";
import { AppIcon } from "../controls/app-icon.tsx";
import { Button } from "../controls/button.tsx";
import { styled } from "../style/styled.ts";
import { fontSize, radius, sizes, space, theme } from "../style/theme.stylex.ts";

export function CommandLine({ command }: { command: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <div {...styled("command-line", styles.command)}>
      <span aria-hidden="true" {...stylex.props(styles.prompt)}>
        $
      </span>
      <code {...stylex.props(styles.commandText)}>{command}</code>
      <Button
        variant="icon"
        size="small"
        aria-label="Copy command"
        title="Copy command"
        onClick={() => {
          void navigator.clipboard?.writeText(command).then(() => {
            setCopied(true);
            window.setTimeout(() => setCopied(false), 1500);
          });
        }}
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
    flex: 1,
    minWidth: 0,
    color: theme.text,
    overflowWrap: "anywhere",
  },
});
