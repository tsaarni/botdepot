/**
 * `Dock`, the bottom of the chat panel that holds the plan bar, the agent's waiting request, and
 * the composer. With a mouse it lies over the timeline, starting in its compact single-line
 * composer so typing or pasting anywhere outside a text field writes and sends without expanding
 * it. Clicking the text field, the queued count, or an ended session's bar opens the full composer
 * with model/mode pickers, queued prompts, and the plan bar; it minimizes again on its Minimize
 * button, Cmd/Ctrl+J, or tabbing out, never on a click elsewhere, keeping any draft in the compact
 * bar. A waiting request shows in both states and takes the page's keys while it waits. It keeps
 * room below the timeline's last item for the height it covers (`dock-room.ts`), published on its
 * parent as `--dock-room` and `--dock-cover`, and stops short of the timeline's scrollbar
 * (`--dock-scrollbar`) so the scrollbar stays reachable. On touch screens it is always expanded
 * and takes its own space.
 */
import * as stylex from "@stylexjs/stylex";
import {
  type FocusEvent,
  type KeyboardEvent,
  type MouseEvent,
  type ReactNode,
  type Ref,
  type SetStateAction,
  useCallback,
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useRef,
  useState,
  type WheelEvent,
} from "react";
import { coverChanged, type DockRoom, initialDockRoom, promptSent } from "../dock-room.ts";
import { sessionView, updateSessionView } from "../session-views.ts";
import { styled } from "../style/styled.ts";
import { layer, space, theme, when } from "../style/theme.stylex.ts";
import { replaceText } from "../text-field-edit.ts";

export interface DockState {
  expanded: boolean;
  expand: () => void;
  /** Minimize the expanded dock and move focus out of it; undefined where it is always expanded. */
  minimize?: () => void;
}

export interface DockHandle {
  expandAndFocus: () => void;
  /** Focus the prompt without expanding the dock, so ↑ recalls the last prompt. */
  focusPrompt: () => void;
}

export interface DockProps {
  /** The session whose dock this is; it keeps the dock open or minimized across switches and reloads. */
  sessionId: string;
  dockRef?: Ref<DockHandle>;
  children: (dock: DockState) => ReactNode;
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
const IS_MAC = typeof navigator !== "undefined" && /mac/i.test(navigator.platform);

function isEditableTarget(target: EventTarget | null): boolean {
  return (
    target instanceof HTMLElement &&
    (target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName))
  );
}

/**
 * True when a key or paste event lands on the page rather than a text field, a form, an
 * expanded file drawer, the sessions nav, a dialog, or a listbox, so the dock may send it to the
 * prompt.
 */
function isPageTarget(target: EventTarget | null): boolean {
  return !(
    isEditableTarget(target) ||
    (target instanceof Element && target.closest("form")) ||
    document.querySelector(
      '.file-drawer[data-expanded="true"], .sessions-nav, [role="dialog"], [role="listbox"]',
    )
  );
}

/** Keys that edit or send a waiting draft when focus is on the page itself. */
const EDIT_KEYS = new Set(["Backspace", "Delete", "Enter"]);

