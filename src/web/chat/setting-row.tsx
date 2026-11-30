/**
 * One select option as a labeled row: a segmented control when its choices fit on one line, else a
 * short list. Used for model settings such as effort and for session settings.
 */
import * as stylex from "@stylexjs/stylex";
import { useId } from "react";
import type { ConfigOption, ConfigOptionChoice } from "../../protocol/ws-ui.ts";
import { fitsSegmented } from "../config-placement.ts";
import { AppIcon } from "../controls/app-icon.tsx";
import { focus } from "../style/focus.ts";
import { styled } from "../style/styled.ts";
import {
  duration,
  fontSize,
  fontWeight,
  lineHeight,
  radius,
  space,
  theme,
} from "../style/theme.stylex.ts";

export interface SettingRowProps {
  option: ConfigOption;
  disabled?: boolean;
  onPick: (value: string) => void;
  /** The description of the choice under the pointer or keyboard, or `undefined` when it leaves. */
  onDescribe: (text: string | undefined) => void;
}

export function SettingRow({ option, disabled = false, onPick, onDescribe }: SettingRowProps) {
  const id = useId();
  const segmented = fitsSegmented(option.options);
  return (
    <fieldset {...styled("setting-row", styles.row)}>
      <legend {...stylex.props(styles.label)}>{option.name}</legend>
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
      {(selected || !segmented) && (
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
  label: {
    float: "left",
    width: "100%",
    paddingBlock: 0,
    paddingInline: 0,
    color: theme.textMuted,
    fontSize: fontSize.xs,
    fontWeight: fontWeight.medium,
    lineHeight: lineHeight.tight,
  },
  track: {
    display: "flex",
    gap: space.xxs,
    paddingBlock: space.xxs,
    paddingInline: space.xxs,
    borderWidth: 1,
    borderStyle: "solid",
    borderColor: theme.borderControl,
    borderRadius: radius.md,
    backgroundColor: theme.surface,
  },
  segment: {
    display: "inline-flex",
    alignItems: "center",
    justifyContent: "center",
    gap: space.xxs,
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
    backgroundColor: { default: theme.accentSurface, ":hover": theme.accentSurface },
    color: { default: theme.accentStrong, ":hover": theme.accentStrong },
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
