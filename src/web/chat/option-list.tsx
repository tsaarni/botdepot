/**
 * One-line, keyboard-driven list of a select option's choices, with the agent's group headings and
 * a search field when the list is long. The model and mode pickers use it.
 */
import * as stylex from "@stylexjs/stylex";
import { type KeyboardEvent, useId, useLayoutEffect, useRef, useState } from "react";
import type { ConfigOption, ConfigOptionChoice } from "../../protocol/ws-ui.ts";
import { filterChoices, groupChoices, SEARCH_THRESHOLD } from "../config-placement.ts";
import { AppIcon } from "../controls/app-icon.tsx";
import { styled } from "../style/styled.ts";
import {
  duration,
  fontSize,
  fontWeight,
  letterSpacing,
  lineHeight,
  radius,
  space,
  theme,
} from "../style/theme.stylex.ts";

export interface OptionListProps {
  option: ConfigOption;
  onPick: (value: string) => void;
  /** The description of the choice under the pointer or the keyboard, or `undefined` for none. */
  onDescribe: (text: string | undefined) => void;
}

export function OptionList({ option, onPick, onDescribe }: OptionListProps) {
  const id = useId();
  const searchable = option.options.length > SEARCH_THRESHOLD;
  const [query, setQuery] = useState("");
  const [activeIndex, setActiveIndex] = useState(() =>
    Math.max(
      0,
      option.options.findIndex((c) => c.value === option.currentValue),
    ),
  );
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);

  const shown = filterChoices(option.options, query);
  const active = shown.length === 0 ? -1 : Math.min(activeIndex, shown.length - 1);
  const optionId = (index: number) => `${id}-${index}`;

  // Opening the picker moves the keyboard into it.
  useLayoutEffect(() => {
    (inputRef.current ?? listRef.current)?.focus({ preventScroll: true });
  }, []);

  useLayoutEffect(() => {
    if (active < 0) return;
    listRef.current
      ?.querySelector(`#${CSS.escape(optionId(active))}`)
      ?.scrollIntoView({ block: "nearest" });
  });

  function activate(index: number) {
    setActiveIndex(index);
    onDescribe(shown[index]?.description);
  }

  function onKeyDown(e: KeyboardEvent<HTMLElement>) {
    if (shown.length === 0) return;
    switch (e.key) {
      case "ArrowDown":
        activate((active + 1) % shown.length);
        break;
      case "ArrowUp":
        activate((active - 1 + shown.length) % shown.length);
        break;
      case "Home":
        if (searchable) return;
        activate(0);
        break;
      case "End":
        if (searchable) return;
        activate(shown.length - 1);
        break;
      case "Enter":
        if (e.nativeEvent.isComposing) return;
        onPick(shown[active].value);
        break;
      default:
        return;
    }
    e.preventDefault();
  }

  const listboxId = `${id}-list`;
  /** The element that holds keyboard focus names the active row. */
  const focusOwner = {
    "aria-activedescendant": active >= 0 ? optionId(active) : undefined,
    onKeyDown,
  };

  let index = -1;
  const rows = groupChoices(shown).map((group, g) => {
    const headingId = `${id}-group-${g}`;
    const items = group.choices.map((choice) => {
      index += 1;
      return (
        <ChoiceRow
          key={choice.value}
          id={optionId(index)}
          index={index}
          choice={choice}
          current={choice.value === option.currentValue}
          active={index === active}
          onHover={activate}
          onPick={onPick}
        />
      );
    });
    if (!group.name) return items;
    return (
      // biome-ignore lint/a11y/useSemanticElements: a listbox groups options with role="group"; a fieldset cannot be inside one.
      <div key={headingId} role="group" aria-labelledby={headingId}>
        <div id={headingId} {...stylex.props(styles.groupHeading)}>
          {group.name}
        </div>
        {items}
      </div>
    );
  });

  return (
    <div {...styled("option-list", styles.root)}>
      {searchable ? (
        <div {...stylex.props(styles.search)}>
          <span aria-hidden="true" {...stylex.props(styles.searchIcon)}>
            <AppIcon name="search" />
          </span>
          <input
            ref={inputRef}
            {...focusOwner}
            type="text"
            role="combobox"
            aria-label={`Search ${option.name}`}
            aria-expanded="true"
            aria-controls={listboxId}
            aria-autocomplete="list"
            autoComplete="off"
            spellCheck={false}
            placeholder={option.name}
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setActiveIndex(0);
            }}
            {...stylex.props(styles.searchInput)}
          />
        </div>
      ) : (
        <div {...stylex.props(styles.heading)}>{option.name}</div>
      )}
      <div
        ref={listRef}
        id={listboxId}
        role="listbox"
        aria-label={option.name}
        {...(searchable ? {} : { ...focusOwner, tabIndex: 0 })}
        onMouseLeave={() => onDescribe(undefined)}
        {...stylex.props(styles.list)}
      >
        {rows}
        {shown.length === 0 && <div {...stylex.props(styles.empty)}>No matches</div>}
      </div>
    </div>
  );
}