export function Dock({ sessionId, dockRef, children }: DockProps) {
  const rootRef = useRef<HTMLDivElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const measureCoverRef = useRef<(isOpen: boolean) => void>(() => {});
  const markSentRef = useRef<() => void>(() => {});
  const [isTouch] = useState(
    () => typeof window !== "undefined" && window.matchMedia("(hover: none)").matches,
  );
  const [open, setOpenState] = useState(() => sessionView(sessionId).dockOpen ?? false);
  const setOpen = useCallback(
    (next: SetStateAction<boolean>) =>
      setOpenState((was) => {
        const value = typeof next === "function" ? next(was) : next;
        updateSessionView(sessionId, { dockOpen: value || undefined });
        return value;
      }),
    [sessionId],
  );
  const expanded = isTouch || open;

  const expand = useCallback(() => {
    setOpen(true);
    requestAnimationFrame(() => {
      const root = rootRef.current;
      if (!root) return;
      const active = document.activeElement;
      if (!active || active === document.body || !root.contains(active)) {
        root.querySelector<HTMLElement>("textarea:not(:disabled), button:not(:disabled)")?.focus();
      }
    });
  }, [setOpen]);

  /** Focus the prompt, or the continue card's Launch button when the session has ended. */
  const focusPrompt = useCallback(() => {
    rootRef.current
      ?.querySelector<HTMLElement>("textarea:not(:disabled), .continue-card button:not(:disabled)")
      ?.focus();
  }, []);

  useImperativeHandle(
    dockRef,
    () => ({
      expandAndFocus: () => {
        setOpen(true);
        requestAnimationFrame(() => focusPrompt());
      },
      focusPrompt,
    }),
    [focusPrompt, setOpen],
  );

  // Keep room below the timeline for what the dock covers, and scroll the timeline when the dock
  // grows over content the reader saw or gives that back.
  useLayoutEffect(() => {
    const panel = panelRef.current;
    const host = rootRef.current?.parentElement;
    const scroller = host?.querySelector<HTMLElement>(".timeline-scroller");
    const frame = scroller?.querySelector<HTMLElement>(".timeline-frame");
    const inner = frame?.parentElement;
    if (!panel || !host || !scroller || !frame || !inner) return;
    if (window.matchMedia("(hover: none)").matches) return;

    let state: DockRoom = initialDockRoom;
    let wasOpen = panel.dataset.open === "true";
    function publish() {
      host?.style.setProperty("--dock-room", `${state.cover}px`);
      host?.style.setProperty("--dock-cover", `${state.cover}px`);
    }
    function measureCover(isOpen: boolean) {
      if (!panel || !scroller || !frame || !inner) return;
      const cover = panel.offsetHeight;
      if (cover === state.cover) {
        wasOpen = isOpen;
        return;
      }
      // The timeline's bottom padding is the room plus a fixed margin below the last item.
      const margin = Number.parseFloat(getComputedStyle(inner).paddingBottom) - state.cover;
      const change = state.cover === 0 || (wasOpen && !isOpen) ? "back" : "open";
      const next = coverChanged(
        state,
        cover,
        {
          contentBottom: frame.getBoundingClientRect().bottom + Math.max(0, margin),
          viewBottom: scroller.getBoundingClientRect().bottom,
        },
        change,
      );
      state = next.state;
      wasOpen = isOpen;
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
    measureCover(panel.dataset.open === "true");

    // Leave the timeline's scrollbar uncovered; its width changes as it appears and goes.
    function measureScrollbar() {
      if (!host || !scroller) return;
      host.style.setProperty(
        "--dock-scrollbar",
        `${scroller.offsetWidth - scroller.clientWidth}px`,
      );
    }
    const scrollbarObserver = new ResizeObserver(measureScrollbar);
    scrollbarObserver.observe(scroller);
    measureScrollbar();
    return () => {
      measureCoverRef.current = () => {};
      markSentRef.current = () => {};
      coverObserver.disconnect();
      scrollbarObserver.disconnect();
      host.style.removeProperty("--dock-room");
      host.style.removeProperty("--dock-cover");
      host.style.removeProperty("--dock-scrollbar");
    };
  }, []);

  useLayoutEffect(() => {
    measureCoverRef.current(expanded);
  }, [expanded]);

  useEffect(() => {
    // Cmd/Ctrl+J toggles the composer dock; typing or pasting anywhere outside a text field
    // focuses the prompt without expanding the dock. Space still scrolls the page.
    function onKeyDown(e: globalThis.KeyboardEvent) {
      const mod = IS_MAC ? e.metaKey && !e.ctrlKey : e.ctrlKey && !e.metaKey;
      if (!e.defaultPrevented && mod && !e.altKey && !e.shiftKey && e.key.toLowerCase() === "j") {
        if (document.querySelector(".sessions-nav")) return;
        e.preventDefault();
        setOpen((wasOpen) => {
          if (wasOpen) {
            const active = document.activeElement;
            if (active instanceof HTMLElement && rootRef.current?.contains(active)) active.blur();
            return false;
          }
          requestAnimationFrame(() => {
            rootRef.current
              ?.querySelector<HTMLElement>("textarea:not(:disabled), button:not(:disabled)")
              ?.focus();
          });
          return true;
        });
        return;
      }
      if (
        e.defaultPrevented ||
        e.ctrlKey ||
        e.metaKey ||
        e.altKey ||
        e.isComposing ||
        !isPageTarget(e.target) ||
        // A waiting request card answers the page's keys (`use-request-keys.ts`).
        document.querySelector("[data-request-card]")
      ) {
        return;
      }
      const prompt = rootRef.current?.querySelector<HTMLTextAreaElement>("textarea:not(:disabled)");
      if (!prompt) return;
      if (e.key.length === 1 && e.key !== " ") {
        prompt.focus();
        return;
      }
      // With a draft waiting and focus on the page rather than a control, Backspace and Delete
      // edit the draft and Enter sends it, as they would in the prompt.
      if (
        !EDIT_KEYS.has(e.key) ||
        e.shiftKey ||
        prompt.value === "" ||
        e.target !== document.body
      ) {
        return;
      }
      if (e.key === "Enter") {
        e.preventDefault();
        rootRef.current?.querySelector<HTMLButtonElement>(".send-button:not(:disabled)")?.click();
        return;
      }
      prompt.focus();
    }

    // A paste on the page, by any means (shortcut, menu, or a dictation tool), goes to the prompt
    // through the composer's own paste handling; plain text not taken there is inserted.
    function onPaste(e: globalThis.ClipboardEvent) {
      if (e.defaultPrevented || !e.clipboardData || !isPageTarget(e.target)) return;
      const prompt = rootRef.current?.querySelector<HTMLTextAreaElement>("textarea:not(:disabled)");
      if (!prompt) return;
      e.preventDefault();
      prompt.focus();
      const forwarded = new ClipboardEvent("paste", {
        clipboardData: e.clipboardData,
        bubbles: true,
        cancelable: true,
      });
      if (!prompt.dispatchEvent(forwarded)) return;
      const text = e.clipboardData.getData("text/plain");
      if (text) replaceText(prompt, prompt.selectionStart, prompt.selectionEnd, text);
    }

    document.addEventListener("keydown", onKeyDown);
    document.addEventListener("paste", onPaste);
    return () => {
      document.removeEventListener("keydown", onKeyDown);
      document.removeEventListener("paste", onPaste);
    };
  }, [setOpen]);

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

  /** Moves focus out of the dock and minimizes it, returning the whole timeline to reading. */
  function collapseAndBlur() {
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

  /**
   * Enter in the prompt sends. Escape moves focus out of the dock without minimizing it, so a
   * second Escape, now on the page, stops a running turn; an open menu or dialog takes it first.
   */
  function onKeyDownInDock(e: KeyboardEvent<HTMLDivElement>) {
    if (
      e.key === "Escape" &&
      !e.defaultPrevented &&
      !e.ctrlKey &&
      !e.metaKey &&
      !e.altKey &&
      !e.shiftKey &&
      !e.nativeEvent.isComposing &&
      !document.querySelector('[role="dialog"], [role="menu"], [role="listbox"]')
    ) {
      // Escape in the request card answers it; elsewhere in the dock it leaves the field.
      const active = document.activeElement;
      if (
        active instanceof HTMLElement &&
        rootRef.current?.contains(active) &&
        !active.closest("[data-request-card]")
      ) {
        e.preventDefault();
        active.blur();
      }
      return;
    }
    if (
      e.target instanceof HTMLTextAreaElement &&
      e.key === "Enter" &&
      !e.shiftKey &&
      !e.nativeEvent.isComposing
    ) {
      noteIfSent();
    }
  }

  /** Tabbing completely out of the expanded dock minimizes it (never on pointer-down blur). */
  function onBlurInDock(e: FocusEvent<HTMLDivElement>) {
    if (!open || !(e.relatedTarget instanceof Element)) return;
    if (rootRef.current?.contains(e.relatedTarget)) return;
    if (!e.relatedTarget.matches(":focus-visible")) return;
    setOpen(false);
  }

  /**
   * Send keeps the current dock state and returns focus to the prompt; clicking the text field
   * or empty composer space expands the full composer.
   */
  function onClickInDock(e: MouseEvent<HTMLDivElement>) {
    if (!(e.target instanceof Element) || e.target.closest("[data-request-card]")) return;
    if (e.target.closest(".send-button")) {
      noteIfSent();
      focusPrompt();
      return;
    }
    if (e.target.closest("textarea")) {
      setOpen(true);
      return;
    }
    if (!e.target.closest("button, a, input, select, [role]")) {
      setOpen(true);
      focusPrompt();
    }
  }

  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: keys and clicks bubble up from the composer's own controls.
    <div
      ref={rootRef}
      onKeyDown={onKeyDownInDock}
      onBlur={onBlurInDock}
      onClick={onClickInDock}
      onWheel={onWheel}
      {...styled("dock", styles.root)}
    >
      <div
        ref={panelRef}
        data-open={expanded}
        data-ui-spot="dock"
        {...styled("dock-panel", styles.panel, expanded && styles.panelOpen)}
      >
        {children({ expanded, expand, minimize: isTouch ? undefined : collapseAndBlur })}
      </div>
    </div>
  );
}

const styles = stylex.create({
  root: {
    display: { default: "block", [when.print]: "none" },
    position: { default: "absolute", [when.noHover]: "relative" },
    left: 0,
    /**
     * How far the dock stops short of the timeline's content box: a strip beside overlay
     * scrollbars, which take no width. The composer pads its right side by this much less,
     * so it stays centred on the timeline frame.
     */
    "--dock-overlap": {
      default: `max(0px, ${space.lg} - var(--dock-scrollbar, 0px))`,
      [when.noHover]: "0px",
    },
    /** Stops at the timeline's scrollbar (`--dock-scrollbar`) so it stays reachable. */
    right: {
      default: "calc(var(--dock-scrollbar, 0px) + var(--dock-overlap))",
      [when.noHover]: "auto",
    },
    bottom: 0,
    flexShrink: 0,
    zIndex: layer.raised,
    pointerEvents: { default: "none", [when.noHover]: "auto" },
  },
  /** The composer (and plan bar when expanded) over a short fade, so timeline text does not show through. */
  panel: {
    paddingTop: { default: space.lg, [when.noHover]: 0 },
    backgroundImage: {
      default: `linear-gradient(to bottom, transparent, ${theme.canvas} ${space.lg})`,
      [when.noHover]: "none",
    },
    pointerEvents: "auto",
  },
  panelOpen: {
    paddingTop: { default: space.xl, [when.noHover]: 0 },
    backgroundImage: {
      default: `linear-gradient(to bottom, transparent, ${theme.canvas} ${space.xl})`,
      [when.noHover]: "none",
    },
  },
});
