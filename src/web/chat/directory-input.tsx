/**
 * A directory path field with live shell-style completion: recent directories, the subdirectories
 * of the typed parent, ghost text, Tab, and line editing.
 */
import * as stylex from "@stylexjs/stylex";
import { type KeyboardEvent, useId, useRef, useState } from "react";
import { type Candidate, completionAction, menuKey } from "../completion.ts";
import { AppIcon } from "../controls/app-icon.tsx";
import { handleLineEditingKey } from "../line-editor.ts";
import { completePath, completionParent, entryText, tabCompletion } from "../path-completion.ts";
import { matchRecentDirs, type RecentDir } from "../recent-dirs.ts";
import { styled } from "../style/styled.ts";
import { fontSize, radius, sizes, space, theme } from "../style/theme.stylex.ts";
import { replaceText } from "../text-field-edit.ts";
import { useCompletionMenu } from "../use-completion-menu.ts";
import { useDirNames } from "../use-dir-names.ts";
import { CompletionMenu, completionOptionId } from "./completion-menu.tsx";

/** How many subdirectories the menu shows at once. */
const LIST_LIMIT = 8;

export interface DirectoryInputProps {
  value: string;
  onChange: (value: string) => void;
  onSubmit: () => void;
  /** Directories of earlier sessions on the server host, newest first. */
  recent: RecentDir[];
}

/** The path field; Tab completes, arrows pick a suggestion, Enter launches. */
export function DirectoryInput({ value, onChange, onSubmit, recent }: DirectoryInputProps) {
  const listId = useId();
  const inputRef = useRef<HTMLInputElement>(null);
  const [focused, setFocused] = useState(false);

  const names = useDirNames(completionParent(value));
  const completion = completePath(
    value,
    names.map((name) => ({ name, isDir: true })),
  );
  const recentShown = matchRecentDirs(recent, value);
  const dirsShown = completion.matches.slice(0, LIST_LIMIT);
  /** The field's value after picking each row. */
  const inserts = [
    ...recentShown.map((d) => `${d.displayCwd.replace(/\/$/, "")}/`),
    ...dirsShown.map((e) => `${completion.parent}${entryText(e)}`),
  ];
  const candidates: Candidate[] = [
    ...recentShown.map((d) => ({
      key: `recent:${d.cwd}`,
      label: d.displayCwd,
      icon: "clock" as const,
      group: "Recent",
    })),
    ...dirsShown.map((e) => ({
      key: `dir:${e.name}`,
      label: entryText(e),
      typedLength: completion.partial.length,
      icon: "folder" as const,
      group: recentShown.length > 0 ? "Directories" : undefined,
    })),
  ];

  const menu = useCompletionMenu(value, candidates.length, -1);
  const open = focused && menu.open;
  const chosen = menu.active >= 0 ? inserts[menu.active] : undefined;
  const preview = chosen ?? tabCompletion(completion)?.text;
  const ghost = preview?.startsWith(value) ? preview.slice(value.length) : "";

  /** Set the field's value as typing would, keeping undo. */
  const fill = (next: string) => {
    const el = inputRef.current;
    if (el) replaceText(el, 0, el.value.length, next);
    else onChange(next);
  };

  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    switch (completionAction(menuKey(e))) {
      case "complete": {
        const next = chosen ?? tabCompletion(completion)?.text;
        if (next === undefined) break;
        e.preventDefault();
        fill(next);
        return;
      }
      case "accept":
        e.preventDefault();
        if (chosen !== undefined) fill(chosen);
        else onSubmit();
        return;
      case "next":
        if (!open) break;
        e.preventDefault();
        menu.move(1);
        return;
      case "previous":
        if (!open) break;
        e.preventDefault();
        menu.move(-1);
        return;
      case "dismiss":
        if (!open) break;
        e.preventDefault();
        menu.dismiss();
        return;
    }
    handleLineEditingKey(e);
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
          ref={inputRef}
          role="combobox"
          aria-label="Project directory"
          aria-expanded={open}
          aria-controls={listId}
          aria-autocomplete="list"
          aria-activedescendant={
            open && menu.active >= 0 ? completionOptionId(listId, menu.active) : undefined
          }
          spellCheck={false}
          autoComplete="off"
          value={value}
          onChange={(e) => onChange(e.target.value)}
          onKeyDown={onKeyDown}
          onFocus={() => setFocused(true)}
          onBlur={() => setFocused(false)}
          {...stylex.props(styles.input)}
        />
      </div>
      <kbd {...stylex.props(styles.hint)}>Tab</kbd>
      {open && (
        <CompletionMenu
          id={listId}
          label="Directories"
          candidates={candidates}
          activeIndex={menu.active}
          more={completion.matches.length - dirsShown.length}
          placement="below"
          onHover={menu.setActive}
          onPick={(index) => fill(inserts[index])}
        />
      )}
    </div>
  );
}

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
});
