/**
 * `Dock`, the bottom of the chat panel that holds the plan bar and composer. With a mouse it
 * lies over the timeline, hidden behind a one-line hint until the hint is clicked, a key is
 * typed, or focus enters it. Sending keeps it open; it closes on a click elsewhere on the page
 * while the prompt is empty, or on Escape in an empty prompt. It keeps room below the
 * timeline's last item for the height it covers (`dock-room.ts`), published on its parent as
 * `--dock-room` and `--dock-cover`. On touch screens it is always open and takes its own space.
 */
import * as stylex from "@stylexjs/stylex";
import {
  type FocusEvent,
  type KeyboardEvent,
  type MouseEvent,
  type ReactNode,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type WheelEvent,
} from "react";
import type { SessionStatus } from "../../protocol/ws-ui.ts";
import { AppIcon } from "../controls/app-icon.tsx";
import { Button } from "../controls/button.tsx";
import { coverChanged, type DockRoom, initialDockRoom, promptSent } from "../dock-room.ts";
import { sessionPrompt } from "../session-prompt.ts";
import { styled } from "../style/styled.ts";
import {
  duration,
  fontSize,
  layer,
  lineHeight,
  radius,
  sizes,
  space,
  theme,
  when,
} from "../style/theme.stylex.ts";
import { SessionStatusIcon } from "./session-status-icon.tsx";

export interface DockProps {
  status: SessionStatus;
  /** A copy that no agent has been attached to yet. */
  awaitingAgent: boolean;
  queuedCount: number;
  onCancel: () => void;
  children: ReactNode;
}

/** True when an element between `target` and `root` can still scroll by `deltaY` itself. */
function canScrollWithin(target: Element, root: Element, deltaY: number): boolean {
  for (let el: Element | null = target; el && el !== root; el = el.parentElement) {
    const { overflowY } = getComputedStyle(el);
    if (overflowY !== "auto" && overflowY !== "scroll") continue;
    const room = deltaY < 0 ? el.scrollTop : el.scrollHeight - el.clientHeight - el.scrollTop;
    if (room > 0) return true;
  }
  return false;
}

/** True when a key event types into an editable element, so the dock must not take it. */
function isEditableTarget(target: EventTarget | null): boolean {
  return (
    target instanceof HTMLElement &&
    (target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName))
  );
}

