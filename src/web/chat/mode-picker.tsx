/** Composer picker for the session mode: a one-line, searchable list with a description footer. */
import * as stylex from "@stylexjs/stylex";
import { memo, useCallback, useRef, useState } from "react";
import type { ConfigOption } from "../../protocol/ws-ui.ts";
import { currentChoiceName } from "../config-placement.ts";
import { styled } from "../style/styled.ts";
import { usePopoverDismiss } from "../use-popover-dismiss.ts";
import { DescriptionFooter } from "./description-footer.tsx";
import { OptionList } from "./option-list.tsx";
import { PickerPopover } from "./picker-popover.tsx";
import { PickerTrigger } from "./picker-trigger.tsx";

export interface ModePickerProps {
  option: ConfigOption;
  /** Saved default value for this option on the active agent, if any. */
  defaultValue?: string;
  disabled?: boolean;
  onSetConfig: (configId: string, value: string) => void;
  onSetDefault?: (configId: string, value: string | null) => void;
}

export const ModePicker = memo(function ModePicker({
  option,
  defaultValue,
  disabled = false,
  onSetConfig,
  onSetDefault,
}: ModePickerProps) {
  const [open, setOpen] = useState(false);
  const [hint, setHint] = useState<string | undefined>();
  const rootRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);

  const close = useCallback((returnFocus: boolean) => {
    setOpen(false);
    setHint(undefined);
    if (returnFocus) triggerRef.current?.focus();
  }, []);
  usePopoverDismiss(open, rootRef, close);

  const label = currentChoiceName(option);
  const hasDescriptions = option.options.some((c) => c.description);
  const currentDescription = option.options.find(
    (c) => c.value === option.currentValue,
  )?.description;

  return (
    <div ref={rootRef} data-ui-spot="mode-picker" {...styled("mode-picker", styles.root)}>
      <PickerTrigger
        name="mode-trigger"
        icon="mode"
        label={label}
        ariaLabel={`${option.name}: ${label}`}
        open={open}
        disabled={disabled}
        iconOnlyWhenSmall
        buttonRef={triggerRef}
        onClick={() => (open ? close(false) : setOpen(true))}
      />
      {open && !disabled && (
        <PickerPopover name="mode-menu" label={option.name} placement="above-start">
          <OptionList
            option={option}
            defaultValue={defaultValue}
            onPick={(value) => {
              onSetConfig(option.id, value);
              close(true);
            }}
            onToggleDefault={onSetDefault ? (v) => onSetDefault(option.id, v) : undefined}
            onDescribe={setHint}
          />
          {hasDescriptions && <DescriptionFooter text={hint ?? currentDescription} />}
        </PickerPopover>
      )}
    </div>
  );
});

const styles = stylex.create({
  root: {
    position: "relative",
    minWidth: 0,
  },
});
