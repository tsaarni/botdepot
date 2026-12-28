/**
 * Composer picker for the model or the mode: a searchable one-line list, the settings that
 * configure the model below it (effort, speed, thinking), and one description footer.
 */
import * as stylex from "@stylexjs/stylex";
import { memo, useState } from "react";
import type { ConfigOption } from "../../../protocol/ws-ui.ts";
import { styled } from "../../base/style/styled.ts";
import { space, theme } from "../../base/style/theme.stylex.ts";
import { InlinePopover, useInlinePopover } from "../../ui/inline-popover.tsx";
import { currentChoiceName, describeSettings } from "./config-placement.ts";
import { DescriptionFooter } from "./description-footer.tsx";
import { OptionList } from "./option-list.tsx";
import { PickerTrigger } from "./picker-trigger.tsx";
import { SettingRow } from "./setting-row.tsx";

export interface ConfigPickerProps {
  kind: "model" | "mode";
  uiSpot: "model-picker" | "mode-picker";
  option: ConfigOption;
  /** Options that configure the model, shown below the list (`placeConfigOptions`). */
  settings?: ConfigOption[];
  /** Saved default values for the active agent, by config option id. */
  configDefaults?: Record<string, string>;
  onSetConfig: (configId: string, value: string) => void;
  onSetDefault?: (configId: string, value: string | null) => void;
}

export const ConfigPicker = memo(function ConfigPicker({
  kind,
  uiSpot,
  option,
  settings = [],
  configDefaults,
  onSetConfig,
  onSetDefault,
}: ConfigPickerProps) {
  const [hint, setHint] = useState<string | undefined>();
  const { open, close, toggle, rootRef, triggerRef } = useInlinePopover(() => setHint(undefined));

  const label = currentChoiceName(option);
  const detail = settings.map(currentChoiceName).join(" · ");
  const ariaLabel = settings.length
    ? `${option.name}: ${label}, ${describeSettings(settings)}`
    : `${option.name}: ${label}`;
  const hasDescriptions = [option, ...settings].some((o) => o.options.some((c) => c.description));
  const currentDescription = option.options.find(
    (c) => c.value === option.currentValue,
  )?.description;

  function pick(value: string) {
    onSetConfig(option.id, value);
    // With settings below the list, stay open so effort can follow the model.
    if (settings.length === 0) close(true);
  }

  return (
    <div ref={rootRef} data-ui-spot={uiSpot} {...styled(`${kind}-picker`, styles.root)}>
      <PickerTrigger
        name={`${kind}-trigger`}
        icon={kind}
        label={label}
        detail={detail}
        ariaLabel={ariaLabel}
        open={open}
        iconOnlyWhenSmall={kind === "mode"}
        buttonRef={triggerRef}
        onClick={toggle}
      />
      {open && (
        <InlinePopover className={`${kind}-menu`} label={option.name} placement="above-start">
          <OptionList
            option={option}
            defaultValue={configDefaults?.[option.id]}
            onPick={pick}
            onToggleDefault={onSetDefault ? (v) => onSetDefault(option.id, v) : undefined}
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
        </InlinePopover>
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
