/** A session's artifacts: agent-submitted diagrams, documents, and files, and pictures saved from diagrams. */
import path from "node:path";
import { isSvgDiagram, svgIds } from "../../diagram-next/svg-diagram.ts";
import { isPlayable } from "../../figure/recording-check.ts";
import type { ArtifactDiagnostic, ArtifactEntry, ServerToUiMessage } from "../../protocol/ws-ui.ts";
import type { SessionFileProvider } from "../base/host-rpc.ts";
import { writeHostFiles } from "../base/host-write.ts";
import { writeArtifact, writeArtifactData } from "../base/session-files.ts";
import {
  artifactReference,
  compileFigure,
  type SubmitArtifactResult,
} from "../documents/artifacts.ts";
import { dataReader } from "../documents/chart-data.ts";
import { diagramPictureFile } from "../documents/diagram-picture.ts";
import { parseFigureContent } from "../documents/figure-source.ts";
import { detectFile } from "../documents/file-kind.ts";
import { stepTextTree } from "../documents/markdown.ts";
import { type PictureFile, pictureFormatOf } from "../documents/picture-file.ts";
import type { PictureTheme } from "../documents/theme-values.ts";

/** Largest file an agent may submit as an artifact. */
const MAX_ARTIFACT_FILE_BYTES = 10 * 1024 * 1024;
/** Artifact ids: short names of letters, digits, `.`, `_`, and `-`, which are also their file names. */
const ARTIFACT_ID_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,79}$/;

/** A failed submit result when `id` is not a valid artifact id, else undefined. */
function invalidArtifactId(id: string): SubmitArtifactResult | undefined {
  if (ARTIFACT_ID_RE.test(id)) return undefined;
  return {
    ok: false,
    rev: 0,
    diagnostics: [
      {
        severity: "error",
        code: "INVALID_ID",
        message: `Artifact id "${id}" must be up to 80 letters, digits, ".", "_", or "-", starting with a letter or digit.`,
      },
    ],
  };
}

/**
 * A failed submit result when `id` already names an artifact of the other sort: a file when
 * `file` is false, a diagram when it is true. Replacing one with the other would lose the
 * file that charts read as data, so the id keeps its sort.
 */
function takenArtifactId(
  prev: ArtifactEntry | undefined,
  file: boolean,
): SubmitArtifactResult | undefined {
  if (!prev || Boolean(prev.file) === file) return undefined;
  const message = prev.file
    ? `"${prev.id}" is a file artifact (${prev.file.name}). Give the diagram another id, such as "${prev.id}-chart".`
    : `"${prev.id}" is a ${prev.kind} artifact. Give the file another id, such as "${prev.id}-data".`;
  return { ok: false, rev: 0, diagnostics: [{ severity: "error", code: "ID_TAKEN", message }] };
}

/** The revision after every revision `prev` has had, good or failed. */
function nextArtifactRev(prev: ArtifactEntry | undefined): number {
  return Math.max(prev?.rev ?? 0, prev?.error?.rev ?? 0) + 1;
}

/** Whether the browser can play the animation of `entry` as it is stored. */
function hasPlayable({ compiled, animation }: ArtifactEntry): boolean {
  const drawn = isSvgDiagram(compiled) ? svgIds(compiled.svg) : [];
  return isPlayable(animation?.playable, new Set(drawn));
}

let last: Promise<unknown> = Promise.resolve();

/** Runs `work` after all that was given here before, for every session. A failure ends only itself. */
function inBackground(work: () => Promise<void>): void {
  last = last.then(work).catch((err) => console.error("Recording an animation failed:", err));
}

/** What `SessionArtifacts` needs from the session that owns it. */
export interface ArtifactSessionHooks {
  readonly sessionId: string;
  /** Run `write` to the session's files, unless the session is deleted; a failure does not throw. */
  persist(write: () => void): void;
  /** The session host's files, or `null` while it is not connected. */
  fileProvider(): SessionFileProvider | null;
  /** Record visible activity at `now` (ms). */
  touch(now: number): void;
  emit(msg: ServerToUiMessage): void;
}

/**
 * The artifacts of one session by id. Each submit stores, persists, and broadcasts the new
 * revision; a failed one keeps the last good revision beside the failure.
 */
export class SessionArtifacts {
  private readonly hooks: ArtifactSessionHooks;
  private readonly byId: Map<string, ArtifactEntry>;

