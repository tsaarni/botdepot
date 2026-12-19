/**
 * A directory path field with live shell-style completion: recent directories, the subdirectories
 * of the typed parent, ghost text, Tab, and line editing.
 */
import * as stylex from "@stylexjs/stylex";
import { type KeyboardEvent, useId, useRef, useState } from "react";
import { type Candidate, completionAction, menuKey } from "../completion/completion.ts";
import { CompletionMenu, completionOptionId } from "../completion/completion-menu.tsx";
import { fuzzyMatch } from "../completion/fuzzy-match.ts";
import {
  completePath,
  completionParent,
  entryText,
  tabCompletion,
} from "../completion/path-completion.ts";
import { useCompletionMenu } from "../completion/use-completion-menu.ts";
import { AppIcon } from "../controls/app-icon.tsx";
import { handleLineEditingKey } from "../line-editor.ts";
import { focus } from "../style/focus.ts";
import { styled } from "../style/styled.ts";
import { fontSize, radius, sizes, space, theme } from "../style/theme.stylex.ts";
import { replaceText } from "../text-field-edit.ts";
import { matchRecentDirs, type RecentDir } from "./recent-dirs.ts";
import { useDirNames } from "./use-dir-names.ts";

/** How many subdirectories the menu renders before asking the user to narrow with typing. */
const LIST_LIMIT = 100;

export interface DirectoryInputProps {
  id?: string;
  value: string;
  onChange: (value: string) => void;
  onSubmit: () => void;
  /** Directories of earlier sessions on the server host, newest first. */
  recent: RecentDir[];
}

/** The path field; Tab completes, arrows pick a suggestion, Enter launches. */
export function DirectoryInput({ id, value, onChange, onSubmit, recent }: DirectoryInputProps) {
  const listId = useId();
  const inputRef = useRef<HTMLInputElement>(null);
  const [focused, setFocused] = useState(false);
  /** True after clicking the folder button, showing all recent directories unfiltered by `value`. */
  const [showRecent, setShowRecent] = useState(false);

  const names = useDirNames(completionParent(value));
  const completion = completePath(
    value,
    names.map((name) => ({ name, isDir: true })),
  );
  const recentShown = showRecent ? recent : matchRecentDirs(recent, value);
  const dirsShown = showRecent ? [] : completion.matches.slice(0, LIST_LIMIT);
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
      matched: fuzzyMatch(e.name, completion.partial)?.positions,
      icon: "folder" as const,
      group: recentShown.length > 0 ? "Directories" : undefined,
    })),
  ];

  const menu = useCompletionMenu(showRecent ? "__recent__" : value, candidates.length, -1);
  const open = focused && menu.open;
  const chosen = menu.active >= 0 ? inserts[menu.active] : undefined;
  const tabTarget =
    chosen ??
    (inserts.length === 1 ? inserts[0] : showRecent ? undefined : tabCompletion(completion)?.text);
  const ghost = tabTarget?.startsWith(value) ? tabTarget.slice(value.length) : "";

  /** Set the field's value as typing would, keeping undo. */
  const fill = (next: string) => {
    const el = inputRef.current;
    if (el) replaceText(el, 0, el.value.length, next);
    else onChange(next);
  };

  /** Pick a row from the menu; picking from the recent list also closes the menu. */
  const pick = (next: string) => {
    const wasRecent = showRecent;
    setShowRecent(false);
    fill(next);
    if (wasRecent) menu.dismiss(next);
  };

  const toggleRecent = () => {
    if (recent.length === 0) return;
    if (showRecent && focused) {
      setShowRecent(false);
      menu.dismiss(value);
      return;
    }
    setShowRecent(true);
    inputRef.current?.focus();
  };

  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    switch (completionAction(menuKey(e))) {
      case "complete": {
        if (!open || tabTarget === undefined) break;
        e.preventDefault();
        pick(tabTarget);
        return;
      }
      case "accept":
        e.preventDefault();
        if (chosen !== undefined) pick(chosen);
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
        if (showRecent) {
          setShowRecent(false);
          menu.dismiss(value);
        } else {
          menu.dismiss();
        }
        return;
    }
    handleLineEditingKey(e);
  };

  return (
    <div {...styled("directory-input", styles.wrap)}>
      <button
        type="button"
        aria-label="Recent directories"
        aria-expanded={showRecent && open}
        title={recent.length > 0 ? "Recent directories" : "No recent directories"}
        disabled={recent.length === 0}
        onMouseDown={(e) => e.preventDefault()}
        onClick={toggleRecent}
        {...styled(
          "recent-dirs-toggle",
          styles.iconBtn,
          recent.length > 0 && styles.iconBtnEnabled,
          showRecent && open && styles.iconBtnActive,
          focus.ring,
        )}
      >
        <AppIcon name="folder" size={14} />
      </button>
      <div {...stylex.props(styles.field)}>
        <span aria-hidden="true" {...stylex.props(styles.ghost)}>
          <span {...stylex.props(styles.ghostTyped)}>{value}</span>
          {ghost}
        </span>
        <input
          id={id}
          ref={inputRef}
          role="combobox"
          aria-label="Project directory"
          aria-expanded={open}
          aria-controls={open ? listId : undefined}
          aria-autocomplete="list"
          aria-activedescendant={
            open && menu.active >= 0 ? completionOptionId(listId, menu.active) : undefined
          }
          spellCheck={false}
          autoComplete="off"
          value={value}
          onChange={(e) => {
            setShowRecent(false);
            onChange(e.target.value);
          }}
          onKeyDown={onKeyDown}
          onFocus={() => setFocused(true)}
          onBlur={() => {
            setFocused(false);
            setShowRecent(false);
          }}
          {...stylex.props(styles.input)}
        />
      </div>
      <kbd {...stylex.props(styles.hint)}>Tab</kbd>
      {open && (
        <CompletionMenu
          id={listId}
          label={showRecent ? "Recent directories" : "Directories"}
          candidates={candidates}
          activeIndex={menu.active}
          more={showRecent ? 0 : completion.matches.length - dirsShown.length}
          placement="below"
          onHover={menu.setActive}
          onPick={(index) => pick(inserts[index])}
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
    ":has(input:focus-visible)": {
      outlineWidth: 2,
      outlineStyle: "solid",
      outlineColor: theme.accent,
      outlineOffset: 2,
    },
  },
  iconBtn: {
    display: "inline-flex",
    alignItems: "center",
    justifyContent: "center",
    padding: 0,
    borderWidth: 0,
    borderRadius: radius.sm,
    backgroundColor: "transparent",
    color: theme.textMuted,
    cursor: "default",
  },
  iconBtnEnabled: {
    color: { default: theme.textMuted, ":hover": theme.text },
    cursor: "pointer",
  },
  iconBtnActive: {
    color: { default: theme.accent, ":hover": theme.accent },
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
