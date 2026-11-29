/** A directory path field with live shell-style completion: a suggestion list, ghost text, and Tab. */
import * as stylex from "@stylexjs/stylex";
import { type KeyboardEvent, useId, useState } from "react";
import { AppIcon } from "../controls/app-icon.tsx";
import { applyTab, completeDir, completionParent } from "../dir-completion.ts";
import { styled } from "../style/styled.ts";
import { duration, fontSize, layer, radius, sizes, space, theme } from "../style/theme.stylex.ts";
import { useDirNames } from "../use-dir-names.ts";

/** How many suggestions the list shows at once. */
const LIST_LIMIT = 8;

export interface DirectoryInputProps {
  value: string;
  onChange: (value: string) => void;
  onSubmit: () => void;
}

/** The path field; Tab completes, arrows pick a suggestion, Enter launches. */
export function DirectoryInput({ value, onChange, onSubmit }: DirectoryInputProps) {
  const listId = useId();
  const [focused, setFocused] = useState(false);
  const [closed, setClosed] = useState(false);
  const [highlight, setHighlight] = useState(-1);

  const names = useDirNames(completionParent(value));
  const completion = completeDir(value, names);
  const shown = completion.matches.slice(0, LIST_LIMIT);
  const open = focused && !closed && shown.length > 0;
  const chosen = highlight >= 0 ? shown[highlight] : undefined;
  const single = completion.matches.length === 1 ? completion.matches[0] : undefined;
  const ghostName = chosen ?? single;
  const ghost = ghostName
    ? `${ghostName.slice(completion.partial.length)}/`
    : completion.common.slice(completion.partial.length);

  const change = (next: string) => {
    onChange(next);
    setHighlight(-1);
    setClosed(false);
  };

  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Tab" && !e.shiftKey) {
      const next = applyTab(completion, chosen);
      if (next === undefined) return;
      e.preventDefault();
      change(next);
    } else if (e.key === "ArrowDown" && shown.length > 0) {
      e.preventDefault();
      setClosed(false);
      setHighlight((h) => (h + 1) % shown.length);
    } else if (e.key === "ArrowUp" && shown.length > 0) {
      e.preventDefault();
      setClosed(false);
      setHighlight((h) => (h <= 0 ? shown.length - 1 : h - 1));
    } else if (e.key === "Escape" && open) {
      e.preventDefault();
      setClosed(true);
      setHighlight(-1);
    } else if (e.key === "Enter") {
      e.preventDefault();
      if (chosen !== undefined) change(`${completion.parent}${chosen}/`);
      else onSubmit();
    }
  };

  return (
    <div {...styled("directory-input", styles.wrap)}>
      <span aria-hidden="true" {...stylex.props(styles.icon)}>
        <AppIcon name="folder" size={14} />
      </span>
      <div {...stylex.props(styles.field)}>
        <span aria-hidden="true" {...stylex.props(styles.ghost)}>
          <span {...stylex.props(styles.ghostTyped)}>{value}</span>
          {ghost}
        </span>
        <input
          role="combobox"
          aria-label="Project directory"
          aria-expanded={open}
          aria-controls={listId}
          aria-autocomplete="list"
          aria-activedescendant={chosen !== undefined ? `${listId}-${highlight}` : undefined}
          spellCheck={false}
          autoComplete="off"
          value={value}
          onChange={(e) => change(e.target.value)}
          onKeyDown={onKeyDown}
          onFocus={() => setFocused(true)}
          onBlur={() => setFocused(false)}
          {...stylex.props(styles.input)}
        />
      </div>
      <kbd {...stylex.props(styles.hint)}>Tab</kbd>
      {open && (
        <div
          id={listId}
          role="listbox"
          aria-label="Directories"
          {...styled("directory-suggestions", styles.list)}
        >
          {shown.map((name, idx) => (
            <div
              key={name}
              id={`${listId}-${idx}`}
              role="option"
              tabIndex={-1}
              aria-selected={idx === highlight}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => change(`${completion.parent}${name}/`)}
              onKeyDown={(e) => e.key === "Enter" && change(`${completion.parent}${name}/`)}
              onMouseEnter={() => setHighlight(idx)}
              {...stylex.props(styles.option, idx === highlight && styles.optionActive)}
            >
              <AppIcon name="folder" size={14} />
              <span>
                <span {...stylex.props(styles.optionMatch)}>
                  {name.slice(0, completion.partial.length)}
                </span>
                {name.slice(completion.partial.length)}/
              </span>
            </div>
          ))}
          {completion.matches.length > shown.length && (
            <div aria-hidden="true" {...stylex.props(styles.more)}>
              {completion.matches.length - shown.length} more; keep typing
            </div>
          )}
        </div>
      )}
    </div>
  );
}

const fadeIn = stylex.keyframes({
  from: { opacity: 0, transform: "scale(0.97)" },
  to: { opacity: 1, transform: "scale(1)" },
});

const styles = stylex.create({
  wrap: {
    position: "relative",
    display: "flex",
    alignItems: "center",
    gap: space.sm,
    minHeight: sizes.control,
    paddingInline: space.md,
    borderWidth: 1,
    borderStyle: "solid",
    borderColor: { default: theme.borderControl, ":focus-within": theme.accent },
    borderRadius: radius.md,
    backgroundColor: theme.canvas,
  },
  icon: {
    display: "inline-flex",
    color: theme.textMuted,
  },
  field: {
    position: "relative",
    flex: 1,
    minWidth: 0,
    display: "grid",
  },
  ghost: {
    gridArea: "1 / 1",
    overflow: "hidden",
    whiteSpace: "pre",
    color: theme.textMuted,
    fontFamily: theme.mono,
    fontSize: fontSize.sm,
    pointerEvents: "none",
    alignSelf: "center",
  },
  ghostTyped: {
    color: "transparent",
  },
  input: {
    gridArea: "1 / 1",
    width: "100%",
    margin: 0,
    padding: 0,
    borderWidth: 0,
    outline: "none",
    backgroundColor: "transparent",
    color: theme.text,
    fontFamily: theme.mono,
    fontSize: fontSize.sm,
    alignSelf: "center",
  },
  hint: {
    paddingInline: space.xs,
    borderWidth: 1,
    borderStyle: "solid",
    borderColor: theme.border,
    borderRadius: radius.sm,
    color: theme.textMuted,
    fontFamily: theme.sans,
    fontSize: fontSize.xs,
  },
  list: {
    position: "absolute",
    top: `calc(100% + ${space.xs})`,
    insetInline: 0,
    zIndex: layer.popover,
    paddingBlock: space.xs,
    borderWidth: 1,
    borderStyle: "solid",
    borderColor: theme.border,
    borderRadius: radius.md,
    backgroundColor: theme.surface,
    boxShadow: theme.shadowRaised,
    transformOrigin: "top left",
    animationName: fadeIn,
    animationDuration: duration.fast,
    animationTimingFunction: "ease-out",
  },
  option: {
    display: "flex",
    alignItems: "center",
    gap: space.sm,
    paddingBlock: space.xs,
    paddingInline: space.md,
    color: theme.textMuted,
    fontFamily: theme.mono,
    fontSize: fontSize.sm,
    cursor: "pointer",
  },
  optionActive: {
    backgroundColor: theme.surfaceHover,
    color: theme.text,
  },
  optionMatch: {
    color: theme.text,
  },
  more: {
    paddingBlock: space.xs,
    paddingInline: space.md,
    color: theme.textMuted,
    fontSize: fontSize.xs,
  },
});
