/**
 * Composer button and popover for the session's settings that are neither the model nor the mode,
 * such as Kiro's Autopilot and Approve for me (`placeConfigOptions`).
 */
import * as stylex from "@stylexjs/stylex";
import { memo, useCallback, useEffect, useRef, useState } from "react";
import type { ConfigOption } from "../../protocol/ws-ui.ts";
import { describeSettings } from "../config-placement.ts";
import { AppIcon } from "../controls/app-icon.tsx";
import { Button } from "../controls/button.tsx";
import { styled } from "../style/styled.ts";
import {
  fontSize,
  fontWeight,
  letterSpacing,
  lineHeight,
  space,
  theme,
} from "../style/theme.stylex.ts";
import { usePopoverDismiss } from "../use-popover-dismiss.ts";
import { DescriptionFooter } from "./description-footer.tsx";
import { PickerPopover } from "./picker-popover.tsx";
import { SettingRow } from "./setting-row.tsx";

/** Footer text until a choice is under the pointer or keyboard; no setting has a current description. */
const PLACEHOLDER = "Point at a choice to see what it does.";

export interface SessionSettingsProps {
  options: ConfigOption[];
  /** Saved default values for the active agent, by config option id. */
  configDefaults?: Record<string, string>;
  /** The session has ended. */
  disabled: boolean;
  onSetConfig: (configId: string, value: string) => void;
  onSetDefault?: (configId: string, value: string | null) => void;
}

export const SessionSettings = memo(function SessionSettings({
  options,
  configDefaults,
  disabled,
  onSetConfig,
  onSetDefault,
}: SessionSettingsProps) {
  const [open, setOpen] = useState(false);
  const [hint, setHint] = useState<string | undefined>();
  const rootRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const rowsRef = useRef<HTMLDivElement>(null);

  const close = useCallback((returnFocus: boolean) => {
    setOpen(false);
    setHint(undefined);
    if (returnFocus) triggerRef.current?.focus();
  }, []);
  usePopoverDismiss(open, rootRef, close);

  useEffect(() => {
    if (!open || disabled) return;
    rowsRef.current?.querySelector<HTMLElement>('[tabindex="0"], button:not(:disabled)')?.focus();
  }, [open, disabled]);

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
        disabled={disabled}
        title={`Session settings: ${describeSettings(options)}`}
        onClick={() => (open ? close(false) : setOpen(true))}
      >
        <AppIcon name="settings" />
      </Button>
      {open && !disabled && (
        <PickerPopover
          name="session-settings-menu"
          label="Session settings"
          placement="above-start"
        >
          <div {...stylex.props(styles.heading)}>Session settings</div>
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
    color: theme.textMuted,
    fontSize: fontSize.xs,
    fontWeight: fontWeight.semibold,
    letterSpacing: letterSpacing.caps,
    lineHeight: lineHeight.tight,
    textTransform: "uppercase",
  },
  rows: {
    flexShrink: 1,
    minHeight: 0,
    overflowY: "auto",
    overscrollBehavior: "contain",
    scrollbarWidth: "thin",
  },
});
