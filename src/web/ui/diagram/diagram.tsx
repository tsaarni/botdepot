/** The figure that shows a compiled JSON diagram in chat, with its walkthrough steps. */
import * as stylex from "@stylexjs/stylex";
import { type KeyboardEvent, type MouseEvent, useEffect, useId, useState } from "react";
import {
  type ElementState,
  elementState,
  type StepView,
  stepFocus,
} from "../../../diagram-next/step-view.ts";
import type { SvgDiagram } from "../../../diagram-next/svg-diagram.ts";
import type { ArtifactDiagnostic, PromptReference } from "../../../protocol/ws-ui.ts";
import { figureTitle } from "../../../shared/figure-title.ts";
import { AppIcon } from "../../base/controls/app-icon.tsx";
import { focus } from "../../base/style/focus.ts";
import { styled } from "../../base/style/styled.ts";
import {
  fontSize,
  fontWeight,
  lineHeight,
  radius,
  sizes,
  space,
  theme,
} from "../../base/style/theme.stylex.ts";
import { useDocument } from "../../data/files/document-context.ts";
import { useFileViewer } from "../../data/files/file-viewer-context.tsx";
import { usePromptReferences } from "../../data/prompt-references.ts";
import { StepControls, type StepItem } from "./step-controls.tsx";
import { eventElement, SvgDiagramView } from "./svg-diagram-view.tsx";

export interface DiagramFigureProps {
  /** The drawing; undefined when it failed to compile, which shows its diagnostics. */
  drawing: SvgDiagram | undefined;
  id?: string;
  caption?: string;
  /** The revision shown; the header names it from 2 on. */
  revision?: number;
  /** A later revision that failed to compile, while `revision` stays on screen. */
  failedRevision?: number;
  /** The source lines of a diagram written in the document around it, such as `12-30`. */
  sourceLines?: string;
  /** The walkthrough, with each step's text rendered; empty without steps. */
  steps: StepItem[];
  stale?: boolean;
  diagnostics?: ArtifactDiagnostic[];
}

