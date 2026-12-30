/** `QuickOpen`, a list over the page that opens a file of the session, or any file of its host by path. */
import * as stylex from "@stylexjs/stylex";
import { Fragment, type KeyboardEvent, useLayoutEffect, useMemo, useRef, useState } from "react";
import Message from "~icons/lucide/message-square-text";
import type { SessionData } from "../../../protocol/ws-ui.ts";
import { type FileTarget, parseFileLinkHref } from "../../../shared/file-links.ts";
import { replaceText } from "../../base/editing/text-field-edit.ts";
import { isModKey, modShortcut, wrapStep } from "../../base/keys.ts";
import { looks } from "../../base/style/looks.ts";
import {
  fontSize,
  fontWeight,
  radius,
  sizes,
  space,
  theme,
  when,
} from "../../base/style/theme.stylex.ts";
import { artifactStore } from "../../data/state/artifact-store.ts";
import { loadTimeline } from "../../data/state/session-store.ts";
import { AppIcon } from "../../ui/app-icon.tsx";
import { Button } from "../../ui/button.tsx";
import { Icon } from "../../ui/icon.tsx";
import { KeyHints } from "../../ui/key-hints.tsx";
import { TextInput } from "../../ui/text-input.tsx";
import { completionAction, labelRuns, menuKey } from "../../views/completion/completion.ts";
import { fuzzyMatch } from "../../views/completion/fuzzy-match.ts";
import {
  completePath,
  completionParent,
  entryText,
  type PathEntry,
  tabCompletion,
} from "../../views/completion/path-completion.ts";
import { useWorkspaceEntries } from "../../views/completion/use-workspace-entries.ts";
import { opensInPanel } from "../../views/markdown/artifact-embeds.tsx";
import { revealFileLink } from "../../views/markdown/timeline-jump.ts";
import {
  fileId,
  inWorkspace,
  itemsToShow,
  rangeOf,
  type SessionFile,
  sessionFiles,
} from "./session-files.ts";

/** How many of the files opened last come first. */
const RECENT_LIMIT = 3;

/** How many of the places that replies point at in a file are shown, the latest ones. */
const PLACE_LIMIT = 3;

/** How many names of a directory are listed; the rest show as "N more". */
const PATH_LIMIT = 50;

interface Row {
  id: string;
  group: string;
  /** What Enter opens: where the reader last was in the file, or the file. */
  target: FileTarget;
  file?: SessionFile;
  /** A name in the directory that is typed, which completes the path. */
  entry?: PathEntry;
}

export interface QuickOpenProps {
  session: SessionData;
  /** What the viewer shows now. */
  current?: FileTarget;
  /** The places opened before, the latest first. */
  recent: FileTarget[];
  onOpenFile: (target: FileTarget) => void;
  /** Show the current conversation, without the viewer when it is `covered` by it. */
  onShowConversation: (covered: boolean) => void;
  onClose: () => void;
}

