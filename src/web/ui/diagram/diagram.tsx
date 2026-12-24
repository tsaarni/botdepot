/** The figure that shows a compiled JSON diagram in chat, with its walkthrough steps. */
import { type KeyboardEvent, type MouseEvent, useEffect, useId, useState } from "react";
import { type StepView, stepFocus } from "../../../diagram-next/step-view.ts";
import type { SvgDiagram } from "../../../diagram-next/svg-diagram.ts";
import type { ArtifactDiagnostic } from "../../../protocol/ws-ui.ts";
import { usePromptReferences } from "../../data/prompt-references.ts";
import { FailedFigure, FigureFrame, FigureNote, useFigureReference } from "./figure-frame.tsx";
import { StepControls, type StepItem } from "./step-controls.tsx";
import { eventElement, revealFocused, stepAbout, stepByDrawingKey } from "./stepping.ts";
import { SvgDiagramView } from "./svg-diagram-view.tsx";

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
  /** What to say below the drawing, or in place of one. */
  note?: string;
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
  note,
}: DiagramFigureProps) {
  const marker = useId();
  const promptRefs = usePromptReferences();
  const reference = useFigureReference({ id, caption, sourceLines });
  const steps = drawing
    ? items.map((step) => ({ ...step, ...stepFocus(step.focus, drawing.groups, drawing.ends) }))
    : [];
  const canSelectElements = reference !== undefined;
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

  useEffect(() => {
    if (active !== undefined)
      revealFocused(document.querySelector(`[data-figure="${CSS.escape(marker)}"]`));
  }, [active, marker]);

  const label = caption ?? id ?? "Diagram";
  /** Offer the Quote pill for the element `el`. */
  const offer = (
    el: Element,
    target: { elementId: string; label: string },
    point?: { left: number; top: number },
  ) => {
    if (!reference || !promptRefs) return;
    const ref = reference(el, target);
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
    const el = eventElement(event.nativeEvent);
    const step = stepAbout(el?.dataset.id, steps, active);
    if (step !== undefined) go(step);
    if (canSelectElements) offerElement(el, { left: event.clientX, top: event.clientY });
  };
  const onKeyDown = (event: KeyboardEvent) =>
    stepByDrawingKey(event, { active, count: steps.length, go });

  return (
    <FigureFrame
      id={id}
      caption={caption}
      sourceLines={sourceLines}
      revision={revision}
      failedRevision={failedRevision}
    >
      {drawing ? (
        <SvgDiagramView
          diagram={drawing}
          title={label}
          marker={marker}
          stale={stale}
          interactive={steps.length > 0 || canSelectElements}
          view={view}
          onLegend={setEntry}
          {...(steps.length || canSelectElements ? { onClick: handleClick } : {})}
          {...(steps.length ? { onKeyDown } : {})}
        />
      ) : (
        !note && <FailedFigure diagnostics={diagnostics ?? []} />
      )}
      {note && <FigureNote>{note}</FigureNote>}
      {drawing && steps.length > 0 && <StepControls steps={steps} active={active} go={go} />}
    </FigureFrame>
  );
}
