/** Adapted `<Diagram>` and `<Step>` components from `yapparatus` for BotDepot chat artifacts. */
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
  type CompiledDiagram,
  type ElementState,
  edgeEnds,
  elementState,
  type StepView,
  stepFocus,
  stepOnlyElements,
} from "../../diagram/drawing.ts";
import { isDiagnosticCode } from "../../document/diagnostic.ts";
import type { ArtifactDiagnostic, PromptReference } from "../../protocol/ws-ui.ts";
import { Diagnostics } from "../components/figure-diagnostics.tsx";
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
import { DiagramView } from "./diagram-view.tsx";
import { Legend } from "./legend.tsx";
import { StepControls, type StepItem } from "./step-controls.tsx";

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
  drawing: CompiledDiagram;
  id?: string;
  caption?: string;
  /** The revision shown; the header names it from 2 on. */
  revision?: number;
  /** A later revision that failed to compile, while `revision` stays on screen. */
  failedRevision?: number;
  build?: boolean;
  debug?: boolean;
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
  debug,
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
  const [preview, setPreview] = useState<string[]>();

  const view: StepView = {
    steps,
    active,
    build: build ?? false,
    stepOnly: stepOnlyElements(drawing),
    ends: edgeEnds(drawing),
    ...(preview ? { preview } : {}),
  };
  const stateOf = (element: string): ElementState => elementState(element, view);

  useEffect(() => {
    if (active !== undefined) revealFocused(marker);
  }, [active, marker]);

  const label = caption ?? id ?? "Diagram";
  const elementOf = (target: EventTarget) =>
    target instanceof Element
      ? target.closest<SVGElement>("[data-element-id]")?.dataset.elementId
      : undefined;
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
  const offerElement = (target: EventTarget, point?: { left: number; top: number }) => {
    const selection = window.getSelection();
    if (selection && !selection.isCollapsed) return;
    const el = target instanceof Element ? target.closest<SVGElement>("[data-element-id]") : null;
    const elementId = el?.dataset.elementId;
    if (!el || !elementId) return;
    offer(el, { elementId, label: el.dataset.title || elementId }, point);
  };
  const go = (step: number | undefined) =>
    setActive(step === undefined ? undefined : Math.max(0, Math.min(steps.length - 1, step)));
  const handleClick = (event: MouseEvent) => {
    if (steps.length) openElement(elementOf(event.target));
    if (canSelectElements) offerElement(event.target, { left: event.clientX, top: event.clientY });
  };
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key === "Enter" || event.key === " ") {
      const element = elementOf(event.target);
      if (!element) return;
      event.preventDefault();
      if (steps.length) openElement(element);
      if (canSelectElements) offerElement(event.target);
      return;
    }
    if (!steps.length) return;
    if (event.key === "Escape" && active !== undefined) go(undefined);
    else if (event.key === "ArrowRight") go(active === undefined ? 0 : active + 1);
    else if (event.key === "ArrowLeft" && active !== undefined) go(active - 1);
    else return;
    event.preventDefault();
  };

  const yapparatusDiagnostics = (diagnostics ?? []).flatMap((d) =>
    isDiagnosticCode(d.code) ? [{ code: d.code, message: d.message }] : [],
  );

  return (
    <figure data-anchor={id?.toLowerCase()} data-figure-id={id} {...stylex.props(styles.figure)}>
      {id && (
        <div {...stylex.props(styles.header)}>
          {canSelectElements ? (
            <button
              type="button"
              title={`Add figure ${id} to the prompt`}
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
          <DiagramView
            diagram={drawing}
            title={label}
            debug={debug ?? false}
            stale={stale}
            selectable={canSelectElements}
            marker={marker}
            figure={id}
            stateOf={stateOf}
            stepped={(element) => stepsOf(element).length > 0}
            {...(steps.length || canSelectElements ? { onClick: handleClick, onKeyDown } : {})}
          />
          {drawing.legend.length > 0 && <Legend legend={drawing.legend} preview={setPreview} />}
          {steps.length > 0 && <StepControls steps={steps} active={active} go={go} />}
          {yapparatusDiagnostics.length > 0 && <Diagnostics items={yapparatusDiagnostics} />}
        </div>
      </div>
      {caption && <figcaption {...stylex.props(styles.caption)}>{caption}</figcaption>}
    </figure>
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
  const svg = document.querySelector(`svg[data-figure="${CSS.escape(marker)}"]`);
  const scroller = svg?.closest<HTMLElement>(".figure-scroll");
  if (!svg || !scroller || scroller.scrollWidth <= scroller.clientWidth) return;
  const boxes = [...svg.querySelectorAll("[data-state=focus]")].map((e) =>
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
    fontWeight: fontWeight.semibold,
    color: theme.text,
  },
  /** Keeps the title color and underlines on hover: clicking adds the figure as a chip to the prompt. */
  titleLink: {
    paddingBlock: 0,
    paddingInline: 0,
    borderWidth: 0,
    borderRadius: radius.sm,
    backgroundColor: "transparent",
    fontFamily: "inherit",
    lineHeight: "inherit",
    textAlign: "start",
    color: theme.text,
    textDecoration: { default: "none", ":hover": "underline" },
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
});
