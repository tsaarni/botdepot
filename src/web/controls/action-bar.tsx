/**
 * `ActionBar`, a row of icon-only actions with a slot budget: when the actions do not fit, the
 * most important ones stay as buttons and the rest move into a `⋯` menu.
 */
import * as stylex from "@stylexjs/stylex";
import { Fragment, useCallback, useState } from "react";
import { focus } from "../style/focus.ts";
import { fontSize, lineHeight, radius, sizes, space, theme } from "../style/theme.stylex.ts";
import { AppIcon, type AppIconName } from "./app-icon.tsx";
import { IconAction } from "./icon-action.tsx";
import { Popover } from "./popover.tsx";

export interface BarAction {
  /** Unique within the bar; also the button's semantic class name. */
  id: string;
  icon: AppIconName;
  /** The button's tooltip and accessible label. */
  label: string;
  /** The item's text when it sits in the `⋯` menu. */
  menuLabel: string;
  /** Lower stays visible first when the budget is short. */
  priority: number;
  /**
   * Runs the action. `anchor` is the button that was pressed, or the `⋯` button for a menu item,
   * so a confirmation can hang from something still on screen.
   */
  onRun: (anchor: HTMLElement) => void;
  disabled?: boolean;
  /** `danger` turns the icon red on hover and puts the menu item after a divider. */
  tone?: "default" | "danger";
}

/**
 * The actions in `actions` in display order, taking exactly `budget` slots so bars in a list line
 * up in columns. A `null` entry holds its slot empty while every action fits. When they do not,
 * the `budget - 1` lowest-priority-number actions stay as buttons (keeping their order) and the
 * rest go into the `⋯` menu in the last slot.
 */
export function ActionBar({
  actions,
  budget,
  label,
}: {
  actions: readonly (BarAction | null)[];
  budget: number;
  /** Names the group and its `⋯` menu for screen readers. */
  label: string;
}) {
  const [menuAnchor, setMenuAnchor] = useState<HTMLElement | null>(null);
  const closeMenu = useCallback(() => setMenuAnchor(null), []);

  const present = actions.filter((a): a is BarAction => a !== null);
  const fits = actions.length <= budget;
  let slots: (BarAction | null)[];
  let overflow: BarAction[] = [];
  if (fits) {
    slots = [...Array<null>(budget - actions.length).fill(null), ...actions];
  } else {
    const kept = new Set(
      [...present]
        .sort((a, b) => a.priority - b.priority)
        .slice(0, budget - 1)
        .map((a) => a.id),
    );
    const shown = present.filter((a) => kept.has(a.id));
    overflow = present.filter((a) => !kept.has(a.id));
    slots = [...Array<null>(budget - 1 - shown.length).fill(null), ...shown];
  }
  const menuItems = [
    ...overflow.filter((a) => a.tone !== "danger"),
    ...overflow.filter((a) => a.tone === "danger"),
  ];

  return (
    // biome-ignore lint/a11y/useSemanticElements: a group of buttons, not a form fieldset.
    <span role="group" aria-label={label} {...stylex.props(styles.bar)}>
      {slots.map((a, i) =>
        a ? (
          <IconAction
            key={a.id}
            icon={a.icon}
            label={a.label}
            className={a.id}
            disabled={a.disabled}
            tone={a.tone}
            onClick={(ev) => a.onRun(ev.currentTarget)}
          />
        ) : (
          // biome-ignore lint/suspicious/noArrayIndexKey: empty slots have no identity.
          <span key={`slot-${i}`} {...stylex.props(styles.slot)} />
        ),
      )}
      {!fits &&
        (overflow.length > 0 ? (
          <IconAction
            icon="more"
            label={`More actions for ${label}`}
            className="action-bar-more"
            expanded={menuAnchor !== null}
            onClick={(ev) => {
              const anchor = ev.currentTarget;
              setMenuAnchor((current) => (current ? null : anchor));
            }}
          />
        ) : (
          <span {...stylex.props(styles.slot)} />
        ))}
      {menuAnchor && (
        <Popover
          anchor={menuAnchor}
          onClose={closeMenu}
          role="menu"
          ariaLabel={`More actions for ${label}`}
          className="action-bar-menu"
          compact
        >
          {menuItems.map((a, i) => (
            <Fragment key={a.id}>
              {a.tone === "danger" && i > 0 && menuItems[i - 1].tone !== "danger" && (
                <hr {...stylex.props(styles.divider)} />
              )}
              <button
                type="button"
                role="menuitem"
                disabled={a.disabled}
                title={a.disabled ? a.label : undefined}
                onClick={() => {
                  setMenuAnchor(null);
                  a.onRun(menuAnchor);
                }}
                {...stylex.props(styles.item, a.tone === "danger" && styles.itemDanger, focus.ring)}
              >
                <AppIcon name={a.icon} size={14} />
                {a.menuLabel}
              </button>
            </Fragment>
          ))}
        </Popover>
      )}
    </span>
  );
}

const styles = stylex.create({
  bar: {
    display: "inline-flex",
    alignItems: "center",
    gap: space.xxs,
    flexShrink: 0,
  },
  slot: {
    flexShrink: 0,
    width: sizes.controlSmall,
    height: sizes.controlSmall,
  },
  item: {
    display: "flex",
    alignItems: "center",
    gap: space.sm,
    width: "100%",
    paddingBlock: space.xs,
    paddingInline: space.sm,
    borderWidth: 0,
    borderRadius: radius.sm,
    backgroundColor: { default: "transparent", ":hover:enabled": theme.surfaceHover },
    color: { default: theme.textBody, ":hover:enabled": theme.text },
    opacity: { default: 1, ":disabled": 0.45 },
    fontFamily: "inherit",
    fontSize: fontSize.sm,
    lineHeight: lineHeight.normal,
    whiteSpace: "nowrap",
    cursor: { default: "pointer", ":disabled": "default" },
    textAlign: "left",
  },
  itemDanger: {
    color: { default: theme.error, ":hover:enabled": theme.error },
    backgroundColor: { default: "transparent", ":hover:enabled": theme.errorSurface },
  },
  divider: {
    height: 1,
    borderWidth: 0,
    backgroundColor: theme.border,
    marginBlock: space.xs,
    marginInline: space.xs,
  },
});