export function DiagramFigure({
  drawing,
  id,
  caption,
  revision,
  failedRevision,
  sourceLines,
  steps: items,
  stale = false,
  diagnostics,
}: DiagramFigureProps) {
  const marker = useId();
  const promptRefs = usePromptReferences();
  const viewer = useFileViewer();
  const document = useDocument();
  const steps = drawing
    ? items.map((step) => ({ ...step, ...stepFocus(step.focus, drawing.groups, drawing.ends) }))
    : [];
  const canSelectElements = Boolean(id) && Boolean(promptRefs?.canAttach);
  const stepsOf = (element: string) =>
    steps.flatMap((step, i) => (step.elements.has(element) ? [i] : []));
  const [active, setActive] = useState<number | undefined>(undefined);
  /** The legend entry the reader points at. */
  const [entry, setEntry] = useState<number | undefined>(undefined);
  const preview = entry === undefined ? undefined : drawing?.legend[entry];

  const view: StepView = {
    steps,
    active,
    build: drawing?.build ?? false,
    stepOnly: new Set(drawing?.stepOnly),
    ends: new Map(Object.entries(drawing?.ends ?? {})),
    ...(preview && { preview }),
  };
  const stateOf = (element: string): ElementState => elementState(element, view);

  useEffect(() => {
    if (active !== undefined) revealFocused(marker);
  }, [active, marker]);

  const label = caption ?? id ?? "Diagram";
  const openElement = (element: string | undefined) => {
    const about = element === undefined ? [] : stepsOf(element);
    const next = about.find((i) => active === undefined || i > active) ?? about[0];
    if (next !== undefined) setActive(next);
  };
  /** A reference to the element `target`, or to the whole diagram when it is absent. */
  const reference = (
    el: Element,
    target: { elementId: string; label: string } | undefined,
  ): PromptReference | undefined => {
    if (!canSelectElements || !id || !promptRefs) return undefined;
    if (document && sourceLines) {
      const [startLine, endLine] = sourceLines.split("-").map(Number);
      const { path, rev, sessionId } = document;
      return {
        kind: "diagram",
        diagramId: id,
        ...(target ?? { label: caption ?? id }),
        file: { path, startLine, endLine, ...(rev ? { rev } : {}) },
        ...(sessionId ? { fromSessionId: sessionId } : {}),
      };
    }
    const itemId = el.closest<HTMLElement>("[data-item-id]")?.dataset.itemId;
    return {
      kind: "diagram",
      diagramId: id,
      ...(target ?? { label: caption ?? id }),
      ...(itemId ? { itemId } : {}),
      ...(viewer?.sessionId ? { fromSessionId: viewer.sessionId } : {}),
    };
  };
  /** Offer the Quote pill for the element `el`. */
  const offer = (
    el: Element,
    target: { elementId: string; label: string },
    point?: { left: number; top: number },
  ) => {
    const ref = reference(el, target);
    if (!ref || !promptRefs) return;
    if (promptRefs.offerReference) {
      const rect = el.getBoundingClientRect();
      const anchor = point ?? { left: rect.left + rect.width / 2, top: rect.top };
      promptRefs.offerReference(ref, anchor);
    } else {
      promptRefs.attachReference(ref);
    }
  };
  const offerElement = (el: SVGElement | undefined, point?: { left: number; top: number }) => {
    const selection = window.getSelection();
    if (selection && !selection.isCollapsed) return;
    const elementId = el?.dataset.id;
    if (!el || !elementId) return;
    offer(el, { elementId, label: drawing?.labels[elementId] || elementId }, point);
  };
  const go = (step: number | undefined) =>
    setActive(step === undefined ? undefined : Math.max(0, Math.min(steps.length - 1, step)));
  const handleClick = (event: MouseEvent) => {
    const el = eventElement(event);
    if (steps.length) openElement(el?.dataset.id);
    if (canSelectElements) offerElement(el, { left: event.clientX, top: event.clientY });
  };
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key === "Escape" && active !== undefined) go(undefined);
    else if (event.key === "ArrowRight") go(active === undefined ? 0 : active + 1);
    else if (event.key === "ArrowLeft" && active !== undefined) go(active - 1);
    else return;
    event.preventDefault();
  };

  return (
    <figure
      data-anchor={id?.toLowerCase()}
      data-figure-id={id}
      data-lines={sourceLines}
      {...stylex.props(styles.figure)}
    >
      {id && (
        <div {...stylex.props(styles.header)}>
          {canSelectElements ? (
            <button
              type="button"
              title={`${id}: add to the prompt`}
              onClick={(event) => {
                const ref = reference(event.currentTarget, undefined);
                if (ref) promptRefs?.attachReference(ref);
              }}
              {...stylex.props(styles.title, styles.titleLink, focus.ring)}
            >
              {figureTitle(id)}
            </button>
          ) : (
            <span title={id} {...stylex.props(styles.title)}>
              {figureTitle(id)}
            </span>
          )}
          {failedRevision !== undefined ? (
            <span {...stylex.props(styles.revision, styles.failed)}>
              <AppIcon name="warning" size={12} />
              Revision {failedRevision} failed
            </span>
          ) : (
            revision !== undefined &&
            revision > 1 && <span {...stylex.props(styles.revision)}>Revision {revision}</span>
          )}
        </div>
      )}
      <div {...styled("figure-card", styles.card)}>
        <div {...styled("figure-scroll", styles.body)}>
          {drawing ? (
            <SvgDiagramView
              diagram={drawing}
              title={label}
              marker={marker}
              stale={stale}
              interactive={steps.length > 0 || canSelectElements}
              stateOf={stateOf}
              onLegend={setEntry}
              {...(steps.length || canSelectElements ? { onClick: handleClick } : {})}
              {...(steps.length ? { onKeyDown } : {})}
            />
          ) : (
            <FailedDiagram diagnostics={diagnostics ?? []} />
          )}
          {drawing && steps.length > 0 && <StepControls steps={steps} active={active} go={go} />}
        </div>
      </div>
      {caption && <figcaption {...stylex.props(styles.caption)}>{caption}</figcaption>}
    </figure>
  );
}

