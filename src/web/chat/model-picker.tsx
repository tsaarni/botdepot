/** Compact model picker popover with a side submenu anchored near the selected model row. */
import * as stylex from "@stylexjs/stylex";
import { memo, useEffect, useLayoutEffect, useRef, useState } from "react";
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

export interface ModelPickerProps {
  configOptions: ConfigOption[];
  disabled?: boolean;
  onSetConfig: (configId: string, value: string) => void;
}

function isModelOption(opt: ConfigOption): boolean {
  return opt.category === "model" || opt.id === "model" || opt.name.toLowerCase() === "model";
}

function choiceLabel(opt: ConfigOption): string {
  return opt.options.find((c) => c.value === opt.currentValue)?.name ?? opt.currentValue;
}

export const ModelPicker = memo(function ModelPicker({
  configOptions,
  disabled = false,
  onSetConfig,
}: ModelPickerProps) {
  const [open, setOpen] = useState(false);
  const [submenuTop, setSubmenuTop] = useState<number | null>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  const primaryPaneRef = useRef<HTMLDivElement>(null);
  const submenuPaneRef = useRef<HTMLElement>(null);
  const activeRowRef = useRef<HTMLButtonElement>(null);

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

  const primary = configOptions.find(isModelOption) ?? configOptions[0];
  const secondary = primary ? configOptions.filter((opt) => opt.id !== primary.id) : [];
  const selectedValue = primary?.currentValue;

  // Align the submenu vertically with the selected model row, clamped within the primary pane.
  useLayoutEffect(() => {
    if (!open || !selectedValue || secondary.length === 0) return;
    const pane = primaryPaneRef.current;
    const row = activeRowRef.current;
    const sub = submenuPaneRef.current;
    if (!pane || !row || !sub) return;

    const update = () => {
      const rowOffset = row.offsetTop - pane.scrollTop;
      const maxTop = Math.max(0, pane.clientHeight - sub.offsetHeight);
      const clamped = Math.max(0, Math.min(rowOffset, maxTop));
      setSubmenuTop(clamped);
    };

    update();
    const observer = new ResizeObserver(update);
    observer.observe(sub);
    pane.addEventListener("scroll", update, { passive: true });
    return () => {
      observer.disconnect();
      pane.removeEventListener("scroll", update);
    };
  }, [open, selectedValue, secondary.length]);

  if (!primary) return null;

  const primaryLabel = choiceLabel(primary);
  const secondarySummary = secondary.map(choiceLabel).join(" · ");

  return (
    <div ref={rootRef} {...styled("model-picker", styles.root)}>
      <button
        type="button"
        disabled={disabled}
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-label={
          secondarySummary
            ? `Model: ${primaryLabel}, ${secondarySummary}`
            : `Model: ${primaryLabel}`
        }
        onClick={() => setOpen((v) => !v)}
        {...styled("model-trigger", styles.trigger, focus.ring, open && styles.triggerOpen)}
      >
        <span aria-hidden="true" {...stylex.props(styles.triggerIcon)}>
          <AppIcon name="model" />
        </span>
        <span {...stylex.props(styles.triggerPrimary)}>{primaryLabel}</span>
        {secondarySummary && (
          <span {...stylex.props(styles.triggerSecondary)}>{secondarySummary}</span>
        )}
        <AppIcon name="down" size={12} />
      </button>

      {open && !disabled && (
        <div
          role="dialog"
          aria-label="Model and mode settings"
          {...styled("model-menu", styles.popoverWrap)}
        >
          <div ref={primaryPaneRef} {...stylex.props(styles.primaryPane)}>
            <div {...stylex.props(styles.primaryTitle)}>{primary.name}</div>
            <div {...stylex.props(styles.optionList)}>
              {primary.options.map((choice) => {
                const selected = choice.value === primary.currentValue;
                return (
                  <button
                    key={choice.value}
                    ref={selected ? activeRowRef : undefined}
                    type="button"
                    aria-pressed={selected}
                    onClick={() => onSetConfig(primary.id, choice.value)}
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
                    {selected && secondary.length > 0 && (
                      <span aria-hidden="true" {...stylex.props(styles.optionChevron)}>
                        <AppIcon name="next" />
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
          </div>

          {secondary.length > 0 && (
            <section
              key={primary.currentValue}
              ref={submenuPaneRef}
              aria-label={`${primaryLabel} options`}
              style={submenuTop !== null ? { top: submenuTop } : undefined}
              {...styled("model-submenu", styles.submenuPane)}
            >
              <div {...stylex.props(styles.submenuTitle)}>{primaryLabel}</div>
              <div {...stylex.props(styles.submenuBody)}>
                {secondary.map((opt) => (
                  <div key={opt.id} {...stylex.props(styles.section)}>
                    <div {...stylex.props(styles.sectionLabel)}>{opt.name}</div>
                    {opt.options.length <= 4 ? (
                      <div {...stylex.props(styles.pillGroup)}>
                        {opt.options.map((choice) => {
                          const selected = choice.value === opt.currentValue;
                          return (
                            <button
                              key={choice.value}
                              type="button"
                              aria-pressed={selected}
                              title={choice.description}
                              onClick={() => onSetConfig(opt.id, choice.value)}
                              {...stylex.props(
                                styles.pill,
                                focus.ring,
                                selected && styles.pillActive,
                              )}
                            >
                              {choice.name}
                            </button>
                          );
                        })}
                      </div>
                    ) : (
                      <div {...stylex.props(styles.optionList)}>
                        {opt.options.map((choice) => {
                          const selected = choice.value === opt.currentValue;
                          return (
                            <button
                              key={choice.value}
                              type="button"
                              aria-pressed={selected}
                              onClick={() => onSetConfig(opt.id, choice.value)}
                              {...stylex.props(
                                styles.optionRow,
                                focus.ring,
                                selected && styles.optionRowActive,
                              )}
                            >
                              <span {...stylex.props(styles.optionCheck)}>
                                {selected && <AppIcon name="check" />}
                              </span>
                              <span {...stylex.props(styles.optionName)}>{choice.name}</span>
                            </button>
                          );
                        })}
                      </div>
                    )}
                  </div>
                ))}
              </div>
            </section>
          )}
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
  triggerPrimary: {
    color: theme.textBody,
    fontWeight: fontWeight.medium,
    overflow: "hidden",
    textOverflow: "ellipsis",
    whiteSpace: "nowrap",
  },
  triggerSecondary: {
    color: theme.textMuted,
    overflow: "hidden",
    textOverflow: "ellipsis",
    whiteSpace: "nowrap",
    paddingInlineStart: space.xs,
    borderInlineStartWidth: 1,
    borderInlineStartStyle: "solid",
    borderInlineStartColor: theme.border,
  },
  popoverWrap: {
    position: "absolute",
    left: 0,
    bottom: `calc(100% + ${space.sm})`,
    zIndex: layer.popover,
    display: "flex",
    flexDirection: { default: "row", [when.smallScreen]: "column" },
    alignItems: "flex-start",
    gap: space.xs,
  },
  primaryPane: {
    width: "min(280px, 86vw)",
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
  submenuPane: {
    position: { default: "absolute", [when.smallScreen]: "static" },
    left: { default: `calc(100% + ${space.xs})`, [when.smallScreen]: null },
    width: "min(312px, 86vw)",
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
    paddingBlock: `${space.xs} ${space.md}`,
    paddingInline: space.xs,
    transformOrigin: "left top",
    animationName: menuEnter,
    animationDuration: duration.fast,
    animationTimingFunction: "ease-out",
  },
  primaryTitle: {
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
  submenuTitle: {
    paddingBlock: `${space.xs} ${space.sm}`,
    paddingInline: space.sm,
    marginBottom: space.xs,
    borderBottomWidth: 1,
    borderBottomStyle: "solid",
    borderBottomColor: theme.border,
    color: theme.text,
    fontSize: fontSize.xs,
    fontWeight: fontWeight.semibold,
    overflow: "hidden",
    textOverflow: "ellipsis",
    whiteSpace: "nowrap",
  },
  submenuBody: {
    display: "flex",
    flexDirection: "column",
    gap: space.md,
    paddingTop: space.xs,
    paddingInline: space.sm,
  },
  section: {
    display: "flex",
    flexDirection: "column",
    gap: space.sm,
  },
  sectionLabel: {
    color: theme.textMuted,
    fontSize: fontSize.xs,
    fontWeight: fontWeight.medium,
    lineHeight: lineHeight.tight,
  },
  optionList: {
    display: "flex",
    flexDirection: "column",
    gap: space.xxs,
  },
  optionRow: {
    display: "flex",
    alignItems: "center",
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
  optionChevron: {
    display: "inline-flex",
    alignItems: "center",
    color: theme.accentStrong,
    flexShrink: 0,
  },
  pillGroup: {
    display: "flex",
    flexWrap: "wrap",
    gap: space.xs,
  },
  pill: {
    paddingBlock: space.xs,
    paddingInline: space.md,
    borderWidth: 1,
    borderStyle: "solid",
    borderColor: { default: theme.border, ":hover": theme.borderStrong },
    borderRadius: radius.full,
    backgroundColor: { default: theme.surface, ":hover": theme.surfaceHover },
    color: { default: theme.textBody, ":hover": theme.text },
    fontFamily: theme.sans,
    fontSize: fontSize.xs,
    fontWeight: fontWeight.medium,
    lineHeight: lineHeight.tight,
    cursor: "pointer",
    transitionProperty: "background-color, border-color, color",
    transitionDuration: duration.fast,
  },
  pillActive: {
    backgroundColor: theme.accentSurface,
    borderColor: theme.accentBorder,
    color: theme.accentStrong,
  },
});