interface ChoiceRowProps {
  id: string;
  index: number;
  choice: ConfigOptionChoice;
  /** The option's current value. */
  current: boolean;
  /** Under the pointer or the keyboard. */
  active: boolean;
  onHover: (index: number) => void;
  onPick: (value: string) => void;
}

function ChoiceRow({ id, index, choice, current, active, onHover, onPick }: ChoiceRowProps) {
  const descriptionId = `${id}-description`;
  return (
    <div
      id={id}
      role="option"
      tabIndex={-1}
      aria-selected={current}
      aria-describedby={choice.description ? descriptionId : undefined}
      // Keep focus in the search field or list while picking with the pointer.
      onMouseDown={(e) => e.preventDefault()}
      onMouseMove={() => !active && onHover(index)}
      onClick={() => onPick(choice.value)}
      onKeyDown={(e) => e.key === "Enter" && onPick(choice.value)}
      {...stylex.props(styles.row, active && styles.rowActive, current && styles.rowCurrent)}
    >
      <span aria-hidden="true" {...stylex.props(styles.check)}>
        {current && <AppIcon name="check" />}
      </span>
      <span {...stylex.props(styles.name)}>{choice.name}</span>
      {choice.description && (
        <span id={descriptionId} hidden>
          {choice.description}
        </span>
      )}
    </div>
  );
}

const styles = stylex.create({
  root: {
    display: "flex",
    flexDirection: "column",
    flexGrow: 1,
    flexShrink: 1,
    minHeight: 0,
  },
  heading: {
    paddingBlock: `${space.xs} ${space.sm}`,
    paddingInlineStart: `calc(${space.sm} + ${space.md} + ${space.sm})`,
    paddingInlineEnd: space.sm,
    color: theme.textMuted,
    fontSize: fontSize.xs,
    fontWeight: fontWeight.semibold,
    letterSpacing: letterSpacing.caps,
    lineHeight: lineHeight.tight,
    textTransform: "uppercase",
  },
  search: {
    display: "flex",
    alignItems: "center",
    gap: space.sm,
    marginBottom: space.xs,
    paddingBlock: space.xs,
    paddingInline: space.sm,
    borderBottomWidth: 1,
    borderBottomStyle: "solid",
    borderBottomColor: theme.border,
  },
  searchIcon: {
    display: "inline-flex",
    width: space.md,
    justifyContent: "center",
    color: theme.textMuted,
    flexShrink: 0,
  },
  searchInput: {
    flexGrow: 1,
    minWidth: 0,
    paddingBlock: space.xxs,
    paddingInline: 0,
    borderWidth: 0,
    outlineStyle: "none",
    backgroundColor: "transparent",
    color: theme.text,
    fontFamily: theme.sans,
    fontSize: fontSize.xs,
    lineHeight: lineHeight.snug,
    "::placeholder": { color: theme.textMuted },
  },
  list: {
    flexGrow: 1,
    flexShrink: 1,
    minHeight: 0,
    overflowY: "auto",
    overscrollBehavior: "contain",
    scrollbarWidth: "thin",
    outlineStyle: "none",
  },
  groupHeading: {
    paddingBlock: `${space.sm} ${space.xxs}`,
    paddingInlineStart: `calc(${space.sm} + ${space.md} + ${space.sm})`,
    color: theme.textMuted,
    fontSize: fontSize.xs,
    fontWeight: fontWeight.semibold,
    letterSpacing: letterSpacing.caps,
    lineHeight: lineHeight.tight,
    textTransform: "uppercase",
  },
  row: {
    display: "flex",
    alignItems: "center",
    gap: space.sm,
    paddingBlock: space.xs,
    paddingInline: space.sm,
    borderRadius: radius.md,
    color: theme.textBody,
    fontSize: fontSize.xs,
    lineHeight: lineHeight.snug,
    cursor: "pointer",
    transitionProperty: "background-color, color",
    transitionDuration: duration.fast,
  },
  rowActive: {
    backgroundColor: theme.surfaceHover,
    color: theme.text,
  },
  rowCurrent: {
    color: theme.text,
  },
  check: {
    display: "inline-flex",
    alignItems: "center",
    justifyContent: "center",
    width: space.md,
    color: theme.accentStrong,
    flexShrink: 0,
  },
  name: {
    minWidth: 0,
    overflow: "hidden",
    textOverflow: "ellipsis",
    whiteSpace: "nowrap",
    fontWeight: fontWeight.medium,
  },
  empty: {
    paddingBlock: space.sm,
    paddingInlineStart: `calc(${space.sm} + ${space.md} + ${space.sm})`,
    color: theme.textMuted,
    fontSize: fontSize.xs,
  },
});
