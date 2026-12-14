/** `<Steps>`: a numbered walkthrough in a reply that steps the file viewer from link to link. */
import * as stylex from "@stylexjs/stylex";
import {
  Children,
  isValidElement,
  type MouseEvent,
  type ReactNode,
  useContext,
  useEffect,
  useId,
  useSyncExternalStore,
} from "react";
import { CodeMarksContext } from "../code-links.ts";
import { activeWalkthrough, stepPlace } from "../code-walkthrough.ts";
import { AppIcon } from "../controls/app-icon.tsx";
import { Button } from "../controls/button.tsx";
import { parseFileLinkHref, useFileViewer } from "../file-viewer-context.tsx";
import { styled } from "../style/styled.ts";
import { duration, radius, space, theme } from "../style/theme.stylex.ts";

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
 * The numbered list inside, read as a walkthrough: "Step through", or a click on a step's link,
 * opens the file viewer at that step's link with its mark filled and the step's text in a card
 * over the code. The current item is highlighted. Steps do not add back or forward entries.
 */
export function CodeSteps({ children }: { children?: ReactNode }) {
  const owner = useId();
  const viewer = useFileViewer();
  const marks = useContext(CodeMarksContext);
  const steps = listItems(children);
  const walkthrough = useSyncExternalStore(activeWalkthrough.subscribe, activeWalkthrough.get);
  const active = walkthrough?.owner === owner ? walkthrough.step : undefined;

  // The viewer stops following a walkthrough that leaves the page.
  useEffect(() => () => activeWalkthrough.end(owner), [owner]);

  const go = (step: number | undefined) => {
    if (step === undefined || !steps.length) {
      activeWalkthrough.end(owner);
      return;
    }
    const next = Math.max(0, Math.min(steps.length - 1, step));
    // Going to the step already shown, as past either end, leaves the viewer as it is.
    const shown = activeWalkthrough.get();
    if (shown?.owner === owner && shown.step === next) return;
    const content = steps[next];
    const place = stepPlace(linkHrefs(content), marks) ?? undefined;
    if (place && viewer) viewer.openFile(place.target, { history: false });
    activeWalkthrough.set({
      owner,
      step: next,
      count: steps.length,
      content,
      ...(place ? { place } : {}),
      go,
    });
  };

  // A click on a step's file link starts or moves the walkthrough there instead of only opening it.
  const onStepClick = (event: MouseEvent, i: number) => {
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    const link = event.target instanceof Element ? event.target.closest("a[href]") : null;
    if (!link || !parseFileLinkHref(link.getAttribute("href") ?? undefined)) return;
    event.preventDefault();
    event.stopPropagation();
    go(i);
  };

  if (!steps.length) return <>{children}</>;

  return (
    <div {...styled("code-steps", styles.steps)}>
      <ol {...stylex.props(styles.list)}>
        {steps.map((content, i) => (
          <li
            // biome-ignore lint/suspicious/noArrayIndexKey: Steps are positional.
            key={i}
            aria-current={active === i ? "step" : undefined}
            onClickCapture={(event) => onStepClick(event, i)}
            {...stylex.props(styles.step, active === i && styles.stepActive)}
          >
            {content}
          </li>
        ))}
      </ol>
      <Button size="small" variant="ghost" onClick={() => go(active === undefined ? 0 : undefined)}>
        <AppIcon name="walkthrough" size={14} />
        {active === undefined ? "Step through" : "End walkthrough"}
      </Button>
    </div>
  );
}

const styles = stylex.create({
  // Sits in the reply's text column, like a paragraph.
  steps: {
    gridColumn: "text-start / text-end",
    minWidth: 0,
    marginBottom: space.md,
  },
  list: {
    marginBlock: 0,
    paddingInlineStart: space.lg,
  },
  // The highlight spreads past the text with a shadow, so the list keeps its layout.
  step: {
    borderRadius: radius.sm,
    transitionProperty: "background-color, box-shadow",
    transitionDuration: duration.fast,
    transitionTimingFunction: "ease-out",
  },
  stepActive: {
    backgroundColor: theme.accentSurface,
    boxShadow: `0 0 0 ${space.xs} ${theme.accentSurface}`,
    color: theme.text,
  },
});
