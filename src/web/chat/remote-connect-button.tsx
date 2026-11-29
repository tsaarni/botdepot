/** Top-bar popover showing masked, copyable `botdepot attach --connect ... --auth ...` commands. */
import * as stylex from "@stylexjs/stylex";
import { memo, useEffect, useRef, useState } from "react";
import type { ConnectInfo } from "../../protocol/ws-ui.ts";
import { AppIcon } from "../controls/app-icon.tsx";
import { Button } from "../controls/button.tsx";
import { styled } from "../style/styled.ts";
import {
  duration,
  fontSize,
  fontWeight,
  layer,
  letterSpacing,
  lineHeight,
  radius,
  sizes,
  space,
  theme,
} from "../style/theme.stylex.ts";

export interface RemoteConnectButtonProps {
  connectInfo: ConnectInfo;
}

export const RemoteConnectButton = memo(function RemoteConnectButton({
  connectInfo,
}: RemoteConnectButtonProps) {
  const [open, setOpen] = useState(false);
  const [revealed, setRevealed] = useState(false);
  const [copiedUrl, setCopiedUrl] = useState<string | null>(null);
  const wrapRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (ev: KeyboardEvent) => {
      if (ev.key === "Escape") setOpen(false);
    };
    const onPointerDown = (ev: MouseEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(ev.target as Node)) {
        setOpen(false);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("mousedown", onPointerDown);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("mousedown", onPointerDown);
    };
  }, [open]);

  const handleCopy = (url: string) => {
    const command = `botdepot attach --connect ${url} --auth ${connectInfo.auth} -- `;
    void navigator.clipboard.writeText(command).then(() => {
      setCopiedUrl(url);
      window.setTimeout(() => {
        setCopiedUrl((current) => (current === url ? null : current));
      }, 1500);
    });
  };

  return (
    <div ref={wrapRef} {...styled("remote-connect", styles.wrap)}>
      <Button
        variant="icon"
        size="small"
        aria-label="Agent connection parameters"
        aria-expanded={open}
        title={`HTTPS server (${connectInfo.listen})`}
        onClick={() => setOpen((v) => !v)}
      >
        <AppIcon name="globe" size={16} />
      </Button>

      {open && (
        <div
          role="dialog"
          aria-label="Agent connection parameters"
          {...styled("remote-popover", styles.popover)}
        >
          <div {...stylex.props(styles.popoverHead)}>
            <span {...stylex.props(styles.heading)}>Attach agent</span>
            <span {...stylex.props(styles.listenAddr)}>{connectInfo.listen}</span>
          </div>

          <div {...stylex.props(styles.list)}>
            {connectInfo.urls.map((url) => {
              const authDisplay = revealed ? connectInfo.auth : "••••••••";
              const isCopied = copiedUrl === url;
              return (
                <div key={url} {...stylex.props(styles.row)}>
                  <code {...stylex.props(styles.code)}>
                    botdepot attach --connect {url} --auth {authDisplay} -- &lt;agent&gt;
                  </code>
                  <Button
                    variant="icon"
                    size="small"
                    aria-label={isCopied ? "Copied" : "Copy attach command"}
                    title={isCopied ? "Copied" : "Copy command"}
                    onClick={() => handleCopy(url)}
                  >
                    <AppIcon name={isCopied ? "check" : "copy"} size={14} />
                  </Button>
                </div>
              );
            })}
          </div>

          <div {...stylex.props(styles.footer)}>
            <span {...stylex.props(styles.hint)}>HTTPS pinned · auth masked</span>
            <Button variant="ghost" size="small" onClick={() => setRevealed((v) => !v)}>
              {revealed ? "Hide" : "Reveal"}
            </Button>
          </div>
        </div>
      )}
    </div>
  );
});

const popIn = stylex.keyframes({
  from: { opacity: 0, transform: "scale(0.97)" },
  to: { opacity: 1, transform: "scale(1)" },
});

const styles = stylex.create({
  wrap: {
    position: "relative",
    display: "inline-flex",
    alignItems: "center",
  },
  popover: {
    position: "absolute",
    top: `calc(100% + ${space.xs})`,
    right: 0,
    zIndex: layer.popover,
    width: sizes.dialogWidth,
    maxWidth: "calc(100vw - 24px)",
    paddingBlock: space.sm,
    paddingInline: space.md,
    borderWidth: 1,
    borderStyle: "solid",
    borderColor: theme.border,
    borderRadius: radius.lg,
    backgroundColor: theme.surfaceRaised,
    boxShadow: theme.shadowRaised,
    transformOrigin: "top right",
    animationName: popIn,
    animationDuration: duration.fast,
    animationTimingFunction: "ease-out",
  },
  popoverHead: {
    display: "flex",
    alignItems: "center",
    justifyContent: "space-between",
    columnGap: space.sm,
    marginBottom: space.sm,
  },
  heading: {
    fontSize: fontSize.xs,
    fontWeight: fontWeight.semibold,
    letterSpacing: letterSpacing.caps,
    textTransform: "uppercase",
    color: theme.textMuted,
  },
  listenAddr: {
    fontFamily: theme.mono,
    fontSize: fontSize.xs,
    color: theme.textMuted,
  },
  list: {
    display: "flex",
    flexDirection: "column",
    rowGap: space.xs,
  },
  row: {
    display: "grid",
    gridTemplateColumns: "minmax(0, 1fr) auto",
    alignItems: "center",
    columnGap: space.xs,
    paddingBlock: space.xs,
    paddingInline: space.sm,
    borderWidth: 1,
    borderStyle: "solid",
    borderColor: theme.border,
    borderRadius: radius.sm,
    backgroundColor: theme.canvas,
  },
  code: {
    fontFamily: theme.mono,
    fontSize: fontSize.xs,
    lineHeight: lineHeight.tight,
    color: theme.text,
    overflowX: "auto",
    whiteSpace: "nowrap",
  },
  footer: {
    display: "flex",
    alignItems: "center",
    justifyContent: "space-between",
    marginTop: space.sm,
    paddingTop: space.xs,
    borderTopWidth: 1,
    borderTopStyle: "solid",
    borderTopColor: theme.border,
  },
  hint: {
    fontSize: fontSize.xs,
    color: theme.textMuted,
  },
});
