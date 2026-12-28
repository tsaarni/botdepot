/**
 * Composer button and popover for the session's settings that are neither the model nor the mode,
 * such as Kiro's Autopilot and Approve for me (`placeConfigOptions`).
 */

import * as stylex from "@stylexjs/stylex";
import { memo, useEffect, useRef, useState } from "react";
import type { ConfigOption } from "../../../protocol/ws-ui.ts";
import { looks } from "../../base/style/looks.ts";
import { styled } from "../../base/style/styled.ts";
import { space } from "../../base/style/theme.stylex.ts";
import { AppIcon } from "../../ui/app-icon.tsx";
import { Button } from "../../ui/button.tsx";
import { PickerPopover, usePicker } from "../../ui/picker-popover.tsx";
import { describeSettings } from "./config-placement.ts";
import { DescriptionFooter } from "./description-footer.tsx";
import { SettingRow } from "./setting-row.tsx";

/** Footer text until a choice is under the pointer or keyboard; no setting has a current description. */
const PLACEHOLDER = "Point at a choice to see what it does.";

export interface SessionSettingsProps {
  options: ConfigOption[];
  /** Saved default values for the active agent, by config option id. */
  configDefaults?: Record<string, string>;
  onSetConfig: (configId: string, value: string) => void;
  onSetDefault?: (configId: string, value: string | null) => void;
}

export const SessionSettings = memo(function SessionSettings({
  options,
  configDefaults,
  onSetConfig,
  onSetDefault,
}: SessionSettingsProps) {
  const [hint, setHint] = useState<string | undefined>();
  const { open, toggle, rootRef, triggerRef } = usePicker(() => setHint(undefined));
  const rowsRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    rowsRef.current?.querySelector<HTMLElement>('[tabindex="0"], button:not(:disabled)')?.focus();
  }, [open]);

  const hasDescriptions = options.some((o) => o.options.some((c) => c.description));

  return (
    <div ref={rootRef} data-ui-spot="session-settings" {...styled("session-settings", styles.root)}>
      <Button
        ref={triggerRef}
        variant="icon"
        size="small"
        aria-label="Session settings"
        aria-haspopup="dialog"
        aria-expanded={open}
        title={`Session settings: ${describeSettings(options)}`}
        onClick={toggle}
      >
        <AppIcon name="settings" />
      </Button>
      {open && (
        <PickerPopover
          name="session-settings-menu"
          label="Session settings"
          placement="above-start"
        >
          <div {...stylex.props(looks.caps, styles.heading)}>Session settings</div>
          <div ref={rowsRef} {...stylex.props(styles.rows)}>
            {options.map((opt) => (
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
          {hasDescriptions && <DescriptionFooter text={hint ?? PLACEHOLDER} />}
        </PickerPopover>
      )}
    </div>
  );
});

const styles = stylex.create({
  root: {
    position: "relative",
    display: "inline-flex",
    alignItems: "center",
  },
  heading: {
    paddingBlock: `${space.xs} ${space.sm}`,
    paddingInline: space.sm,
  },
  rows: {
    flexShrink: 1,
    minHeight: 0,
    overflowY: "auto",
    overscrollBehavior: "contain",
    scrollbarWidth: "thin",
  },
});