export function QuickOpen({
  session,
  current,
  recent,
  onOpenFile,
  onShowConversation,
  onClose,
}: QuickOpenProps) {
  const { displayCwd } = session;
  const [query, setQuery] = useState("");
  /** The row picked with the arrows or the pointer; without one, Enter takes the first. */
  const [picked, setPicked] = useState<number>();
  const dialogRef = useRef<HTMLDialogElement>(null);
  const files = useMemo(
    () =>
      sessionFiles(session, (owner, id) => {
        const entry = artifactStore.get(owner, id);
        return entry && opensInPanel(entry) ? entry : undefined;
      }),
    [session],
  );
  // Closing it, before React removes it, gives the focus back.
  useLayoutEffect(() => {
    const dialog = dialogRef.current;
    dialog?.showModal();
    return () => dialog?.close();
  }, []);

  const rows: Row[] = [];
  const shown = current && fileId(current, session);
  for (const target of recent) {
    if (rows.length === RECENT_LIMIT) break;
    const id = fileId(target, session);
    if (target.folder || id === shown || rows.some((row) => row.id === id)) continue;
    rows.push({ id, group: "Last opened", target, file: files.find((f) => f.id === id) });
  }
  for (const file of files)
    if (!rows.some((row) => row.id === file.id))
      rows.push({ id: file.id, group: "From this conversation", target: file.target, file });

  const text = query.trim();
  const typed = parseTyped(text);
  const isPath = typed.path.includes("/");
  const parent = completionParent(typed.path);
  const entries = useWorkspaceEntries(session.id, text ? (parent ?? "./") : undefined);
  const completion = completePath(typed.path, text ? entries : []);
  const known = rows
    .filter(({ target }) => {
      const match = fuzzyMatch(pathOf(target, session), typed.path);
      // In a path, letters spread over the name are a coincidence.
      return match && !(isPath && match.rank === 2);
    })
    .map((row) => {
      const { startLine, endLine } = typed;
      if (startLine === undefined) return row;
      const { path, sessionId, artifactId, rev, diff } = row.target;
      return { ...row, target: { path, sessionId, artifactId, rev, diff, startLine, endLine } };
    });
  const listed = completion.matches.slice(0, PATH_LIMIT).map((entry): Row => {
    const target = { ...typed, path: `${completion.parent}${entry.name}` };
    const group = `In ${parent ?? displayCwd}`;
    return { id: fileId(target, session), group, target, entry };
  });
  // A typed path is completed first; a word finds the session's files first. Each file shows once.
  const [first, second] = isPath ? [listed, known] : [known, listed];
  const matches = [...first, ...second.filter(({ id }) => !first.some((row) => row.id === id))];
  const more = completion.matches.length - PATH_LIMIT;
  const active = Math.min(picked ?? 0, matches.length - 1);

  function open(target: FileTarget) {
    onClose();
    onOpenFile(target);
  }

  /** Changes the field as typing would, keeping undo. */
  function fill(path: string) {
    const input = dialogRef.current?.querySelector("input");
    if (input) replaceText(input, 0, input.value.length, path);
  }

  function choose({ entry, target }: Row) {
    if (entry?.isDir) fill(`${target.path}/`);
    else open(target);
  }

  /** Completes the path as Tab does in the composer; false when there is nothing to complete. */
  function complete(): boolean {
    // A path with lines was pasted whole.
    if (typed.startLine !== undefined) return true;
    const row = picked === undefined ? undefined : matches[picked];
    const only = completion.matches.length === 1 ? completion.matches[0] : undefined;
    const path = row?.entry
      ? `${completion.parent}${entryText(row.entry)}`
      : only
        ? `${completion.parent}${entryText(only)}`
        : (tabCompletion(completion)?.text ?? (isFolderName(text) ? typed.path : undefined));
    if (path === undefined) return isPath;
    fill(path);
    return true;
  }

  function show(file: SessionFile) {
    onClose();
    const viewer = document.querySelector(".file-drawer");
    onShowConversation(viewer !== null && getComputedStyle(viewer).position === "fixed");
    const itemIds = itemsToShow(session.items, file.itemId);
    // After the list and the viewer are gone, which changes the layout.
    requestAnimationFrame(() =>
      revealFileLink(itemIds, (target) => {
        const { sessionId } = file.target;
        return fileId(sessionId ? { ...target, sessionId } : target, session) === file.id;
      }),
    );
  }

  function onKeyDown(ev: KeyboardEvent) {
    const row = matches[active];
    const inField = ev.target instanceof HTMLInputElement;
    if (inField && ev.key === "Enter" && isModKey(ev)) {
      ev.preventDefault();
      if (row?.file) show(row.file);
      return;
    }
    const action = completionAction(menuKey(ev));
    if (action === "dismiss") onClose();
    else if (action === "next" || action === "previous") {
      const next = wrapStep(active, matches.length, action === "next" ? 1 : -1);
      setPicked(next);
      dialogRef.current
        ?.querySelector(`[data-row="${next}"]`)
        ?.scrollIntoView({ block: "nearest" });
    } else if (action === "complete") {
      // Without a name to complete, Tab moves on to the buttons.
      if (!inField || !text || !complete()) return;
    } else if (action === "accept" && inField) {
      if (row) choose(row);
      else if (isPath) open({ ...typed, folder: typed.path.endsWith("/") });
    } else return;
    ev.preventDefault();
  }

  return (
    <dialog
      ref={dialogRef}
      aria-label="Files of this session"
      onKeyDown={onKeyDown}
      onMouseMove={(ev) => {
        const row = (ev.target as Element).closest<HTMLElement>("[data-row]");
        if (row) setPicked(Number(row.dataset.row));
      }}
      onCancel={(ev) => {
        ev.preventDefault();
        onClose();
      }}
      onClick={(ev) => {
        // The pane fills the dialog, so a click on the dialog itself is one beside it.
        if (ev.target === ev.currentTarget) onClose();
      }}
      {...stylex.props(styles.dialog)}
    >
      <div {...stylex.props(looks.raisedPane, styles.pane)}>
        <TextInput
          label="Find a file, or type a path"
          placeholder="Find a file of this session, or type a path"
          value={query}
          onChange={(value) => {
            setQuery(value);
            setPicked(undefined);
          }}
        />
        <div {...stylex.props(styles.list)}>
          {matches.map((row, i) => {
            const { target, file, entry } = row;
            const path = pathOf(target, session);
            const name = path.split("/").at(-1);
            return (
              <Fragment key={row.id}>
                {row.group !== matches[i - 1]?.group && (
                  <div {...stylex.props(entry ? styles.dir : looks.caps, styles.group)}>
                    {row.group}
                  </div>
                )}
                <div data-row={i} {...stylex.props(styles.row, i === active && styles.rowActive)}>
                  <button type="button" onClick={() => choose(row)} {...stylex.props(styles.file)}>
                    <AppIcon
                      name={entry?.isDir ? "folder" : /\.tsx?$/.test(path) ? "fileCode" : "file"}
                      size={16}
                    />
                    <span {...stylex.props(styles.text)}>
                      {entry ? (
                        <span {...stylex.props(looks.truncate, styles.entry)}>
                          {labelRuns(
                            entryText(entry),
                            fuzzyMatch(entry.name, completion.partial)?.positions,
                          ).map((run) => (
                            <span key={run.start} {...stylex.props(run.matched && styles.typed)}>
                              {run.text}
                            </span>
                          ))}
                        </span>
                      ) : (
                        <>
                          <span {...stylex.props(looks.truncate, styles.name)}>{name}</span>
                          <span {...stylex.props(looks.truncate, styles.folder)}>
                            {detailOf(row, session)}
                          </span>
                        </>
                      )}
                    </span>
                  </button>
                  {file?.places.slice(-PLACE_LIMIT).map((place) => (
                    <Button
                      key={rangeOf(place)}
                      size="small"
                      variant={rangeOf(target) === rangeOf(place) ? "default" : "ghost"}
                      title={`Open at ${rangeOf(place)}`}
                      onClick={() => open(place)}
                    >
                      {rangeOf(place)}
                    </Button>
                  ))}
                  {file && (
                    <Button
                      size="small"
                      variant="ghost"
                      title="Show in conversation"
                      aria-label={`Show ${name} in conversation`}
                      onClick={() => show(file)}
                    >
                      <Icon icon={Message} size={14} />
                    </Button>
                  )}
                </div>
              </Fragment>
            );
          })}
          {matches.length === 0 && (
            <div {...stylex.props(styles.empty)}>
              {isPath
                ? "Nothing here has that name. Enter tries the path anyway."
                : "No file matches. Type a path, such as ~/ or /etc/, to open any file."}
            </div>
          )}
          {more > 0 && <div {...stylex.props(styles.empty)}>{more} more</div>}
          {!isPath && session.unloadedTurns.length > 0 && (
            <div {...stylex.props(styles.empty)}>
              Files of earlier turns show once those are loaded.{" "}
              <Button size="small" variant="ghost" onClick={() => void loadTimeline()}>
                Load earlier turns
              </Button>
            </div>
          )}
        </div>
        <div {...stylex.props(styles.footer)}>
          <Button
            size="small"
            variant="ghost"
            onClick={() => open({ path: parent ?? ".", folder: true })}
          >
            <AppIcon name="folder" />
            Browse {parent ?? displayCwd}
          </Button>
          <KeyHints
            hints={[
              ["Enter", "open"],
              text ? ["Tab", "complete path"] : [modShortcut("Enter"), "show in conversation"],
            ]}
          />
        </div>
      </div>
    </dialog>
  );
}

