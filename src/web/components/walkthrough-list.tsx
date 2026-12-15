/** A numbered list in a reply that walks through its links to lines in files, one at a time. */
import * as stylex from "@stylexjs/stylex";
import {
  Children,
  createContext,
  isValidElement,
  type MouseEvent,
  type ReactNode,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useSyncExternalStore,
} from "react";
import { AppIcon } from "../controls/app-icon.tsx";
import { Button } from "../controls/button.tsx";
import { KeyHints } from "../controls/key-hints.tsx";
import { isEditableTarget } from "../editable-target.ts";
import { useFileViewer } from "../file-viewer-context.tsx";
import {
  activeWalkthrough,
  isWalkthrough,
  type StepLink,
  walkthroughStops,
} from "../file-walkthrough.ts";
import { styled } from "../style/styled.ts";
import { duration, radius, space, theme } from "../style/theme.stylex.ts";
import { MarkNumber } from "./mark-number.tsx";

type ElementProps = { href?: unknown; title?: unknown; children?: ReactNode };

/** Every link in `node`, in document order. */
function stepLinks(node: ReactNode): StepLink[] {
  return Children.toArray(node).flatMap((child) => {
    if (!isValidElement<ElementProps>(child)) return [];
    const { href, title } = child.props;
    const own =
      typeof href === "string" ? [{ href, ...(typeof title === "string" ? { title } : {}) }] : [];
    return [...own, ...stepLinks(child.props.children)];
  });
}

/**
 * The contents of the items of a numbered list where two or more items link to lines in a file, as
 * its walkthrough steps; `null` for any other list.
 */
export function walkthroughSteps(listChildren: ReactNode): ReactNode[] | null {
  const items = Children.toArray(listChildren).flatMap((item) =>
    isValidElement<ElementProps>(item) && item.type === "li" ? [item.props.children] : [],
  );
  return isWalkthrough(items.map(stepLinks)) ? items : null;
}

/** The href of the walkthrough's current link inside its item, `undefined` elsewhere; links with it show as current. */
export const WalkthroughLinkContext = createContext<string | undefined>(undefined);

/**
 * A numbered list read as a walkthrough of its links to lines in files. "Step through", or a
 * click on one of those links, opens the file viewer at it with its mark filled; the arrow keys
 * move from link to link and Esc ends. The current item and link are highlighted. Stepping does
 * not add back or forward entries.
 */