  /** `continueFrom` hands over the artifacts of the ended session this one continues. */
  constructor(hooks: ArtifactSessionHooks, continueFrom?: SessionArtifacts) {
    this.hooks = hooks;
    this.byId = continueFrom?.byId ?? new Map();
  }

  /** The artifacts by id, for prompt references and teammates' lookups. */
  get entries(): ReadonlyMap<string, ArtifactEntry> {
    return this.byId;
  }

  /**
   * Add archived artifacts without persisting or broadcasting them. An animation without a
   * recording that the browser can play gets one in the background, as an update of its entry.
   */
  restore(entries: Iterable<ArtifactEntry>): void {
    for (const entry of entries) {
      const isOld = entry.animation && !hasPlayable(entry);
      const shown = isOld
        ? { ...entry, animation: { script: entry.animation?.script ?? "" } }
        : entry;
      this.byId.set(entry.id, shown);
      if (isOld) inBackground(() => this.record(shown));
    }
  }

  /** Records the animation `entry` again. One whose script no longer works stays as it is. */
  private async record(entry: ArtifactEntry): Promise<void> {
    const isCurrent = () => this.byId.get(entry.id) === entry;
    if (!entry.animation || !isCurrent()) return;
    const { source: json, animation } = entry;
    const { compiled, animation: recorded } = await compileFigure(
      {
        source: { js: animation.script, ...(json !== undefined && { json }) },
        diagnostics: [],
      },
      stepTextTree,
      {
        readData: dataReader({ sessionId: this.hooks.sessionId }),
        budget: { spentMs: 0, inBackground: true },
      },
    );
    // Another submit may have replaced it meanwhile.
    if (!recorded || !isCurrent()) return;
    this.keep({ ...entry, ...(compiled ? { compiled } : {}), animation: recorded });
  }

  /** Drop artifacts whose files were deleted, without broadcasting. */
  forget(ids: Iterable<string>): void {
    for (const id of ids) this.byId.delete(id);
  }

  get(id: string): ArtifactEntry | undefined {
    return this.byId.get(id);
  }

  list(): ArtifactEntry[] {
    return [...this.byId.values()];
  }

  /**
   * Compile the figure in `content`, Markdown code blocks, as diagram `id`; a failed compile keeps
   * the last good revision.
   */
  async submitDiagram(id: string, content: string): Promise<SubmitArtifactResult> {
    const invalid = invalidArtifactId(id) ?? takenArtifactId(this.byId.get(id), false);
    if (invalid) return invalid;
    const readData = dataReader({ sessionId: this.hooks.sessionId });
    const figure = parseFigureContent(content);
    const compiled = await compileFigure(figure, stepTextTree, { readData });
    // Read the revision after compiling, since another submit of `id` may have finished meanwhile.
    const prev = this.byId.get(id);
    const taken = takenArtifactId(prev, false);
    if (taken) return taken;
    const rev = nextArtifactRev(prev);
    if (!compiled.ok) return this.fail(id, rev, compiled.diagnostics, true);
    return this.store({
      kind: "diagram",
      id,
      rev,
      source: figure.source.json,
      compiled: compiled.compiled,
      animation: compiled.animation,
      diagnostics: compiled.diagnostics,
      updatedAt: Date.now(),
    });
  }

  /**
   * Store a copy of the file at `filePath` on the session's host as artifact `id`, with its kind
   * detected from the content; a file that cannot be read keeps the last good revision.
   */
  async submitFile(id: string, filePath: string): Promise<SubmitArtifactResult> {
    const invalid = invalidArtifactId(id) ?? takenArtifactId(this.byId.get(id), true);
    if (invalid) return invalid;
    // Read after any await, so overlapping submits of `id` get distinct revisions.
    const rev = () => nextArtifactRev(this.byId.get(id));
    const provider = this.hooks.fileProvider();
    if (!provider) {
      return this.fail(id, rev(), [
        {
          severity: "error",
          code: "HOST_UNAVAILABLE",
          message: "The session's host is not connected, so the file cannot be read.",
        },
      ]);
    }
    let read: Awaited<ReturnType<SessionFileProvider["read"]>>;
    try {
      read = await provider.read(filePath, MAX_ARTIFACT_FILE_BYTES);
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      return this.fail(id, rev(), [{ severity: "error", code: "FILE_UNREADABLE", message }]);
    }
    if (read.data.length === 0) {
      return this.fail(id, rev(), [
        { severity: "error", code: "FILE_EMPTY", message: `${read.displayPath} is empty.` },
      ]);
    }
    const taken = takenArtifactId(this.byId.get(id), true);
    if (taken) return taken;
    const { kind, mimeType } = detectFile(read.data);
    this.hooks.persist(() => writeArtifactData(this.hooks.sessionId, id, read.data));
    return this.store({
      kind,
      id,
      rev: rev(),
      file: {
        name: path.basename(read.resolvedPath),
        path: read.resolvedPath,
        mimeType,
        size: read.data.length,
      },
      diagnostics: [],
      updatedAt: Date.now(),
    });
  }

