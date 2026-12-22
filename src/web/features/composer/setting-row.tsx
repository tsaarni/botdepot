/**
 * One select option as a labeled row: a segmented control when its choices fit on one line, else a
 * short list. Used for model settings such as effort and for session settings.
 */
import * as stylex from "@stylexjs/stylex";
import { useId } from "react";
import type { ConfigOption, ConfigOptionChoice } from "../../../protocol/ws-ui.ts";
import { AppIcon } from "../../base/controls/app-icon.tsx";
import { focus } from "../../base/style/focus.ts";
import { styled } from "../../base/style/styled.ts";
import {
  duration,
  fontSize,
  fontWeight,
  lineHeight,
  radius,
  space,
  theme,
} from "../../base/style/theme.stylex.ts";
import { fitsSegmented } from "./config-placement.ts";

export interface SettingRowProps {
  option: ConfigOption;
  /** Saved default value for this option on the active agent, if any. */
  defaultValue?: string;
  disabled?: boolean;
  onPick: (value: string) => void;
  /** Pin (`value`) or clear (`null`) the saved default for this option. */
  onToggleDefault?: (value: string | null) => void;
  /** The description of the choice under the pointer or keyboard, or `undefined` when it leaves. */
  onDescribe: (text: string | undefined) => void;
}

export function SettingRow({
  option,
  defaultValue,
  disabled = false,
  onPick,
  onToggleDefault,
  onDescribe,
}: SettingRowProps) {
  const id = useId();
  const segmented = fitsSegmented(option.options);
  const currentIsDefault = defaultValue !== undefined && defaultValue === option.currentValue;
  const defaultName =
    defaultValue !== undefined
      ? option.options.find((c) => c.value === defaultValue)?.name
      : undefined;
  return (
    <fieldset {...styled("setting-row", styles.row)}>
      <div {...stylex.props(styles.header)}>
        <legend {...stylex.props(styles.label)}>{option.name}</legend>
        {onToggleDefault && !disabled && (
          <span {...stylex.props(styles.pinArea)}>
            {defaultName && (
              <span {...stylex.props(styles.defaultTag)}>
                {currentIsDefault ? "default" : `default: ${defaultName}`}
              </span>
            )}
            <button
              type="button"
              aria-label={
                currentIsDefault
                  ? `Unpin ${option.name} default`
                  : `Pin current ${option.name} as default`
              }
              aria-pressed={currentIsDefault}
              title={
                currentIsDefault
                  ? "Clear saved default"
                  : `Pin current ${option.name.toLowerCase()} as default for new sessions`
              }
              onClick={() => onToggleDefault(currentIsDefault ? null : option.currentValue)}
              {...stylex.props(styles.pinButton, focus.ring, currentIsDefault && styles.pinActive)}
            >
              <AppIcon name="pin" size={12} />
            </button>
          </span>
        )}
      </div>
      <div {...stylex.props(segmented ? styles.track : styles.list)}>
        {option.options.map((choice, index) => (
          <Choice
            key={choice.value}
            descriptionId={`${id}-${index}`}
            choice={choice}
            selected={choice.value === option.currentValue}
            segmented={segmented}
            disabled={disabled}
            onPick={onPick}
            onDescribe={onDescribe}
          />
        ))}
      </div>
    </fieldset>
  );
}

interface ChoiceProps {
  descriptionId: string;
  choice: ConfigOptionChoice;
  selected: boolean;
  segmented: boolean;
  disabled: boolean;
  onPick: (value: string) => void;
  onDescribe: (text: string | undefined) => void;
}

function Choice({
  descriptionId,
  choice,
  selected,
  segmented,
  disabled,
  onPick,
  onDescribe,
}: ChoiceProps) {
  const describe = () => onDescribe(choice.description);
  const leave = () => onDescribe(undefined);
  return (
    <button
      type="button"
      aria-pressed={selected}
      aria-describedby={choice.description ? descriptionId : undefined}
      disabled={disabled}
      onClick={() => onPick(choice.value)}
      onMouseEnter={describe}
      onFocus={describe}
      onMouseLeave={leave}
      onBlur={leave}
      {...stylex.props(
        segmented ? styles.segment : styles.item,
        focus.ring,
        selected && (segmented ? styles.segmentSelected : styles.itemSelected),
      )}
    >
      {!segmented && (
        <span aria-hidden="true" {...stylex.props(styles.check)}>
          {selected && <AppIcon name="check" size={12} />}
        </span>
      )}
      <span {...stylex.props(styles.choiceName)}>{choice.name}</span>
      {choice.description && (
        <span id={descriptionId} hidden>
          {choice.description}
        </span>
      )}
    </button>
  );
}