/** In place of a diagram that did not compile: its errors, so the reader sees why. */
function FailedDiagram({ diagnostics }: { diagnostics: ArtifactDiagnostic[] }) {
  return (
    <div {...stylex.props(styles.failedBody)}>
      This diagram could not be drawn.
      {diagnostics.length > 0 && (
        <ul aria-label="Diagram diagnostics" {...stylex.props(styles.failedList)}>
          {diagnostics.map((d, i) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: Diagnostics can repeat.
            <li key={i}>
              <code>{d.code}</code> {d.message}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function revealFocused(marker: string) {
  const svg = document.querySelector(`[data-figure="${CSS.escape(marker)}"]`);
  const scroller = svg?.closest<HTMLElement>(".figure-scroll");
  if (!svg || !scroller || scroller.scrollWidth <= scroller.clientWidth) return;
  const boxes = [...(svg.shadowRoot?.querySelectorAll("[data-state=focus]") ?? [])].map((e) =>
    e.getBoundingClientRect(),
  );
  if (!boxes.length) return;
  const left = Math.min(...boxes.map((b) => b.left));
  const right = Math.max(...boxes.map((b) => b.right));
  const view = scroller.getBoundingClientRect();
  if (left >= view.left && right <= view.right) return;
  scroller.scrollBy({ left: (left + right) / 2 - (view.left + view.right) / 2 });
}

const styles = stylex.create({
  /** The title above the card and the caption below it sit on the page, so the card holds only the drawing. */
  figure: {
    marginBlock: space.md,
    marginInline: 0,
  },
  card: {
    backgroundColor: theme.surface,
    borderWidth: 1,
    borderStyle: "solid",
    borderColor: theme.border,
    borderRadius: radius.lg,
    overflow: "hidden",
  },
  body: {
    padding: space.lg,
    overflowX: "auto",
    "--figure-bg": theme.surface,
  },
  /** The title names the figure the way the user and the agent refer to it; the revision sits at the card's right edge. */
  header: {
    display: "flex",
    justifyContent: "space-between",
    alignItems: "baseline",
    gap: space.md,
    marginBottom: space.sm,
    fontFamily: theme.sans,
    lineHeight: lineHeight.tight,
  },
  title: {
    minWidth: 0,
    overflow: "hidden",
    textOverflow: "ellipsis",
    whiteSpace: "nowrap",
    fontSize: fontSize.sm,
    fontWeight: fontWeight.regular,
    color: theme.text,
  },
  /** Looks like the plain title; clicking adds the figure as a chip to the prompt. */
  titleLink: {
    paddingBlock: 0,
    paddingInline: 0,
    borderWidth: 0,
    borderRadius: radius.sm,
    backgroundColor: "transparent",
    fontFamily: "inherit",
    lineHeight: "inherit",
    textAlign: "start",
    cursor: "pointer",
  },
  caption: {
    maxWidth: sizes.textWidth,
    marginTop: space.sm,
    fontSize: fontSize.sm,
    lineHeight: lineHeight.normal,
    color: theme.textMuted,
  },
  revision: {
    display: "inline-flex",
    alignItems: "center",
    gap: space.xs,
    flexShrink: 0,
    whiteSpace: "nowrap",
    fontSize: fontSize.xs,
    color: theme.textMuted,
  },
  failed: {
    color: theme.warning,
  },
  failedBody: {
    fontSize: fontSize.sm,
    lineHeight: lineHeight.normal,
    color: theme.textMuted,
  },
  failedList: {
    marginTop: space.sm,
    marginBottom: 0,
    paddingInlineStart: space.lg,
  },
});
