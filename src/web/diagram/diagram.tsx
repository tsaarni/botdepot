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
import type { ArtifactDiagnostic } from "../../protocol/ws-ui.ts";
import { Diagnostics } from "../components/figure-diagnostics.tsx";
import { styled } from "../style/styled.ts";
import { fontSize, radius, space, theme } from "../style/theme.stylex.ts";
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
  revLabel?: string;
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
  revLabel,
  build,
  debug,
  stale = false,
  diagnostics,
  children,
}: DiagramFigureProps) {
  const marker = useId();
  const steps = collectSteps(children).map((step) => ({
    ...step,
    ...stepFocus(step.focus, drawing),
  }));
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
  const go = (step: number | undefined) =>
    setActive(step === undefined ? undefined : Math.max(0, Math.min(steps.length - 1, step)));
  const onKeyDown = (event: KeyboardEvent) => {
    if (!steps.length) return;
    if (event.key === "Escape" && active !== undefined) go(undefined);
    else if (event.key === "ArrowRight") go(active === undefined ? 0 : active + 1);
    else if (event.key === "ArrowLeft" && active !== undefined) go(active - 1);
    else if (event.key === "Enter" || event.key === " ")
      return openElement(elementOf(event.target));
    else return;
    event.preventDefault();
  };

  const yapparatusDiagnostics = (diagnostics ?? []).flatMap((d) =>
    isDiagnosticCode(d.code) ? [{ code: d.code, message: d.message }] : [],
  );

  return (
    <figure {...stylex.props(styles.card)}>
      {(id || revLabel) && (
        <div {...stylex.props(styles.header)}>
          <span {...stylex.props(styles.id)}>{id ?? "diagram"}</span>
          {revLabel && <span>{revLabel}</span>}
        </div>
      )}
      <div {...styled("figure-scroll", styles.body)}>
        <DiagramView
          diagram={drawing}
          title={label}
          debug={debug ?? false}
          stale={stale}
          marker={marker}
          figure={id}
          stateOf={stateOf}
          stepped={(element) => stepsOf(element).length > 0}
          {...(steps.length
            ? { onClick: (event: MouseEvent) => openElement(elementOf(event.target)), onKeyDown }
            : {})}
        />
        {drawing.legend.length > 0 && <Legend legend={drawing.legend} preview={setPreview} />}
        {steps.length > 0 && <StepControls steps={steps} active={active} go={go} />}
        {yapparatusDiagnostics.length > 0 && <Diagnostics items={yapparatusDiagnostics} />}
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
  const smooth = !window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  scroller.scrollBy({
    left: (left + right) / 2 - (view.left + view.right) / 2,
    behavior: smooth ? "smooth" : "auto",
  });
}

const styles = stylex.create({
  card: {
    marginBlock: space.md,
    marginInline: 0,
    backgroundColor: theme.surface,
    borderWidth: 1,
    borderStyle: "solid",
    borderColor: theme.border,
    borderRadius: radius.lg,
    overflow: "hidden",
  },
  header: {
    display: "flex",
    justifyContent: "space-between",
    alignItems: "center",
    paddingBlock: space.xs,
    paddingInline: space.md,
    borderBottomWidth: 1,
    borderBottomStyle: "solid",
    borderBottomColor: theme.border,
    fontFamily: theme.mono,
    fontSize: fontSize.xs,
    color: theme.textMuted,
  },
  id: {
    color: theme.text,
    fontWeight: 500,
  },
  body: {
    padding: space.lg,
    overflowX: "auto",
    "--figure-bg": theme.surface,
  },
  caption: {
    paddingBlock: space.sm,
    paddingInline: space.md,
    borderTopWidth: 1,
    borderTopStyle: "solid",
    borderTopColor: theme.border,
    fontSize: fontSize.xs,
    color: theme.textMuted,
    textAlign: "center",
  },
});
