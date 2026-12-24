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
import { AppIcon } from "../../base/controls/app-icon.tsx";
import { Button } from "../../base/controls/button.tsx";
import { KeyHints } from "../../base/controls/key-hints.tsx";
import { isEditableTarget } from "../../base/keys.ts";
import { styled } from "../../base/style/styled.ts";
import { duration, space, theme } from "../../base/style/theme.stylex.ts";
import { useFileViewer } from "../../data/files/file-viewer-context.tsx";
import {
  activeWalkthrough,
  isWalkthrough,
  type StepLink,
  walkthroughStops,
} from "../../data/files/file-walkthrough.ts";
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

/** Elements in an item that keep their own click: links, form controls, diagrams, and media. */
const ITEM_CONTROLS =
  'a[href], button, input, select, textarea, summary, label, [role="button"], [data-figure], audio, video';

/** The href of the walkthrough's current link inside its item, `undefined` elsewhere; links with it show as current. */
export const WalkthroughLinkContext = createContext<string | undefined>(undefined);

/**
 * A numbered list read as a walkthrough of its links to lines in files. "Step through", a click
 * on one of those links, or a click elsewhere in an item with one opens the file viewer at the link
 * (an item's first) with its mark filled; the arrow keys move from link to link, and Esc or a
 * click outside the list and the viewer ends. The current item and link are highlighted. Stepping does
 * not add back or forward entries.
 */
export function WalkthroughList({ steps, start }: { steps: ReactNode[]; start?: number }) {
  const owner = useId();
  const viewer = useFileViewer();
  const root = useRef<HTMLDivElement>(null);
  const items = useRef<(HTMLLIElement | null)[]>([]);
  const walkthrough = useSyncExternalStore(
    activeWalkthrough.subscribe,
    activeWalkthrough.get,
    activeWalkthrough.get,
  );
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
  // A click elsewhere in an item goes to the item's first link, unless it lands on another
  // control or ends a text selection.
  const onItemClick = (event: MouseEvent, item: number) => {
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    if (!(event.target instanceof Element)) return;
    const control = event.target.closest(ITEM_CONTROLS);
    let stop: number;
    if (control?.matches("a[href]")) {
      const href = control.getAttribute("href");
      stop = stops.findIndex((s) => s.item === item && s.href === href);
      if (stop < 0) return;
      event.preventDefault();
      event.stopPropagation();
    } else {
      if (control || window.getSelection()?.isCollapsed === false) return;
      stop = stops.findIndex((s) => s.item === item);
      if (stop < 0) return;
    }
    go(stop);
  };

  // A click outside the list ends the walkthrough. The file viewer belongs to it, and the quote
  // pill quotes text selected in it, so clicks there do not.
  useEffect(() => {
    if (!active) return;
    const onClick = (ev: globalThis.MouseEvent) => {
      if (!(ev.target instanceof Element) || !ev.target.isConnected) return;
      if (root.current?.contains(ev.target) || ev.target.closest(".file-drawer, .quote-pill"))
        return;
      activeWalkthrough.end(owner);
    };
    document.addEventListener("click", onClick, true);
    return () => document.removeEventListener("click", onClick, true);
  }, [active, owner]);

  return (
    <div ref={root} {...styled("walkthrough-list", styles.steps)}>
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
            {...stylex.props(styles.step, currentItem === i && styles.stepActive)}
          >
            <span {...stylex.props(styles.rail)}>
              <span {...stylex.props(styles.number)}>
                <MarkNumber
                  number={(start ?? 1) + i}
                  kind={currentItem === i ? current?.kind : undefined}
                  tone={currentItem === i ? "solid" : "plain"}
                  size="medium"
                />
              </span>
              {i < steps.length - 1 && <span {...stylex.props(styles.line)} />}
            </span>
            <div
              {...stylex.props(styles.content, active && currentItem !== i && styles.contentFaded)}
            >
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
  // The drawn numbers replace the list's own; the semantic list stays.
  list: {
    display: "flex",
    flexDirection: "column",
    marginBlock: 0,
    paddingInlineStart: 0,
    listStyleType: "none",
  },
  // Items touch, so each item's line segment runs on into the next item's number.
  step: {
    display: "flex",
    gap: space.sm,
  },
  stepActive: {
    color: theme.text,
  },
  /** The number and, below it, the line joining it to the next item's number. */
  rail: {
    display: "flex",
    flexDirection: "column",
    alignItems: "center",
    flexShrink: 0,
  },
  // As tall as the first line of text, so the number centers on it.
  number: {
    display: "flex",
    alignItems: "center",
    height: "1lh",
  },
  line: {
    flexGrow: 1,
    width: 1,
    marginBlock: space.xxs,
    backgroundColor: theme.border,
  },
  content: {
    flexGrow: 1,
    minWidth: 0,
    paddingBottom: space.sm,
    transitionProperty: "opacity",
    transitionDuration: duration.fast,
    transitionTimingFunction: "ease-out",
  },
  // The other items step back while a walkthrough runs; pointing at one brings it partway back.
  contentFaded: {
    opacity: { default: 0.45, ":hover": 0.8 },
  },
});