/** Whether the text ends in `~` or `..`, which name a folder also without a `/`. */
const isFolderName = (text: string) => /^~$|(?:^|\/)\.\.$/.test(text);

/** The typed path, and the lines of a pasted `app.tsx:42` or `app.tsx#L42-L50`. */
function parseTyped(text: string): FileTarget {
  if (isFolderName(text)) return { path: `${text}/` };
  if (text.includes("/")) return parseFileLinkHref(text) ?? { path: text };
  // In `app.tsx:42` alone, `app.tsx:` would read as the scheme of a URL.
  const target = parseFileLinkHref(`./${text}`);
  return target ? { ...target, path: target.path.slice(2) } : { path: text };
}

/** The path as the list shows and matches it: from the session's directory when it is inside. */
function pathOf(target: FileTarget, session: SessionData): string {
  return target.sessionId || target.artifactId ? target.path : inWorkspace(target.path, session);
}

/** What the list says of a file under its name. */
function detailOf({ target, file }: Row, session: SessionData): string {
  const folder = pathOf(target, session).split("/").slice(0, -1).join("/");
  return [
    file?.written && "Written",
    file?.owner,
    target.diff ? `Changes ${target.diff}` : target.rev && `At ${target.rev}`,
    target.artifactId ? "Submitted" : folder || (!target.sessionId && session.displayCwd),
  ]
    .filter(Boolean)
    .join(" · ");
}