  /**
   * Save diagram artifact `id` as an SVG or PNG file at `filePath` on the session's host, by its
   * extension, in `theme`, `width` pixels wide when given; an animation as the diagram it starts
   * from. Fails on an unknown id, a file artifact, an animation without a diagram, or an
   * unsupported extension.
   */
  async exportDiagram(
    id: string,
    filePath: string,
    theme: PictureTheme,
    width?: number,
  ): Promise<{ ok: boolean; text: string }> {
    const fail = (text: string) => ({ ok: false, text });
    const entry = this.byId.get(id);
    if (!entry) {
      const diagrams = this.list().filter((a) => a.kind === "diagram" && a.compiled);
      return fail(
        `There is no artifact "${id}". ${
          diagrams.length
            ? `Diagrams in this session: ${diagrams.map((a) => a.id).join(", ")}.`
            : "Submit a diagram first."
        }`,
      );
    }
    if (entry.kind !== "diagram") {
      return fail(
        `"${id}" is a ${entry.kind} artifact, which is already a file. Only diagrams have pictures.`,
      );
    }
    if (entry.animation && !entry.compiled) {
      return fail(
        `"${id}" is an animation without a \`\`\`json block, so it has no diagram to save as a picture.`,
      );
    }
    if (!entry.compiled) {
      return fail(`"${id}" has not compiled yet. Fix its diagnostics and submit it again.`);
    }
    const format = pictureFormatOf(filePath);
    if (!format) return fail(`${filePath} must end in .svg or .png, which picks the format.`);
    let picture: PictureFile;
    try {
      const readData = dataReader({ sessionId: this.hooks.sessionId });
      picture = await diagramPictureFile(entry, theme, format, width, readData);
    } catch (err) {
      return fail(
        `Could not save ${filePath}: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
    const outcome = await writeHostFiles(this.hooks.fileProvider(), [
      { path: filePath, data: picture.data },
    ]);
    if (!outcome.ok) return fail(outcome.text);
    const [written] = outcome.written;
    const stale = entry.error
      ? ` This is revision ${entry.rev}; revision ${entry.error.rev} failed to compile.`
      : "";
    const kb = (written.size / 1024).toFixed(1);
    return {
      ok: true,
      text: `Saved ${written.displayPath}: ${theme} ${format.toUpperCase()}, ${picture.width} × ${picture.height} px, ${kb} KB.${stale}`,
    };
  }

  /**
   * Record a failed revision: the last good one stays shown, with the failure beside it. Without
   * one, a failed diagram (`isDiagram`) is stored and a failed file is not.
   */
  private fail(
    id: string,
    rev: number,
    diagnostics: ArtifactDiagnostic[],
    isDiagram = false,
  ): SubmitArtifactResult {
    const prev = this.byId.get(id);
    if (!prev && !isDiagram) return { ok: false, rev, diagnostics };
    const updatedAt = Date.now();
    const entry: ArtifactEntry = prev
      ? { ...prev, error: { rev, diagnostics }, updatedAt }
      : {
          kind: "diagram",
          id,
          rev,
          diagnostics,
          error: { rev, diagnostics },
          updatedAt,
        };
    this.store(entry);
    return { ok: false, rev, diagnostics };
  }

  /** Keep, persist, and broadcast a revision, failed or not. */
  private store(entry: ArtifactEntry): SubmitArtifactResult {
    this.hooks.touch(entry.updatedAt);
    this.keep(entry);
    if (entry.error)
      return { ok: false, rev: entry.error.rev, diagnostics: entry.error.diagnostics };
    return {
      ok: true,
      kind: entry.kind,
      rev: entry.rev,
      diagnostics: entry.diagnostics,
      reference: artifactReference(entry),
    };
  }

  private keep(entry: ArtifactEntry): void {
    this.byId.set(entry.id, entry);
    this.hooks.persist(() => writeArtifact(this.hooks.sessionId, entry));
    this.hooks.emit({ type: "artifact.upsert", sessionId: this.hooks.sessionId, artifact: entry });
  }
}