const styles = stylex.create({
  row: {
    display: "flex",
    flexDirection: "column",
    gap: space.xs,
    minWidth: 0,
    marginBlock: 0,
    marginInline: 0,
    paddingBlock: space.xs,
    paddingInline: space.sm,
    borderWidth: 0,
  },
  header: {
    display: "flex",
    alignItems: "center",
    justifyContent: "space-between",
    gap: space.sm,
  },
  label: {
    float: "left",
    paddingBlock: 0,
    paddingInline: 0,
    color: theme.textMuted,
    fontSize: fontSize.xs,
    fontWeight: fontWeight.medium,
    lineHeight: lineHeight.tight,
  },
  pinArea: {
    display: "inline-flex",
    alignItems: "center",
    gap: space.xs,
    flexShrink: 0,
  },
  defaultTag: {
    color: theme.textMuted,
    fontSize: fontSize.xs,
    lineHeight: lineHeight.tight,
  },
  pinButton: {
    display: "inline-flex",
    alignItems: "center",
    justifyContent: "center",
    width: 20,
    height: 20,
    paddingBlock: 0,
    paddingInline: 0,
    borderWidth: 0,
    borderRadius: radius.sm,
    backgroundColor: { default: "transparent", ":hover": theme.surfaceHover },
    color: { default: theme.textMuted, ":hover": theme.text },
    cursor: "pointer",
    transitionProperty: "background-color, color",
    transitionDuration: duration.fast,
  },
  pinActive: {
    color: { default: theme.accentStrong, ":hover": theme.accentStrong },
  },
  track: {
    display: "flex",
    gap: space.xxs,
    paddingBlock: space.xxs,
    paddingInline: space.xxs,
    borderWidth: 1,
    borderStyle: "solid",
    borderColor: theme.border,
    borderRadius: radius.md,
    backgroundColor: theme.canvas,
  },
  segment: {
    display: "inline-flex",
    alignItems: "center",
    justifyContent: "center",
    flexGrow: 1,
    flexShrink: 1,
    flexBasis: "auto",
    minWidth: 0,
    paddingBlock: space.xxs,
    paddingInline: space.sm,
    borderWidth: 0,
    borderRadius: radius.sm,
    backgroundColor: { default: "transparent", ":hover": theme.surfaceHover },
    color: { default: theme.textMuted, ":hover": theme.text },
    fontFamily: theme.sans,
    fontSize: fontSize.xs,
    fontWeight: fontWeight.medium,
    lineHeight: lineHeight.snug,
    whiteSpace: "nowrap",
    cursor: { default: "pointer", ":disabled": "default" },
    opacity: { default: 1, ":disabled": 0.45 },
    transitionProperty: "background-color, color",
    transitionDuration: duration.fast,
  },
  segmentSelected: {
    backgroundColor: { default: theme.surfaceHover, ":hover": theme.surfaceHover },
    color: { default: theme.text, ":hover": theme.text },
  },
  list: {
    display: "flex",
    flexDirection: "column",
  },
  item: {
    display: "flex",
    alignItems: "center",
    gap: space.sm,
    paddingBlock: space.xxs,
    paddingInline: 0,
    borderWidth: 0,
    borderRadius: radius.sm,
    backgroundColor: { default: "transparent", ":hover": theme.surfaceHover },
    color: { default: theme.textBody, ":hover": theme.text },
    fontFamily: theme.sans,
    fontSize: fontSize.xs,
    fontWeight: fontWeight.medium,
    lineHeight: lineHeight.snug,
    textAlign: "start",
    cursor: { default: "pointer", ":disabled": "default" },
    opacity: { default: 1, ":disabled": 0.45 },
  },
  itemSelected: {
    color: theme.text,
  },
  check: {
    display: "inline-flex",
    alignItems: "center",
    justifyContent: "center",
    width: space.md,
    flexShrink: 0,
    color: theme.accentStrong,
  },
  choiceName: {
    minWidth: 0,
    overflow: "hidden",
    textOverflow: "ellipsis",
  },
});