export function Dock({ status, awaitingAgent, queuedCount, onCancel, children }: DockProps) {
  const rootRef = useRef<HTMLDivElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const hintRef = useRef<HTMLDivElement>(null);
  const measureCoverRef = useRef<(isOpen: boolean) => void>(() => {});
  const markSentRef = useRef<() => void>(() => {});
  const [open, setOpen] = useState(false);

  const isEnded = status === "ended" || status === "error";
  const isBusy = status === "running" || status === "waiting_permission";

  /** Focus the prompt, or the continue command's copy button when the session has ended. */
  function focusPrompt() {
    rootRef.current
      ?.querySelector<HTMLElement>("textarea:not(:disabled), .continue-session button")
      ?.focus();
  }

  // Keep room below the timeline for what the dock covers, and scroll the timeline when the dock
  // grows over content the reader saw or gives that back. Closed, it covers the hint; open, the
  // panel.
  useLayoutEffect(() => {
    const panel = panelRef.current;
    const hint = hintRef.current;
    const host = rootRef.current?.parentElement;
    const scroller = host?.querySelector<HTMLElement>(".timeline-scroller");
    const frame = scroller?.querySelector<HTMLElement>(".timeline-frame");
    const inner = frame?.parentElement;
    if (!panel || !hint || !host || !scroller || !frame || !inner) return;
    if (window.matchMedia("(hover: none)").matches) return;

    let state: DockRoom = initialDockRoom;
    function publish() {
      host?.style.setProperty("--dock-room", `${state.cover}px`);
      host?.style.setProperty("--dock-cover", `${state.cover}px`);
    }
    function measureCover(isOpen: boolean) {
      if (!panel || !hint || !scroller || !frame || !inner) return;
      const cover = isOpen ? panel.offsetHeight : hint.offsetHeight;
      if (cover === state.cover) return;
      // The timeline's bottom padding is the room plus a fixed margin below the last item.
      const margin = Number.parseFloat(getComputedStyle(inner).paddingBottom) - state.cover;
      const next = coverChanged(
        state,
        cover,
        {
          contentBottom: frame.getBoundingClientRect().bottom + Math.max(0, margin),
          viewBottom: scroller.getBoundingClientRect().bottom,
        },
        isOpen ? "open" : "back",
      );
      state = next.state;
      // Scroll back before the room shrinks and forward after it grows, so nothing is clamped.
      if (next.shift < 0) scroller.scrollTop += next.shift;
      publish();
      if (next.shift > 0) scroller.scrollTop += next.shift;
    }

    measureCoverRef.current = measureCover;
    markSentRef.current = () => {
      state = promptSent(state);
    };
    const coverObserver = new ResizeObserver(() => measureCover(panel.dataset.open === "true"));
    coverObserver.observe(panel);
    coverObserver.observe(hint);
    measureCover(panel.dataset.open === "true");
    return () => {
      measureCoverRef.current = () => {};
      markSentRef.current = () => {};
      coverObserver.disconnect();
      host.style.removeProperty("--dock-room");
      host.style.removeProperty("--dock-cover");
    };
  }, []);

  // Opening or closing changes what the dock covers without resizing either part.
  useLayoutEffect(() => {
    measureCoverRef.current(open);
  }, [open]);

  useEffect(() => {
    // Typing anywhere outside a text field starts a prompt. Space still scrolls the page.
    function onKeyDown(e: globalThis.KeyboardEvent) {
      if (
        e.defaultPrevented ||
        e.ctrlKey ||
        e.metaKey ||
        e.altKey ||
        e.key.length !== 1 ||
        e.key === " " ||
        isEditableTarget(e.target)
      ) {
        return;
      }
      rootRef.current?.querySelector("textarea")?.focus();
    }

    // A finished click elsewhere on the page closes an empty dock. Closing on the click, not on
    // the blur at pointer down, keeps the timeline still until the clicked control has its click.
    function onClick(e: globalThis.MouseEvent) {
      const root = rootRef.current;
      if (!root || !(e.target instanceof Node) || root.contains(e.target)) return;
      if ((root.querySelector("textarea")?.value ?? "").trim() !== "") return;
      setOpen(false);
    }

    document.addEventListener("keydown", onKeyDown);
    document.addEventListener("click", onClick);
    return () => {
      document.removeEventListener("keydown", onKeyDown);
      document.removeEventListener("click", onClick);
    };
  }, []);

  /** Focus in the panel opens the dock; focus on the hint's own Stop button does not. */
  function onFocus(e: FocusEvent<HTMLDivElement>) {
    if (panelRef.current?.contains(e.target)) setOpen(true);
  }

  /** Scrolling over the dock scrolls the timeline behind it, unless a prompt or menu can scroll. */
  function onWheel(e: WheelEvent<HTMLDivElement>) {
    const root = rootRef.current;
    if (!root || !(e.target instanceof Element) || canScrollWithin(e.target, root, e.deltaY)) {
      return;
    }
    root.parentElement
      ?.querySelector(".timeline-scroller")
      ?.scrollBy({ left: e.deltaX, top: e.deltaY });
  }

  /** Moves focus out of the dock and closes it, returning the whole timeline to reading. */
  function collapse() {
    const active = document.activeElement;
    if (active instanceof HTMLElement && rootRef.current?.contains(active)) active.blur();
    setOpen(false);
  }

  /** Once the composer has sent its draft, forget the lift: the reply now holds the place. */
  function noteIfSent() {
    const prompt = rootRef.current?.querySelector("textarea");
    if (!prompt || prompt.value.trim() === "") return;
    requestAnimationFrame(() => {
      if (prompt.value === "") markSentRef.current();
    });
  }

  /** Enter sends and keeps the dock open; Escape in an empty prompt closes. */
  function onKeyDownInDock(e: KeyboardEvent<HTMLDivElement>) {
    if (!(e.target instanceof HTMLTextAreaElement)) return;
    if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
      noteIfSent();
    } else if (e.key === "Escape" && !e.defaultPrevented && e.target.value.trim() === "") {
      collapse();
    }
  }

  /** The send button sends and returns focus to the prompt; a click on empty composer space focuses it. */
  function onClickInDock(e: MouseEvent<HTMLDivElement>) {
    if (!(e.target instanceof Element)) return;
    if (e.target.closest(".send-button")) {
      noteIfSent();
      focusPrompt();
    } else if (!e.target.closest("button, a, input, textarea, select, [role]")) {
      focusPrompt();
    }
  }

  const hintText = sessionPrompt(status, awaitingAgent).hint;

  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: focus, keys, and clicks bubble up from the composer's own controls.
    <div
      ref={rootRef}
      onFocus={onFocus}
      onKeyDown={onKeyDownInDock}
      onClick={onClickInDock}
      onWheel={onWheel}
      {...styled("dock", styles.root)}
    >
      <div
        ref={panelRef}
        data-open={open}
        {...styled("dock-panel", styles.panel, open && styles.panelOpen)}
      >
        {children}
      </div>

      <div ref={hintRef} {...styled("dock-hint", styles.hintWrap, open && styles.hintWrapHidden)}>
        <div {...stylex.props(styles.hint, open && styles.hintInert)}>
          <button
            type="button"
            tabIndex={-1}
            onClick={focusPrompt}
            {...stylex.props(styles.hintButton, isEnded && styles.hintButtonEnded)}
          >
            {status !== "idle" && <SessionStatusIcon status={status} decorative />}
            <span {...stylex.props(styles.hintText)}>{hintText}</span>
            {queuedCount > 0 && (
              <span {...stylex.props(styles.hintMeta)}>
                <AppIcon name="queue" />
                {queuedCount} queued
              </span>
            )}
          </button>
          {isBusy && (
            <Button
              variant="icon"
              size="small"
              tabIndex={-1}
              aria-label="Stop"
              title="Stop the current turn"
              onClick={onCancel}
            >
              <AppIcon name="stop" />
            </Button>
          )}
          {/* Where the composer's Send button sits, so Stop lines up with the composer's Stop. */}
          {isBusy && (
            <span aria-hidden="true" {...stylex.props(styles.sendSpace)}>
              <Button variant="primary" tabIndex={-1} disabled>
                <AppIcon name="send" size={16} />
              </Button>
            </span>
          )}
        </div>
      </div>
    </div>
  );
}

