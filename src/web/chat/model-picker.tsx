/**
 * Composer picker for the model and the settings that configure it (effort, speed, thinking): a
 * searchable one-line model list with the settings below it and one description footer.
 */
import * as stylex from "@stylexjs/stylex";
import { memo, useCallback, useRef, useState } from "react";
import type { ConfigOption } from "../../protocol/ws-ui.ts";
import { currentChoiceName, describeSettings } from "../config-placement.ts";
import { styled } from "../style/styled.ts";
import { space, theme } from "../style/theme.stylex.ts";
import { usePopoverDismiss } from "../use-popover-dismiss.ts";
import { DescriptionFooter } from "./description-footer.tsx";
import { OptionList } from "./option-list.tsx";
import { PickerPopover } from "./picker-popover.tsx";
import { PickerTrigger } from "./picker-trigger.tsx";
import { SettingRow } from "./setting-row.tsx";

export interface ModelPickerProps {
  model: ConfigOption;
  /** Options that configure the model, shown below the list (`placeConfigOptions`). */
  settings: ConfigOption[];
  /** Saved default values for the active agent, by config option id. */
  configDefaults?: Record<string, string>;
  disabled?: boolean;
  onSetConfig: (configId: string, value: string) => void;
  onSetDefault?: (configId: string, value: string | null) => void;
}

export const ModelPicker = memo(function ModelPicker({
  model,
  settings,
  configDefaults,
  disabled = false,
  onSetConfig,
  onSetDefault,
}: ModelPickerProps) {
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

  const label = currentChoiceName(model);
  const detail = settings.map(currentChoiceName).join(" · ");
  const ariaLabel = settings.length
    ? `${model.name}: ${label}, ${describeSettings(settings)}`
    : `${model.name}: ${label}`;
  const hasDescriptions = [model, ...settings].some((o) => o.options.some((c) => c.description));
  const currentDescription = model.options.find((c) => c.value === model.currentValue)?.description;

  function pickModel(value: string) {
    onSetConfig(model.id, value);
    // With settings below the list, stay open so effort can follow the model.
    if (settings.length === 0) close(true);
  }

  return (
    <div ref={rootRef} data-ui-spot="model-picker" {...styled("model-picker", styles.root)}>
      <PickerTrigger
        name="model-trigger"
        icon="model"
        label={label}
        detail={detail}
        ariaLabel={ariaLabel}
        open={open}
        disabled={disabled}
        buttonRef={triggerRef}
        onClick={() => (open ? close(false) : setOpen(true))}
      />
      {open && !disabled && (
        <PickerPopover name="model-menu" label={model.name} placement="above-start">
          <OptionList
            option={model}
            defaultValue={configDefaults?.[model.id]}
            onPick={pickModel}
            onToggleDefault={onSetDefault ? (v) => onSetDefault(model.id, v) : undefined}
            onDescribe={setHint}
          />
          {settings.length > 0 && (
            <div {...styled("model-settings", styles.settings)}>
              {settings.map((opt) => (
                <SettingRow
                  key={opt.id}
                  option={opt}
                  defaultValue={configDefaults?.[opt.id]}
                  onPick={(value) => onSetConfig(opt.id, value)}
                  onToggleDefault={onSetDefault ? (v) => onSetDefault(opt.id, v) : undefined}
                  onDescribe={setHint}
                />
              ))}
            </div>
          )}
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
  settings: {
    flexShrink: 0,
    marginTop: space.xs,
    paddingTop: space.xs,
    borderTopWidth: 1,
    borderTopStyle: "solid",
    borderTopColor: theme.border,
  },
});
