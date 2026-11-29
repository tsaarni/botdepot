/** Compact top-level mode picker popover matching ModelPicker's trigger and menu style. */
import * as stylex from "@stylexjs/stylex";
import { memo, useEffect, useRef, useState } from "react";
import type { ConfigOption } from "../../protocol/ws-ui.ts";
import { AppIcon } from "../controls/app-icon.tsx";
import { focus } from "../style/focus.ts";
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
  when,
} from "../style/theme.stylex.ts";

export interface ModePickerProps {
  option: ConfigOption;
  disabled?: boolean;
  onSetConfig: (configId: string, value: string) => void;
}

export function isModeOption(opt: ConfigOption): boolean {
  return opt.category === "mode" || opt.id === "mode" || opt.name.toLowerCase() === "mode";
}

export const ModePicker = memo(function ModePicker({
  option,
  disabled = false,
  onSetConfig,
}: ModePickerProps) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (ev: PointerEvent) => {
      if (!rootRef.current?.contains(ev.target as Node)) setOpen(false);
    };
    const onKeyDown = (ev: KeyboardEvent) => {
      if (ev.key === "Escape") setOpen(false);
    };
    window.addEventListener("pointerdown", onPointerDown);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("pointerdown", onPointerDown);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [open]);

  const activeLabel =
    option.options.find((c) => c.value === option.currentValue)?.name ?? option.currentValue;

  return (
    <div ref={rootRef} {...styled("mode-picker", styles.root)}>
      <button
        type="button"
        disabled={disabled}
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-label={`${option.name}: ${activeLabel}`}
        onClick={() => setOpen((v) => !v)}
        {...styled("mode-trigger", styles.trigger, focus.ring, open && styles.triggerOpen)}
      >
        <span aria-hidden="true" {...stylex.props(styles.triggerIcon)}>
          <AppIcon name="mode" />
        </span>
        <span {...stylex.props(styles.triggerLabel)}>{activeLabel}</span>
        <AppIcon name="down" size={12} />
      </button>

      {open && !disabled && (
        <div role="dialog" aria-label={option.name} {...styled("mode-menu", styles.pane)}>
          <div {...stylex.props(styles.title)}>{option.name}</div>
          <div {...stylex.props(styles.optionList)}>
            {option.options.map((choice) => {
              const selected = choice.value === option.currentValue;
              return (
                <button
                  key={choice.value}
                  type="button"
                  aria-pressed={selected}
                  onClick={() => {
                    onSetConfig(option.id, choice.value);
                    setOpen(false);
                  }}
                  {...stylex.props(
                    styles.optionRow,
                    focus.ring,
                    selected && styles.optionRowActive,
                  )}
                >
                  <span {...stylex.props(styles.optionCheck)}>
                    {selected && <AppIcon name="check" />}
                  </span>
                  <span {...stylex.props(styles.optionCopy)}>
                    <span {...stylex.props(styles.optionName)}>{choice.name}</span>
                    {choice.description && (
                      <span {...stylex.props(styles.optionDesc)}>{choice.description}</span>
                    )}
                  </span>
                </button>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
});

const menuEnter = stylex.keyframes({
  from: { opacity: 0, transform: "scale(0.97)" },
  to: { opacity: 1, transform: "scale(1)" },
});

const styles = stylex.create({
  triggerIcon: {
    display: "inline-flex",
    flexShrink: 0,
    color: theme.accent,
  },
  root: {
    position: "relative",
    minWidth: 0,
  },
  trigger: {
    display: "inline-flex",
    alignItems: "center",
    gap: space.xs,
    maxWidth: "100%",
    minHeight: sizes.controlSmall,
    paddingBlock: space.xxs,
    paddingInline: space.sm,
    borderWidth: 1,
    borderStyle: "solid",
    borderColor: "transparent",
    borderRadius: radius.md,
    backgroundColor: { default: "transparent", ":hover": theme.surfaceHover },
    color: { default: theme.textMuted, ":hover": theme.text },
    fontFamily: theme.sans,
    fontSize: fontSize.xs,
    lineHeight: lineHeight.tight,
    cursor: { default: "pointer", ":disabled": "default" },
    opacity: { default: 1, ":disabled": 0.45 },
    transitionProperty: "background-color, color",
    transitionDuration: duration.fast,
  },
  triggerOpen: {
    backgroundColor: theme.surfaceHover,
    color: theme.text,
  },
  triggerLabel: {
    display: { default: "inline", [when.smallScreen]: "none" },
    color: theme.textBody,
    fontWeight: fontWeight.medium,
    overflow: "hidden",
    textOverflow: "ellipsis",
    whiteSpace: "nowrap",
  },
  pane: {
    position: "absolute",
    left: 0,
    bottom: `calc(100% + ${space.sm})`,
    zIndex: layer.popover,
    width: "min(240px, 86vw)",
    maxHeight: "65dvh",
    overflowY: "auto",
    overscrollBehavior: "contain",
    scrollbarWidth: "thin",
    backgroundColor: theme.surfaceRaised,
    borderWidth: 1,
    borderStyle: "solid",
    borderColor: theme.border,
    borderRadius: radius.lg,
    boxShadow: theme.shadowRaised,
    paddingBlock: `${space.xs} ${space.sm}`,
    paddingInline: space.xs,
    transformOrigin: "bottom left",
    animationName: menuEnter,
    animationDuration: duration.fast,
    animationTimingFunction: "ease-out",
  },
  title: {
    paddingBlock: `${space.xs} ${space.sm}`,
    paddingInlineStart: `calc(${space.sm} + ${space.md} + ${space.sm})`,
    paddingInlineEnd: space.sm,
    marginBottom: space.xs,
    borderBottomWidth: 1,
    borderBottomStyle: "solid",
    borderBottomColor: theme.border,
    color: theme.textMuted,
    fontSize: fontSize.xs,
    fontWeight: fontWeight.semibold,
    letterSpacing: letterSpacing.caps,
    textTransform: "uppercase",
    overflow: "hidden",
    textOverflow: "ellipsis",
    whiteSpace: "nowrap",
  },
  optionList: {
    display: "flex",
    flexDirection: "column",
    gap: space.xxs,
  },
  optionRow: {
    display: "flex",
    alignItems: "flex-start",
    gap: space.sm,
    width: "100%",
    textAlign: "left",
    paddingBlock: space.xs,
    paddingInline: space.sm,
    borderWidth: 0,
    borderRadius: radius.md,
    backgroundColor: { default: "transparent", ":hover": theme.surfaceHover },
    color: { default: theme.textBody, ":hover": theme.text },
    fontFamily: theme.sans,
    fontSize: fontSize.xs,
    lineHeight: lineHeight.snug,
    cursor: "pointer",
    transitionProperty: "background-color, color",
    transitionDuration: duration.fast,
  },
  optionRowActive: {
    backgroundColor: theme.accentSurface,
    color: theme.text,
  },
  optionCheck: {
    display: "inline-flex",
    alignItems: "center",
    justifyContent: "center",
    width: space.md,
    height: space.lg,
    color: theme.accentStrong,
    flexShrink: 0,
  },
  optionCopy: {
    display: "flex",
    flexDirection: "column",
    flex: 1,
    minWidth: 0,
  },
  optionName: {
    fontWeight: fontWeight.medium,
  },
  optionDesc: {
    color: theme.textMuted,
    fontSize: fontSize.xs,
  },
});