const styles = stylex.create({
  dialog: {
    boxSizing: "border-box",
    width: `calc(100% - 2 * ${space.md})`,
    maxWidth: sizes.textWidth,
    marginTop: { default: "10vh", [when.smallScreen]: space.xl3 },
    marginBottom: "auto",
    marginInline: "auto",
    padding: 0,
    overflow: "visible",
    borderWidth: 0,
    backgroundColor: "transparent",
    color: theme.text,
    "::backdrop": { backgroundColor: theme.scrim },
  },
  pane: {
    boxSizing: "border-box",
    display: "flex",
    flexDirection: "column",
    width: "100%",
    maxHeight: "75dvh",
    transformOrigin: "top center",
  },
  list: { flex: 1, minHeight: 0, overflowY: "auto", scrollbarWidth: "thin" },
  dir: { color: theme.textMuted, fontSize: fontSize.xs },
  group: { paddingBlock: `${space.md} ${space.xs}`, paddingInline: space.sm },
  row: {
    display: "flex",
    alignItems: "center",
    gap: space.xs,
    paddingInline: space.sm,
    borderRadius: radius.md,
  },
  rowActive: { backgroundColor: theme.accentSurface },
  file: {
    display: "flex",
    alignItems: "center",
    gap: space.sm,
    flex: 1,
    minWidth: 0,
    paddingBlock: space.sm,
    paddingInline: 0,
    borderWidth: 0,
    backgroundColor: "transparent",
    color: theme.textMuted,
    fontFamily: theme.sans,
    textAlign: "start",
    cursor: "pointer",
  },
  text: { display: "grid", gap: space.xxs, flex: 1, minWidth: 0 },
  name: { color: theme.text, fontSize: fontSize.sm, fontWeight: fontWeight.medium },
  folder: { fontSize: fontSize.xs },
  entry: { fontFamily: theme.mono, fontSize: fontSize.sm },
  typed: { color: theme.text, fontWeight: fontWeight.semibold },
  empty: { padding: space.lg, color: theme.textMuted, fontSize: fontSize.sm },
  footer: {
    display: "flex",
    alignItems: "center",
    justifyContent: "space-between",
    flexWrap: "wrap",
    marginTop: space.xs,
    paddingTop: space.xs,
    borderTopWidth: 1,
    borderTopStyle: "solid",
    borderTopColor: theme.border,
  },
});