const styles = stylex.create({
  root: {
    display: { default: "block", [when.print]: "none" },
    position: { default: "absolute", [when.noHover]: "relative" },
    insetInline: 0,
    bottom: 0,
    flexShrink: 0,
    zIndex: layer.raised,
    pointerEvents: { default: "none", [when.noHover]: "auto" },
  },
  /** The plan bar and composer over a short fade, so timeline text does not show through. */
  panel: {
    paddingTop: { default: space.xl, [when.noHover]: 0 },
    backgroundImage: {
      default: `linear-gradient(to bottom, transparent, ${theme.canvas} ${space.xl})`,
      [when.noHover]: "none",
    },
    opacity: { default: 0, [when.noHover]: 1 },
    transform: { default: "translateY(12px)", [when.noHover]: "none" },
    transitionProperty: "opacity, transform",
    transitionDuration: duration.fast,
    transitionTimingFunction: "ease-out",
  },
  panelOpen: {
    opacity: 1,
    transform: "none",
    pointerEvents: "auto",
  },
  /** The hint sits where the composer's box sits, in the same frame and bottom padding. */
  hintWrap: {
    display: { default: "flex", [when.noHover]: "none" },
    justifyContent: "center",
    position: "absolute",
    insetInline: 0,
    bottom: 0,
    paddingTop: space.lg,
    paddingBottom: space.lg,
    paddingInline: { default: space.xl3, [when.narrow]: space.lg },
    /** Masks the strip around the hint, so timeline text does not show below it. */
    backgroundImage: `linear-gradient(to bottom, transparent, ${theme.canvas} ${space.lg})`,
    transitionProperty: "opacity",
    transitionDuration: duration.fast,
    transitionTimingFunction: "ease-out",
  },
  hintWrapHidden: {
    opacity: 0,
  },
  hintInert: {
    pointerEvents: "none",
  },
  hint: {
    display: "flex",
    alignItems: "center",
    /** The same gap and end padding as the composer's actions, so Stop sits where the composer's does. */
    gap: space.sm,
    width: "100%",
    maxWidth: sizes.frameWidth,
    paddingInlineEnd: space.sm,
    borderWidth: 1,
    borderStyle: "solid",
    borderColor: theme.border,
    borderRadius: radius.lg,
    backgroundColor: theme.canvas,
    pointerEvents: "auto",
  },
  hintButton: {
    display: "flex",
    alignItems: "center",
    gap: space.sm,
    flex: 1,
    minWidth: 0,
    minHeight: sizes.control,
    paddingBlock: space.xs,
    paddingInline: space.md,
    borderWidth: 0,
    backgroundColor: "transparent",
    color: theme.textMuted,
    fontFamily: "inherit",
    fontSize: fontSize.sm,
    lineHeight: lineHeight.normal,
    textAlign: "start",
    cursor: "text",
  },
  /** An ended session opens to the command that continues it, not to a prompt. */
  hintButtonEnded: {
    cursor: "pointer",
  },
  hintText: {
    flex: 1,
    minWidth: 0,
    overflow: "hidden",
    textOverflow: "ellipsis",
    whiteSpace: "nowrap",
  },
  /** An invisible copy of the composer's Send button, holding its place. */
  sendSpace: {
    display: "inline-flex",
    flexShrink: 0,
    visibility: "hidden",
  },
  hintMeta: {
    display: "inline-flex",
    alignItems: "center",
    gap: space.xs,
    flexShrink: 0,
    fontSize: fontSize.xs,
  },
});
