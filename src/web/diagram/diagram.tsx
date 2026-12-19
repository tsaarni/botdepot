/** The `<Diagram>` and `<Step>` components that show compiled JSON diagrams in chat artifacts. */
import * as stylex from "@stylexjs/stylex";
import {
  Children,
  isValidElement,
  type KeyboardEvent,
  type MouseEvent,
  type ReactNode,
  useEffect,
  useId,
  useState,
} from "react";
import {
  type ElementState,
  elementState,
  type StepFocus,
  type StepView,
} from "../../diagram/drawing.ts";
import type { SvgDiagram } from "../../diagram-next/svg-diagram.ts";
import type { ArtifactDiagnostic, PromptReference } from "../../protocol/ws-ui.ts";
import { AppIcon } from "../controls/app-icon.tsx";
import { figureTitle } from "../figure-title.ts";
import { useFileViewer } from "../file-viewer-context.tsx";
import { usePromptReferences } from "../prompt-reference-context.tsx";
import { focus } from "../style/focus.ts";
import { styled } from "../style/styled.ts";
import {
  fontSize,
  fontWeight,
  lineHeight,
  radius,
  sizes,
  space,
  theme,
} from "../style/theme.stylex.ts";
import { StepControls, type StepItem } from "./step-controls.tsx";
import { eventElement, SvgDiagramView } from "./svg-diagram-view.tsx";

export interface StepProps {
  id?: string;
  /** Space-separated element or category IDs focused by this step. */
  focus?: string;
  children?: ReactNode;
}

/** One step of a diagram's explanation. Rendered by `<Diagram>`, never by itself. */
export function Step(_props: StepProps) {
  return null;
}
Step.diagramStep = true;

export interface DiagramFigureProps {
  /** The drawing; undefined when it failed to compile, which shows its diagnostics. */
  drawing: SvgDiagram | undefined;
  id?: string;
  caption?: string;
  /** The revision shown; the header names it from 2 on. */
  revision?: number;
  /** A later revision that failed to compile, while `revision` stays on screen. */
  failedRevision?: number;
  build?: boolean;
  stale?: boolean;
  diagnostics?: ArtifactDiagnostic[];
  children?: ReactNode;
}

export function DiagramFigure({
  drawing,
  id,
  caption,
  revision,
  failedRevision,
  build,
  stale = false,
  diagnostics,
  children,
}: DiagramFigureProps) {
  const marker = useId();
  const promptRefs = usePromptReferences();
  const viewer = useFileViewer();
  const steps = collectSteps(children).map((step) => ({
    ...step,
    ...stepFocus(step.focus, drawing),
  }));
  const canSelectElements = Boolean(id) && Boolean(promptRefs?.canAttach);
  const stepsOf = (element: string) =>
    steps.flatMap((step, i) => (step.elements.has(element) ? [i] : []));
  const [active, setActive] = useState<number | undefined>(undefined);

  const view: StepView = {
    steps,
    active,
    build: build ?? false,
    stepOnly: new Set(drawing?.stepOnly),
    ends: new Map(Object.entries(drawing?.ends ?? {})),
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
    <figure data-anchor={id?.toLowerCase()} data-figure-id={id} {...stylex.props(styles.figure)}>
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

/** What a step's `focus` ids light up: each id, a group's members, and edges between lit ends. */
function stepFocus(focus: string[], drawing: SvgDiagram | undefined): StepFocus {
  if (!focus.length || !drawing) return { elements: new Set(), whole: true };
  const elements = new Set<string>();
  const add = (id: string) => {
    if (elements.has(id)) return;
    elements.add(id);
    for (const member of drawing.groups[id] ?? []) add(member);
  };
  for (const id of focus) add(id);
  for (const [edge, ends] of Object.entries(drawing.ends))
    if (ends.every((end) => elements.has(end))) elements.add(edge);
  return { elements, whole: false };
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

function collectSteps(children: ReactNode): StepItem[] {
  return Children.toArray(children).flatMap((child) => {
    if (!isValidElement<StepProps>(child)) return [];
    if (!(child.type as { diagramStep?: boolean }).diagramStep) return [];
    return [
      {
        ...(child.props.id ? { id: child.props.id } : {}),
        focus: (child.props.focus ?? "").split(/\s+/).filter(Boolean),
        content: child.props.children,
      },
    ];
  });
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