export function WalkthroughList({ steps, start }: { steps: ReactNode[]; start?: number }) {
  const owner = useId();
  const viewer = useFileViewer();
  const items = useRef<(HTMLLIElement | null)[]>([]);
  const walkthrough = useSyncExternalStore(activeWalkthrough.subscribe, activeWalkthrough.get);
  const current = walkthrough?.owner === owner ? walkthrough.stops[walkthrough.stop] : undefined;
  const active = current !== undefined;

  // The viewer stops following a walkthrough that leaves the page.
  useEffect(() => () => activeWalkthrough.end(owner), [owner]);

  // Listens in the capture phase so Esc ends the walkthrough before it closes the viewer.
  useEffect(() => {
    if (!active) return;
    const onKeyDown = (ev: KeyboardEvent) => {
      const shown = activeWalkthrough.get();
      if (shown?.owner !== owner) return;
      if (isEditableTarget(ev.target) || ev.metaKey || ev.ctrlKey || ev.altKey || ev.shiftKey)
        return;
      if (ev.key === "ArrowRight") shown.go(shown.stop + 1);
      else if (ev.key === "ArrowLeft") shown.go(shown.stop - 1);
      else if (ev.key === "Escape") shown.go(undefined);
      else return;
      ev.preventDefault();
      ev.stopPropagation();
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [active, owner]);

  // Keeps the current item in sight while the arrow keys step through a long list.
  const currentItem = current?.item;
  useLayoutEffect(() => {
    if (currentItem !== undefined) items.current[currentItem]?.scrollIntoView({ block: "nearest" });
  }, [currentItem]);

  const stops = walkthroughStops(steps.map(stepLinks), start);
  const go = (stop: number | undefined) => {
    if (stop === undefined || !stops.length) {
      activeWalkthrough.end(owner);
      return;
    }
    const next = Math.max(0, Math.min(stops.length - 1, stop));
    // Going to the stop already shown, as past either end, leaves the viewer as it is.
    const shown = activeWalkthrough.get();
    if (shown?.owner === owner && shown.stop === next) return;
    const place = stops[next];
    if (place && viewer) viewer.openFile(place.target, { history: false });
    activeWalkthrough.set({ owner, stops, stop: next, go });
  };

  // A click on a link to lines starts or moves the walkthrough there instead of only opening it.
  const onItemClick = (event: MouseEvent, item: number) => {
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    const link = event.target instanceof Element ? event.target.closest("a[href]") : null;
    const href = link?.getAttribute("href");
    const stop = stops.findIndex((s) => s.item === item && s.href === href);
    if (stop < 0) return;
    event.preventDefault();
    event.stopPropagation();
    go(stop);
  };

  return (
    <div {...styled("walkthrough-list", styles.steps)}>
      <ol start={start} {...stylex.props(styles.list)}>
        {steps.map((content, i) => (
          <li
            // biome-ignore lint/suspicious/noArrayIndexKey: Steps are positional.
            key={i}
            ref={(el) => {
              items.current[i] = el;
            }}
            aria-current={currentItem === i ? "step" : undefined}
            onClickCapture={(event) => onItemClick(event, i)}
            {...stylex.props(
              styles.step,
              currentItem === i && styles.stepActive,
              active && currentItem !== i && styles.stepFaded,
            )}
          >
            <span {...stylex.props(styles.number)}>
              <MarkNumber
                number={(start ?? 1) + i}
                kind={stops.find((s) => s.item === i)?.kind}
                tone={
                  currentItem === i
                    ? "solid"
                    : stops.some((s) => s.item === i)
                      ? "outline"
                      : "plain"
                }
                size="medium"
              />
            </span>
            <div {...stylex.props(styles.content)}>
              <WalkthroughLinkContext value={currentItem === i ? current?.href : undefined}>
                {content}
              </WalkthroughLinkContext>
            </div>
          </li>
        ))}
      </ol>
      <div {...stylex.props(styles.controls)}>
        <Button size="small" variant="ghost" onClick={() => go(active ? undefined : 0)}>
          <AppIcon name="walkthrough" size={14} />
          {active ? "End walkthrough" : "Step through"}
        </Button>
        {active && (
          <KeyHints
            hints={[
              ["←→", "step"],
              ["Esc", "end"],
            ]}
          />
        )}
      </div>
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
  controls: {
    display: "flex",
    alignItems: "center",
    gap: space.sm,
    marginTop: space.xs,
  },
  // The badges replace the list's own numbers; the semantic list stays.
  list: {
    display: "flex",
    flexDirection: "column",
    marginBlock: 0,
    paddingInlineStart: 0,
    listStyleType: "none",
  },
  // Padded past the text column on both sides, so the highlight wraps the badge and the text
  // while both keep the column's left edge.
  step: {
    display: "flex",
    gap: space.sm,
    marginInline: `calc(-1 * ${space.sm})`,
    paddingBlock: space.xs,
    paddingInline: space.sm,
    borderRadius: radius.md,
    transitionProperty: "background-color, opacity",
    transitionDuration: duration.fast,
    transitionTimingFunction: "ease-out",
  },
  // An accent bar along the left edge sets the current item apart from the faded rest.
  stepActive: {
    backgroundColor: theme.accentSurface,
    boxShadow: `inset 3px 0 0 ${theme.accent}`,
    color: theme.text,
  },
  // The other items step back while a walkthrough runs; pointing at one brings it partway back.
  stepFaded: {
    opacity: { default: 0.45, ":hover": 0.8 },
  },
  // As tall as the first line of text, so the badge centers on it.
  number: {
    display: "flex",
    alignItems: "center",
    height: "1lh",
  },
  content: {
    flexGrow: 1,
    minWidth: 0,
  },
});
