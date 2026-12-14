/** `<Steps>`: a numbered walkthrough in a reply that steps the file viewer from link to link. */
import * as stylex from "@stylexjs/stylex";
import {
  Children,
  isValidElement,
  type KeyboardEvent,
  type ReactNode,
  useContext,
  useEffect,
  useId,
  useState,
} from "react";
import { CodeMarksContext } from "../code-links.ts";
import { activeWalkthrough, stepPlace } from "../code-walkthrough.ts";
import { AppIcon } from "../controls/app-icon.tsx";
import { Button } from "../controls/button.tsx";
import { useFileViewer } from "../file-viewer-context.tsx";
import { styled } from "../style/styled.ts";
import {
  fontSize,
  fontWeight,
  lineHeight,
  radius,
  space,
  theme,
  when,
} from "../style/theme.stylex.ts";

type ElementProps = { href?: unknown; children?: ReactNode };

/** The `href` of every link in `node`, in document order. */
function linkHrefs(node: ReactNode): string[] {
  return Children.toArray(node).flatMap((child) => {
    if (!isValidElement<ElementProps>(child)) return [];
    const own = typeof child.props.href === "string" ? [child.props.href] : [];
    return [...own, ...linkHrefs(child.props.children)];
  });
}

/** The contents of the items of the first list in `node`; nested lists stay inside their item. */
function listItems(node: ReactNode): ReactNode[] {
  for (const child of Children.toArray(node)) {
    if (!isValidElement<ElementProps>(child)) continue;
    const items = Children.toArray(child.props.children).filter(
      (item) => isValidElement<ElementProps>(item) && item.type === "li",
    );
    if (items.length) return items.map((item) => (item as { props: ElementProps }).props.children);
    const nested = listItems(child.props.children);
    if (nested.length) return nested;
  }
  return [];
}

/**
 * A card showing one item of the numbered list inside at a time, like a diagram's steps. Stepping
 * opens the file viewer at the step's link with its mark filled and the others faded, without
 * adding back or forward entries. The card keeps the height of its longest step.
 */
export function CodeSteps({ children }: { children?: ReactNode }) {
  const owner = useId();
  const viewer = useFileViewer();
  const marks = useContext(CodeMarksContext);
  const steps = listItems(children);
  // The step on screen; until the reader starts, the first one, and the viewer is left alone.
  const [active, setActive] = useState<number | undefined>(undefined);
  const shown = active ?? 0;

  // The viewer stops following a walkthrough that leaves the page.
  useEffect(() => () => activeWalkthrough.end(owner), [owner]);

  const go = (step: number | undefined) => {
    if (step === undefined || !steps.length) {
      setActive(undefined);
      activeWalkthrough.end(owner);
      return;
    }
    const next = Math.max(0, Math.min(steps.length - 1, step));
    setActive(next);
    const place = stepPlace(linkHrefs(steps[next]), marks) ?? undefined;
    if (place && viewer) viewer.openFile(place.target, { history: false });
    activeWalkthrough.set({
      owner,
      step: next,
      count: steps.length,
      ...(place ? { place } : {}),
      go,
    });
  };

  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key === "Escape" && active !== undefined) go(undefined);
    else if (event.key === "ArrowRight") go(active === undefined ? 0 : active + 1);
    else if (event.key === "ArrowLeft" && active !== undefined) go(active - 1);
    else return;
    event.preventDefault();
  };

  if (!steps.length) return <>{children}</>;

  return (
    <section aria-label="Walkthrough" onKeyDown={onKeyDown} {...styled("code-steps", styles.card)}>
      <header {...stylex.props(styles.header)}>
        <span {...stylex.props(styles.title)}>
          <AppIcon name="walkthrough" size={14} />
          Walkthrough
        </span>
        <span {...stylex.props(styles.controls)}>
          <Button
            variant="icon"
            size="small"
            aria-label="Previous step"
            title="Previous step (←)"
            disabled={!active}
            onClick={() => go(shown - 1)}
          >
            <AppIcon name="previous" size={14} />
          </Button>
          <span {...stylex.props(styles.count)}>
            {active === undefined
              ? `${steps.length} steps`
              : `Step ${active + 1} of ${steps.length}`}
          </span>
          <Button
            variant="icon"
            size="small"
            aria-label={active === undefined ? "Start walkthrough" : "Next step"}
            title={active === undefined ? "Start walkthrough (→)" : "Next step (→)"}
            disabled={active === steps.length - 1}
            onClick={() => go(active === undefined ? 0 : active + 1)}
          >
            <AppIcon name="next" size={14} />
          </Button>
          <Button
            variant="icon"
            size="small"
            aria-label="End walkthrough"
            title="End walkthrough (Esc)"
            disabled={active === undefined}
            onClick={() => go(undefined)}
          >
            <AppIcon name="close" size={14} />
          </Button>
        </span>
      </header>
      <ol aria-live="polite" {...stylex.props(styles.steps)}>
        {steps.map((content, i) => (
          <li
            // biome-ignore lint/suspicious/noArrayIndexKey: Steps are positional.
            key={i}
            {...stylex.props(styles.step, i !== shown && styles.stepHidden)}
          >
            {content}
          </li>
        ))}
      </ol>
    </section>
  );
}

const styles = stylex.create({
  // Sits in the reply's text column, like a paragraph.
  card: {
    gridColumn: "text-start / text-end",
    minWidth: 0,
    marginBlock: space.md,
    borderWidth: 1,
    borderStyle: "solid",
    borderColor: theme.border,
    borderInlineStartWidth: 3,
    borderInlineStartColor: theme.accent,
    borderRadius: radius.lg,
    backgroundColor: theme.surface,
    overflow: "hidden",
  },
  header: {
    display: "flex",
    alignItems: "center",
    gap: space.sm,
    minHeight: 36,
    paddingInlineStart: space.md,
    paddingInlineEnd: space.xs,
    fontSize: fontSize.xs,
    lineHeight: lineHeight.tight,
  },
  title: {
    display: "inline-flex",
    alignItems: "center",
    gap: space.xs,
    color: theme.textMuted,
    fontWeight: fontWeight.medium,
    textTransform: "uppercase",
    letterSpacing: "0.06em",
  },
  controls: {
    display: { default: "inline-flex", [when.print]: "none" },
    alignItems: "center",
    marginInlineStart: "auto",
  },
  count: {
    minWidth: 76,
    color: theme.textMuted,
    textAlign: "center",
    fontVariantNumeric: "tabular-nums",
  },
  // Every step sits in one grid cell, so the card is as tall as the longest and never jumps.
  steps: {
    display: { default: "grid", [when.print]: "block" },
    marginBlock: 0,
    paddingTop: 0,
    paddingBottom: space.md,
    paddingInlineStart: { default: space.md, [when.print]: space.xl },
    paddingInlineEnd: space.md,
    listStyleType: { default: "none", [when.print]: "decimal" },
    color: theme.text,
  },
  step: {
    gridArea: "1 / 1",
    minWidth: 0,
  },
  stepHidden: {
    visibility: { default: "hidden", [when.print]: "visible" },
  },
});
