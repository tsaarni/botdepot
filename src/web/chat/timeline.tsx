/** Scrollable conversation timeline: one left edge in a centered frame, text at 600px, wide blocks snapped wider. */
import * as stylex from "@stylexjs/stylex";
import {
  memo,
  type ReactNode,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import type {
  AgentMessageFrom,
  PromptReference,
  TeamMember,
  TimelineItem,
} from "../../protocol/ws-ui.ts";
import { attachmentUrl } from "../attachments.ts";
import { AppIcon, type AppIconName } from "../controls/app-icon.tsx";
import {
  FileViewerContext,
  fetchSessionDiff,
  fetchSessionFile,
  useFileViewer,
} from "../file-viewer-context.tsx";
import { AssistantMessage } from "../mdx-renderer.tsx";
import { PromptReferenceContext, usePromptReferences } from "../prompt-reference-context.tsx";
import { widthFrameAttribute } from "../prose/breakout.tsx";
import { readScrollAnchor, scrollToAnchor } from "../scroll-anchor.ts";
import { sessionView, updateSessionView } from "../session-views.ts";
import { focus } from "../style/focus.ts";
import { styled } from "../style/styled.ts";
import {
  duration,
  fontSize,
  fontWeight,
  layer,
  lineHeight,
  radius,
  sizes,
  space,
  theme,
  when,
} from "../style/theme.stylex.ts";
import {
  agentMessageRole,
  groupTimelineIntoTurns,
  hasTeamMessage,
  quoteAuthorLabel,
  stabilizeTurns,
  type Turn,
  turnDurationMs,
} from "../turns.ts";
import { MessageMeta, messageMetaHost } from "./message-meta.tsx";
import { ReferenceChips } from "./reference-chips.tsx";
import { SentStep } from "./sent-step.tsx";
import { TurnRail } from "./turn-rail.tsx";
import { TurnSteps } from "./turn-steps.tsx";

const PIN_THRESHOLD_PX = 48;
/** A scroll this soon after a wheel, scrolling key, touch, or pointer press counts as the reader's. */
const USER_SCROLL_MS = 1000;
/** Keys that scroll the timeline; other keys, such as Enter to send, do not unpin it. */
const SCROLL_KEYS = new Set(["ArrowUp", "ArrowDown", "PageUp", "PageDown", "Home", "End", " "]);
/** Keys that scroll the timeline up; Shift+Space does too. */
const SCROLL_UP_KEYS = new Set(["ArrowUp", "PageUp", "Home"]);

/** Part of the previous page that a PageUp or PageDown step keeps in view. */
const PAGE_OVERLAP_PX = 48;
/** How far an ArrowUp or ArrowDown step scrolls, as browsers do. */
const LINE_STEP_PX = 40;
/** How long after the last scroll event the timeline saves where the reader is, in ms. */
const SAVE_DELAY_MS = 200;

function isEditableTarget(target: EventTarget | null): boolean {
  return (
    target instanceof HTMLElement &&
    (target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName))
  );
}

/**
 * Whether the timeline takes a plain scrolling key itself. PageUp and PageDown page it from the
 * composer prompt and from any target that is neither another field nor inside an overlay with
 * its own scrolling. The other scrolling keys go to it only with focus on the page body, as after
 * Escape leaves the prompt: the browser would scroll the page, which does not scroll.
 */
function timelineTakesKey(e: KeyboardEvent): boolean {
  if (!SCROLL_KEYS.has(e.key)) return false;
  if (e.defaultPrevented || e.isComposing || e.altKey || e.ctrlKey || e.metaKey) return false;
  if (e.shiftKey && e.key !== " ") return false;
  if (document.querySelector('[role="dialog"], [role="menu"], [role="listbox"], .sessions-nav')) {
    return false;
  }
  // A waiting choice question moves its highlight with the arrow keys (`request-keys.ts`).
  if (
    (e.key === "ArrowUp" || e.key === "ArrowDown") &&
    document.querySelector('[data-request-card] [role="radiogroup"]')
  ) {
    return false;
  }
  const target = e.target;
  if (e.key !== "PageUp" && e.key !== "PageDown") return target === document.body;
  if (!(target instanceof Element)) return true;
  if (target.closest(".file-drawer")) return false;
  return !isEditableTarget(target) || target.matches(".composer textarea");
}
/** Max characters captured in a single chat quote reference. */
const MAX_QUOTE_CHARS = 4000;

type QuoteSource = "reply" | "prompt" | "thought" | "tool";

interface PendingQuote {
  ref: PromptReference;
  top: number;
  left: number;
  clearSelection?: boolean;
}

function elementOfNode(node: Node | null): Element | null {
  if (!node) return null;
  return node instanceof Element ? node : node.parentElement;
}

function isExcludedFromQuote(el: Element | null): boolean {
  if (!el) return true;
  return Boolean(
    el.closest(".message-meta, .turn-rail, .permission-card, button, svg, [data-no-quote]"),
  );
}

/**
 * Narrows a selection range to the text it covers inside `frame`, outside excluded chrome.
 * Dragging past a message's last sentence ends the selection in the meta row below it, so its
 * endpoints alone cannot decide quotability. Returns `null` when no quotable text is selected.
 */
function quotableRange(range: Range, frame: Element): Range | null {
  const common = range.commonAncestorContainer;
  // A TreeWalker never yields its root, so a selection inside one text node walks from its parent.
  const container = common.nodeType === Node.TEXT_NODE ? common.parentNode : common;
  const root = container && frame.contains(container) ? container : frame;
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT, {
    acceptNode: (node) => {
      if (!range.intersectsNode(node)) return NodeFilter.FILTER_REJECT;
      if (node instanceof Element) {
        return isExcludedFromQuote(node) ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_SKIP;
      }
      if (isExcludedFromQuote(node.parentElement)) return NodeFilter.FILTER_REJECT;
      return node.textContent?.trim() ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_REJECT;
    },
  });
  const first = walker.nextNode();
  if (!first) return null;
  let last = first;
  for (let node = walker.nextNode(); node; node = walker.nextNode()) last = node;
  const clipped = document.createRange();
  clipped.setStart(first, first === range.startContainer ? range.startOffset : 0);
  clipped.setEnd(
    last,
    last === range.endContainer ? range.endOffset : (last.textContent?.length ?? 0),
  );
  return clipped;
}

function parseQuoteSource(raw: string | undefined): QuoteSource {
  if (raw === "prompt" || raw === "thought" || raw === "tool") return raw;
  return "reply";
}

export interface TimelineProps {
  sessionId: string;
  items: TimelineItem[];
  guests?: TeamMember[];
  /** This session's `@name` without the `@`. */
  selfName: string;
  /** The user's name in team chats, without the `@`; `you` shows as is. */
  userName: string;
  selfAgent?: string;
  /** True while the session has guests or is a guest. */
  inTeam: boolean;
  isBusy: boolean;
  /** Rewind to the reply before the prompt `itemId`, dropping that prompt and what follows. */
  onRewind: (itemId: string) => void;
  /** Load a sent prompt into the composer to edit and resend it. */
  onEditPrompt: (prompt: NonNullable<Turn["userMessage"]>) => void;
  /** The session this one is a copy of; its name opens it. */
  copiedFrom?: { sessionId: string; title: string };
  onOpenSession: (sessionId: string) => void;
}

export const Timeline = memo(function Timeline({
  sessionId,
  items,
  guests,
  selfName,
  userName,
  selfAgent,
  inTeam,
  isBusy,
  onRewind,
  onEditPrompt,
  copiedFrom,
  onOpenSession,
}: TimelineProps) {
  const hasGuests = (guests?.length ?? 0) > 0;
  const guestSessionIds = useMemo(
    () => new Map(guests?.map((g) => [g.name, g.sessionId])),
    [guests],
  );
  // Team turns read as chat runs, also after the team breaks up while its messages remain.
  const isTeamTimeline = useMemo(
    () => inTeam || hasTeamMessage(items, sessionId),
    [inTeam, items, sessionId],
  );
  const self = useMemo<RunSpeaker | undefined>(
    () =>
      isTeamTimeline
        ? { sessionId, name: `@${selfName}`, ...(selfAgent ? { agentName: selfAgent } : {}) }
        : undefined,
    [isTeamTimeline, sessionId, selfName, selfAgent],
  );
  const scrollerRef = useRef<HTMLDivElement>(null);
  const frameRef = useRef<HTMLDivElement>(null);
  /** Where the reader left this session in this tab; restored once its turns are on the page. */
  const [savedScroll] = useState(() => sessionView(sessionId).scroll);
  const restoreRef = useRef(savedScroll);
  const pinnedRef = useRef(!savedScroll);
  const prevTurnsRef = useRef<Turn[]>([]);
  const [isPinned, setIsPinned] = useState(!savedScroll);
  const [pendingQuote, setPendingQuote] = useState<PendingQuote | null>(null);
  const promptRefs = usePromptReferences();
  const canQuote = Boolean(promptRefs?.canAttach);

  const offerReference = useCallback(
    (ref: PromptReference, anchor: { left: number; top: number }) => {
      if (!canQuote) return;
      const top = Math.max(48, anchor.top - 36);
      const left = Math.min(Math.max(48, anchor.left), window.innerWidth - 48);
      setPendingQuote({ ref, top, left });
    },
    [canQuote],
  );

  const timelinePromptRefs = useMemo(
    () => (promptRefs ? { ...promptRefs, offerReference } : null),
    [promptRefs, offerReference],
  );

  const turns = useMemo(() => {
    const next = stabilizeTurns(
      prevTurnsRef.current,
      groupTimelineIntoTurns(items, isBusy, sessionId),
    );
    prevTurnsRef.current = next;
    return next;
  }, [items, isBusy, sessionId]);

  // Precompute in O(n): the next host prompt for Rewind (skipping guest/orphan turns)
  // and whether any later turn contains a guest message.
  const { nextRewindPrompts, hasLaterGuest } = useMemo(() => {
    const nextRewindPrompts: Array<Turn["userMessage"] | undefined> = new Array(turns.length);
    const hasLaterGuest: boolean[] = new Array(turns.length);
    let nextHostPrompt: Turn["userMessage"] | undefined;
    let seenGuest = false;
    for (let i = turns.length - 1; i >= 0; i--) {
      nextRewindPrompts[i] = nextHostPrompt;
      hasLaterGuest[i] = seenGuest;
      const t = turns[i];
      if (t.userMessage && !t.userMessage.toGuests?.length) {
        nextHostPrompt = t.userMessage;
      }
      if (
        t.incoming ||
        (t.finalMessage && agentMessageRole(t.finalMessage, sessionId) === "note")
      ) {
        seenGuest = true;
      }
    }
    return { nextRewindPrompts, hasLaterGuest };
  }, [turns, sessionId]);

  // Return to the saved spot once, then keep the viewport on the latest content while pinned. A
  // saved turn that is gone, after a rewind or `/clear`, leaves the timeline at the end.
  useLayoutEffect(() => {
    const el = scrollerRef.current;
    if (!el || turns.length === 0) return;
    const restore = restoreRef.current;
    if (restore) {
      restoreRef.current = undefined;
      if (scrollToAnchor(el, restore)) return;
      pinnedRef.current = true;
      setIsPinned(true);
    }
    if (pinnedRef.current) el.scrollTop = el.scrollHeight;
  }, [turns]);

  // Save where the reader is shortly after scrolling stops, and when the session closes.
  const saveTimerRef = useRef(0);
  const saveScroll = useCallback(() => {
    saveTimerRef.current = 0;
    const el = scrollerRef.current;
    if (!el) return;
    const scroll = pinnedRef.current ? undefined : (readScrollAnchor(el) ?? undefined);
    updateSessionView(sessionId, { scroll });
  }, [sessionId]);
  useLayoutEffect(() => {
    const flush = () => {
      if (!saveTimerRef.current) return;
      window.clearTimeout(saveTimerRef.current);
      saveScroll();
    };
    // A reload or a closed tab does not unmount, and would drop a save still waiting.
    window.addEventListener("pagehide", flush);
    return () => {
      window.removeEventListener("pagehide", flush);
      flush();
    };
  }, [saveScroll]);

  const unpin = useCallback(() => {
    if (!pinnedRef.current) return;
    pinnedRef.current = false;
    setIsPinned(false);
  }, []);

  // Note when the reader acts, so only their scrolling unpins the timeline. The browser also
  // scrolls on its own, for scroll anchoring when turns render late, and that must not unpin it.
  // A step up unpins at once: a wheel or trackpad step is smaller than the pin threshold, and
  // while a reply streams, the next chunk would scroll a still-pinned timeline back down.
  const userScrollUntilRef = useRef(0);
  const pressedRef = useRef(false);
  useEffect(() => {
    const inTimeline = (target: EventTarget | null) => {
      const el = scrollerRef.current;
      return Boolean(el && el.scrollTop > 0 && target instanceof Node && el.contains(target));
    };
    let touchY = 0;
    const note = () => {
      userScrollUntilRef.current = performance.now() + USER_SCROLL_MS;
    };
    const wheel = (e: WheelEvent) => {
      note();
      if (e.deltaY < 0 && inTimeline(e.target)) unpin();
    };
    const touchStart = (e: TouchEvent) => {
      touchY = e.touches[0]?.clientY ?? 0;
    };
    const touchMove = (e: TouchEvent) => {
      note();
      const y = e.touches[0]?.clientY ?? touchY;
      if (y > touchY && inTimeline(e.target)) unpin();
      touchY = y;
    };
    const press = () => {
      pressedRef.current = true;
      note();
    };
    const release = () => {
      pressedRef.current = false;
      note();
    };
    const page = (el: HTMLElement, e: KeyboardEvent) => {
      // Page by the part the dock leaves visible, so no line hides behind it.
      const cover = Number.parseFloat(getComputedStyle(el).getPropertyValue("--dock-cover")) || 0;
      const visible = el.clientHeight - cover;
      const pageStep = Math.max(visible - PAGE_OVERLAP_PX, visible / 2);
      const max = el.scrollHeight - el.clientHeight;
      const up = SCROLL_UP_KEYS.has(e.key) || (e.key === " " && e.shiftKey);
      if (up && el.scrollTop > 0) unpin();
      const step = e.key.startsWith("Arrow") ? LINE_STEP_PX : pageStep;
      const next =
        e.key === "Home" ? 0 : e.key === "End" ? max : el.scrollTop + (up ? -step : step);
      el.scrollTop = Math.min(max, Math.max(0, next));
    };
    const key = (e: KeyboardEvent) => {
      if (!SCROLL_KEYS.has(e.key)) return;
      note();
      const el = scrollerRef.current;
      if (el && timelineTakesKey(e)) {
        e.preventDefault();
        page(el, e);
        return;
      }
      const up = SCROLL_UP_KEYS.has(e.key) || (e.key === " " && e.shiftKey);
      if (up && !isEditableTarget(e.target) && (scrollerRef.current?.scrollTop ?? 0) > 0) unpin();
    };
    const passive = { capture: true, passive: true };
    document.addEventListener("wheel", wheel, passive);
    document.addEventListener("touchstart", touchStart, passive);
    document.addEventListener("touchmove", touchMove, passive);
    document.addEventListener("keydown", key, true);
    document.addEventListener("pointerdown", press, true);
    document.addEventListener("pointerup", release, true);
    return () => {
      document.removeEventListener("wheel", wheel, { capture: true });
      document.removeEventListener("touchstart", touchStart, { capture: true });
      document.removeEventListener("touchmove", touchMove, { capture: true });
      document.removeEventListener("keydown", key, true);
      document.removeEventListener("pointerdown", press, true);
      document.removeEventListener("pointerup", release, true);
    };
  }, [unpin]);

  // Stay at the end while pinned when the content changes size without a new item: the dock's
  // room below it (`--dock-room`), or turns that render late under `content-visibility`.
  useEffect(() => {
    const el = scrollerRef.current;
    const inner = el?.firstElementChild;
    if (!el || !inner) return;
    const observer = new ResizeObserver(() => {
      if (pinnedRef.current) el.scrollTop = el.scrollHeight;
    });
    observer.observe(inner);
    return () => observer.disconnect();
  }, []);

  const lastScrollTopRef = useRef(0);
  const onScroll = useCallback(() => {
    const el = scrollerRef.current;
    if (!el) return;
    const movedUp = el.scrollTop < lastScrollTopRef.current;
    lastScrollTopRef.current = el.scrollTop;
    const distance = el.scrollHeight - el.scrollTop - el.clientHeight;
    const nearBottom = distance < PIN_THRESHOLD_PX;
    const byReader = pressedRef.current || performance.now() < userScrollUntilRef.current;
    // At the very end it stays pinned: content that shrinks (a folded card, a smaller dock) moves
    // the scroll position up to the new end, which is not the reader leaving it. Moving up near
    // the end, as the reader's wheel steps do, never pins again.
    const pin = distance <= 1 || (nearBottom ? !movedUp : !byReader && pinnedRef.current);
    if (pin !== pinnedRef.current && (pin || byReader)) {
      pinnedRef.current = pin;
      setIsPinned(pin);
    }
    if (!saveTimerRef.current) saveTimerRef.current = window.setTimeout(saveScroll, SAVE_DELAY_MS);
  }, [saveScroll]);

  const jumpToLatest = useCallback(() => {
    const el = scrollerRef.current;
    pinnedRef.current = true;
    setIsPinned(true);
    if (el) el.scrollTop = el.scrollHeight;
  }, []);

  useEffect(() => {
    if (!canQuote) return;
    const readSelection = () => {
      const frame = frameRef.current;
      const sel = window.getSelection();
      if (!frame || !sel || sel.isCollapsed || sel.rangeCount === 0) {
        setPendingQuote((prev) => (prev?.clearSelection ? null : prev));
        return;
      }
      const range = quotableRange(sel.getRangeAt(0), frame);
      const anchorEl = elementOfNode(range?.startContainer ?? null);
      const raw = range?.toString().trim();
      if (!range || !anchorEl || !raw) {
        setPendingQuote((prev) => (prev?.clearSelection ? null : prev));
        return;
      }
      const rect = range.getBoundingClientRect();
      if (rect.width === 0 && rect.height === 0) {
        setPendingQuote((prev) => (prev?.clearSelection ? null : prev));
        return;
      }
      const text =
        raw.length > MAX_QUOTE_CHARS ? `${raw.slice(0, MAX_QUOTE_CHARS)}… (truncated)` : raw;
      const itemEl = anchorEl.closest<HTMLElement>("[data-item-id]");
      const sourceEl = anchorEl.closest<HTMLElement>("[data-quote-source]");
      const top = Math.max(48, rect.top - 36);
      const left = Math.min(Math.max(48, rect.left + rect.width / 2), window.innerWidth - 48);
      const author = itemEl?.dataset.fromAuthor;
      const fromSessionId = itemEl?.dataset.fromSessionId;
      const itemId = itemEl?.dataset.itemId;
      setPendingQuote({
        ref: {
          kind: "quote",
          text,
          source: parseQuoteSource(sourceEl?.dataset.quoteSource),
          ...(itemId ? { itemId } : {}),
          ...(isTeamTimeline && author ? { author } : {}),
          ...(isTeamTimeline && fromSessionId ? { fromSessionId } : {}),
        },
        top,
        left,
        clearSelection: true,
      });
    };
    const clearQuote = () => setPendingQuote(null);
    const onPointerDown = (e: PointerEvent) => {
      if (e.target instanceof Element && e.target.closest(".quote-pill")) return;
      setPendingQuote((prev) => (prev && !prev.clearSelection ? null : prev));
    };
    const onEscape = (e: KeyboardEvent) => {
      if (e.key === "Escape") setPendingQuote(null);
    };
    const scroller = scrollerRef.current;
    document.addEventListener("selectionchange", readSelection);
    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onEscape);
    // Capture scroll events so horizontal scrolling inside a wide diagram also dismisses the pill.
    scroller?.addEventListener("scroll", clearQuote, { capture: true, passive: true });
    return () => {
      document.removeEventListener("selectionchange", readSelection);
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onEscape);
      scroller?.removeEventListener("scroll", clearQuote, { capture: true });
    };
  }, [canQuote, isTeamTimeline]);

  const attachPendingQuote = useCallback(() => {
    if (!pendingQuote || !promptRefs) return;
    promptRefs.attachReference(pendingQuote.ref);
    if (pendingQuote.clearSelection) window.getSelection()?.removeAllRanges();
    setPendingQuote(null);
  }, [pendingQuote, promptRefs]);

  return (
    <div data-ui-spot="timeline" {...styled("timeline-shell", styles.shell)}>
      <div ref={scrollerRef} onScroll={onScroll} {...styled("timeline-scroller", styles.scroller)}>
        <div {...styled("timeline-inner", styles.inner)}>
          <div
            ref={frameRef}
            {...{ [widthFrameAttribute]: "" }}
            {...styled("timeline-frame", styles.frame)}
          >
            {copiedFrom && (
              <p {...styled("copied-from", styles.copiedFrom)}>
                <AppIcon name="branch" />
                Copied from
                <button
                  type="button"
                  onClick={() => onOpenSession(copiedFrom.sessionId)}
                  {...stylex.props(styles.copiedFromLink)}
                >
                  {copiedFrom.title}
                </button>
              </p>
            )}
            <PromptReferenceContext value={timelinePromptRefs}>
              {turns.map((turn, idx) => {
                const nextPrompt = nextRewindPrompts[idx];
                const rewindHasGuestMessages = Boolean(
                  nextPrompt?.rewindable && hasLaterGuest[idx],
                );
                return (
                  <TurnView
                    key={turn.id}
                    sessionId={sessionId}
                    turn={turn}
                    isFirst={idx === 0}
                    nextPrompt={nextPrompt}
                    rewindHasGuestMessages={rewindHasGuestMessages}
                    isBusy={isBusy}
                    hasGuests={hasGuests}
                    guestSessionIds={guestSessionIds}
                    self={self}
                    userName={userName}
                    onRewind={onRewind}
                    onEditPrompt={onEditPrompt}
                    onOpenSession={onOpenSession}
                  />
                );
              })}
            </PromptReferenceContext>
          </div>
        </div>
      </div>

      <div aria-hidden="true" {...stylex.props(styles.fade)} />

      <TurnRail sessionId={sessionId} turns={turns} scrollerRef={scrollerRef} />

      {canQuote && pendingQuote && (
        <button
          type="button"
          onMouseDown={(e) => e.preventDefault()}
          onClick={attachPendingQuote}
          style={{ top: pendingQuote.top, left: pendingQuote.left }}
          {...styled("quote-pill", styles.quotePill, focus.ring)}
        >
          <AppIcon name="quote" size={13} />
          Quote
        </button>
      )}

      {!isPinned && (
        <div {...stylex.props(styles.jumpWrap)}>
          <button
            type="button"
            aria-label="Jump to latest"
            title="Jump to latest"
            onClick={jumpToLatest}
            {...styled("jump-latest", styles.jumpButton, focus.ring)}
          >
            <AppIcon name="arrowDown" size={16} />
          </button>
        </div>
      )}
    </div>
  );
});

const noticeIcons: Record<"info" | "warning" | "error", AppIconName> = {
  info: "note",
  warning: "warning",
  error: "caution",
};

const steerMarks: Record<
  "pending" | "delivered" | "dropped",
  { icon: AppIconName; label: string; title: string }
> = {
  pending: {
    icon: "pending",
    label: "Steering…",
    title: "Buffered by the agent; waiting for the next step",
  },
  delivered: {
    icon: "steer",
    label: "Steered",
    title: "Sent into the running turn",
  },
  dropped: {
    icon: "failed",
    label: "Not delivered",
    title: "Dropped when the turn stopped before the agent read it",
  },
};

/** Scope file links, `<Excerpt>`, `<Diagram>`, and `artifact:<id>` inside a guest message to the guest's session. */
function ScopedFileViewer({ sessionId, children }: { sessionId: string; children: ReactNode }) {
  const parent = useFileViewer();
  const value = useMemo(() => {
    if (!parent) return null;
    return {
      sessionId,
      openFile: (target: Parameters<typeof parent.openFile>[0]) =>
        parent.openFile({ ...target, sessionId }),
      fetchFile: (
        filePath: string,
        range?: { startLine?: number; endLine?: number },
        signal?: AbortSignal,
      ) => fetchSessionFile(sessionId, filePath, range, signal),
      fetchDiff: (
        req: { path: string; oldText?: string | null; newText: string },
        signal?: AbortSignal,
      ) => fetchSessionDiff(sessionId, req, signal),
    };
  }, [parent, sessionId]);
  return <FileViewerContext value={value}>{children}</FileViewerContext>;
}

/** The clock time of `ts`, as run headers show it. */
function clockTime(ts: number): string {
  return new Date(ts).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
}

/** The session that speaks in a `TeamRun`. */
interface RunSpeaker {
  /** With the `@`. */
  name: string;
  agentName?: string;
}

function speakerOf(from: AgentMessageFrom): RunSpeaker {
  return {
    name: from.name,
    ...(from.agentName ? { agentName: from.agentName } : {}),
  };
}

/**
 * One speaker's run of messages in a team timeline, like a chat program: its `@name` and time
 * head the run. `onOpen` makes the name open the speaker's session. `peer` marks another
 * session's agent: a message icon hanging left of the name, and the name in the accent. `to`
 * names a recipient other than this session (with the `@`), shown after the time.
 */
function TeamRun({
  speaker,
  ts,
  tag,
  peer = false,
  to,
  onOpen,
  children,
}: {
  speaker: RunSpeaker;
  ts?: number;
  /** Quiet words after the name, such as where a relayed prompt came from. */
  tag?: ReactNode;
  peer?: boolean;
  to?: string;
  onOpen?: () => void;
  children: ReactNode;
}) {
  return (
    <div {...styled("team-run", styles.run)}>
      <div data-no-quote="" {...styled("run-header", styles.runHeader)}>
        {peer && (
          <span aria-hidden="true" {...stylex.props(styles.peerIcon)}>
            <AppIcon name="peerMessage" size={14} />
          </span>
        )}
        {onOpen ? (
          <button
            type="button"
            onClick={onOpen}
            title={`${speaker.agentName ? `${speaker.agentName} · ` : ""}Open this agent's session`}
            {...stylex.props(
              styles.runName,
              styles.runNameLink,
              peer && styles.runNamePeer,
              focus.ring,
            )}
          >
            {speaker.name}
          </button>
        ) : (
          <span
            title={speaker.agentName}
            {...stylex.props(styles.runName, peer && styles.runNamePeer)}
          >
            {speaker.name}
          </span>
        )}
        {ts !== undefined && <span {...stylex.props(styles.runTime)}>{clockTime(ts)}</span>}
        {to && <span {...stylex.props(styles.runTime)}>→ {to}</span>}
        {tag && <span {...stylex.props(styles.runTag)}>· {tag}</span>}
      </div>
      <div {...stylex.props(styles.runBody)}>{children}</div>
    </div>
  );
}

/** This session's `@name` starting a message addressed to it, inline. */
function SelfChip({ name }: { /** With the `@`. */ name: string }) {
  return (
    <span data-no-quote="" {...styled("message-to", styles.guestMention)}>
      {name}
    </span>
  );
}

/**
 * Style leading `@<guest>` mentions inside a user bubble addressed to linked guests. A mention of
 * a guest still linked opens its session; one since uninvited stays plain.
 */
function renderPromptText(
  text: string,
  toGuests: string[] | undefined,
  guestSessionIds: Map<string, string>,
  onOpenSession: (sessionId: string) => void,
): ReactNode {
  if (!toGuests?.length) return text;
  const known = new Set(toGuests);
  const parts: ReactNode[] = [];
  let pos = 0;
  let matchedAny = false;
  while (pos < text.length) {
    const wsMatch = /^\s+/.exec(text.slice(pos));
    if (wsMatch) {
      parts.push(wsMatch[0]);
      pos += wsMatch[0].length;
    }
    if (text[pos] !== "@") break;
    const end = text.slice(pos).search(/\s/);
    const tokenEnd = end < 0 ? text.length : pos + end;
    const candidate = text.slice(pos + 1, tokenEnd);
    if (!known.has(candidate)) break;
    matchedAny = true;
    const guestId = guestSessionIds.get(candidate);
    parts.push(
      guestId ? (
        <button
          key={`${pos}-${candidate}`}
          type="button"
          onClick={() => onOpenSession(guestId)}
          title={`Open @${candidate}'s session`}
          {...stylex.props(styles.guestMention, styles.guestMentionLink, focus.ring)}
        >
          @{candidate}
        </button>
      ) : (
        <span key={`${pos}-${candidate}`} {...stylex.props(styles.guestMention)}>
          @{candidate}
        </span>
      ),
    );
    pos = tokenEnd;
  }
  if (!matchedAny) return text;
  if (pos < text.length) parts.push(text.slice(pos));
  return parts;
}

/**
 * A message from another session's agent that woke this one: a bubble in its sender's run,
 * scoped to the sender's session for files and diagrams. `canQuote` offers whole-message Quote.
 */
function TeamMessage({
  sessionId,
  item,
  canQuote,
}: {
  sessionId: string;
  item: Extract<TimelineItem, { kind: "agent_message" }>;
  canQuote: boolean;
}) {
  const promptRefs = usePromptReferences();
  const from = item.from;
  const quote = useCallback(() => {
    promptRefs?.attachReference({
      kind: "quote",
      text: item.text,
      itemId: item.id,
      source: "reply",
      author: quoteAuthorLabel(from),
      fromSessionId: from?.sessionId ?? sessionId,
      wholeReply: true,
    });
  }, [promptRefs, item, from, sessionId]);
  const body = <AssistantMessage text={item.text} blocks={item.blocks} isStreaming={false} />;
  return (
    <article
      aria-label={from ? `Message from ${from.name}` : "Message"}
      data-item-id={item.id}
      data-quote-source="reply"
      data-from-author={quoteAuthorLabel(from)}
      data-from-session-id={from?.sessionId}
      {...styled("incoming-message", messageMetaHost, styles.agentReply)}
    >
      <div {...styled("peer-bubble", styles.peerBubble)}>
        {from && from.sessionId !== sessionId ? (
          <ScopedFileViewer sessionId={from.sessionId}>{body}</ScopedFileViewer>
        ) : (
          body
        )}
      </div>
      <MessageMeta
        ts={item.timestamp}
        text={item.text}
        align="start"
        onQuote={canQuote ? quote : undefined}
      />
    </article>
  );
}

const TurnView = memo(function TurnView({
  sessionId,
  turn,
  isFirst,
  nextPrompt,
  rewindHasGuestMessages,
  isBusy,
  hasGuests,
  guestSessionIds,
  self,
  userName,
  onRewind,
  onEditPrompt,
  onOpenSession,
}: {
  sessionId: string;
  turn: Turn;
  isFirst: boolean;
  /** The prompt that starts the next turn; when the agent can fork before it, this reply offers Rewind. */
  nextPrompt: Turn["userMessage"];
  rewindHasGuestMessages: boolean;
  isBusy: boolean;
  hasGuests: boolean;
  /** Session ids of the linked guests by name, so `@name` in a prompt opens that guest. */
  guestSessionIds: Map<string, string>;
  /** This session as a speaker, when it is or was in a team: its turns then read as chat runs. */
  self?: RunSpeaker;
  userName: string;
  onRewind: (itemId: string) => void;
  onEditPrompt: (prompt: NonNullable<Turn["userMessage"]>) => void;
  onOpenSession: (sessionId: string) => void;
}) {
  const promptRefs = usePromptReferences();
  const showSteps = turn.steps.length > 0 || turn.isActive;
  const prompt = turn.userMessage;
  const finalMsg = turn.finalMessage;
  const isForeignReply = Boolean(finalMsg && agentMessageRole(finalMsg, sessionId) === "note");
  const replyAuthor = finalMsg ? quoteAuthorLabel(finalMsg.from) : undefined;
  const replyFromSessionId = finalMsg?.from?.sessionId ?? sessionId;
  const handleQuoteReply = useCallback(() => {
    if (!finalMsg || !promptRefs?.canAttach) return;
    promptRefs.attachReference({
      kind: "quote",
      text: finalMsg.text,
      itemId: finalMsg.id,
      source: "reply",
      author: quoteAuthorLabel(finalMsg.from),
      fromSessionId: finalMsg.from?.sessionId ?? sessionId,
      wholeReply: true,
    });
  }, [finalMsg, promptRefs, sessionId]);
  const senderSessionId = finalMsg?.from?.sessionId;
  const openSender = useCallback(() => {
    if (senderSessionId) onOpenSession(senderSessionId);
  }, [onOpenSession, senderSessionId]);
  const incomingFrom = turn.incoming?.from;
  const openIncoming = useCallback(() => {
    if (incomingFrom) onOpenSession(incomingFrom.sessionId);
  }, [onOpenSession, incomingFrom]);
  const canQuote = hasGuests && Boolean(promptRefs?.canAttach);
  /** The user as a team timeline names them: `@login`, or `you` when the login is unknown. */
  const userLabel = userName === "you" ? "you" : `@${userName}`;

  const incoming = turn.incoming && (
    <TeamMessage sessionId={sessionId} item={turn.incoming} canQuote={canQuote} />
  );
  const reply = finalMsg && (
    <div
      data-item-id={finalMsg.id}
      data-quote-source="reply"
      data-from-author={replyAuthor}
      data-from-session-id={replyFromSessionId}
      {...styled("agent-reply", messageMetaHost, styles.agentReply)}
    >
      {isForeignReply && finalMsg.from ? (
        <div {...styled("peer-bubble", styles.peerBubble)}>
          <ScopedFileViewer sessionId={finalMsg.from.sessionId}>
            <AssistantMessage
              text={finalMsg.text}
              blocks={finalMsg.blocks}
              isStreaming={turn.isActive}
            />
          </ScopedFileViewer>
        </div>
      ) : (
        <AssistantMessage
          text={finalMsg.text}
          blocks={finalMsg.blocks}
          isStreaming={turn.isActive}
        />
      )}
      {!turn.isActive && (
        <MessageMeta
          ts={finalMsg.timestamp}
          text={finalMsg.text}
          align="start"
          durationMs={isForeignReply ? undefined : turnDurationMs(turn)}
          onQuote={canQuote ? handleQuoteReply : undefined}
          rewind={
            !isForeignReply && nextPrompt?.rewindable
              ? {
                  disabled: isBusy,
                  hasGuestMessages: rewindHasGuestMessages,
                  onRewind: () => onRewind(nextPrompt.id),
                }
              : undefined
          }
        />
      )}
    </div>
  );
  // A prompt relayed from a host reads as the user's message in a team run, not a bubble.
  const isRelayed = Boolean(prompt?.fromSession && self);
  const promptContent = prompt && (
    <>
      {prompt.references && prompt.references.length > 0 && (
        <ReferenceChips references={prompt.references} inBubble={!isRelayed} />
      )}
      {prompt.attachments && prompt.attachments.length > 0 && (
        <div {...styled("user-attachments", styles.userAttachments)}>
          {prompt.attachments.map((att) =>
            att.mimeType.startsWith("image/") ? (
              <a
                key={att.id}
                href={attachmentUrl(sessionId, att.id)}
                target="_blank"
                rel="noreferrer"
                title={att.name}
                {...stylex.props(styles.attachmentImgLink)}
              >
                <img
                  src={attachmentUrl(sessionId, att.id)}
                  alt={att.name}
                  {...stylex.props(styles.attachmentImg)}
                />
              </a>
            ) : (
              <a
                key={att.id}
                href={attachmentUrl(sessionId, att.id)}
                target="_blank"
                rel="noreferrer"
                title={att.name}
                {...stylex.props(styles.attachmentChip)}
              >
                <AppIcon name="page" size={14} />
                <span {...stylex.props(styles.attachmentName)}>{att.name}</span>
              </a>
            ),
          )}
        </div>
      )}
      {prompt.text && (
        <div>
          {isRelayed && self && (
            <>
              <SelfChip name={self.name} />{" "}
            </>
          )}
          {renderPromptText(prompt.text, prompt.toGuests, guestSessionIds, onOpenSession)}
        </div>
      )}
    </>
  );
  const canEdit = Boolean(prompt?.rewindable && !prompt.toGuests?.length && !prompt.fromSession);
  const ownReply = !isForeignReply && reply;
  const hasOwnContent = showSteps || turn.sent.length > 0 || Boolean(ownReply);
  const ownTs = (turn.steps[0] ?? turn.sent[0] ?? (ownReply ? finalMsg : undefined))?.timestamp;
  const ownContent = (
    <>
      {(showSteps || turn.sent.length > 0) && (
        <div {...styled("agent-steps", styles.agentSteps)}>
          {showSteps && <TurnSteps turn={turn} />}
          {turn.sent.map((message) => (
            <SentStep key={message.id} item={message} userName={userName} />
          ))}
        </div>
      )}
      {ownReply}
    </>
  );

  return (
    <section
      data-turn-id={turn.id}
      {...styled(
        "turn",
        styles.turn,
        !turn.isActive && styles.turnSettled,
        !isFirst && styles.turnDivided,
        self && styles.turnTeam,
      )}
    >
      {prompt &&
        (isRelayed && prompt.fromSession && self ? (
          <TeamRun
            speaker={{ name: userLabel }}
            ts={prompt.timestamp}
            tag={
              <>
                via
                <button
                  type="button"
                  onClick={() => {
                    if (prompt.fromSession) onOpenSession(prompt.fromSession.sessionId);
                  }}
                  title="Open the session this prompt came from"
                  {...stylex.props(styles.runTagLink, focus.ring)}
                >
                  {prompt.fromSession.name
                    ? `@${prompt.fromSession.name}`
                    : prompt.fromSession.title}
                </button>
              </>
            }
          >
            <article
              aria-label="Relayed message"
              data-item-id={prompt.id}
              data-quote-source="prompt"
              {...styled("relayed-prompt", messageMetaHost, styles.agentReply)}
            >
              <div {...stylex.props(styles.relayedBody)}>{promptContent}</div>
              <MessageMeta ts={prompt.timestamp} text={prompt.text} align="start" />
            </article>
          </TeamRun>
        ) : (
          <article
            aria-label="Your message"
            data-item-id={prompt.id}
            data-quote-source="prompt"
            {...styled("user-message", messageMetaHost, styles.userMessage)}
          >
            <div {...stylex.props(styles.userRow)}>
              {prompt.steered && (
                <span
                  title={steerMarks[prompt.steered].title}
                  data-steer-status={prompt.steered}
                  {...styled("steered-mark", styles.steeredMark)}
                >
                  <AppIcon name={steerMarks[prompt.steered].icon} size={12} />
                  {steerMarks[prompt.steered].label}
                </span>
              )}
              <div
                {...stylex.props(
                  styles.userBubble,
                  prompt.steered === "dropped" && styles.userBubbleDropped,
                )}
              >
                {promptContent}
              </div>
            </div>
            {prompt.steerNote && (
              <p
                title="The agent's note on this message"
                {...styled("steer-note", styles.steerNote)}
              >
                {prompt.steerNote}
              </p>
            )}
            <MessageMeta
              ts={prompt.timestamp}
              text={prompt.text}
              align="end"
              onEdit={canEdit ? () => onEditPrompt(prompt) : undefined}
            />
          </article>
        ))}

      {turn.background && (
        <p
          title="The agent continued without a prompt, for example after a background command finished"
          {...styled("background-label", styles.backgroundLabel)}
        >
          <AppIcon name="clock" />
          Background activity
        </p>
      )}

      {turn.incoming &&
        (self && incomingFrom ? (
          <TeamRun
            speaker={speakerOf(incomingFrom)}
            ts={turn.incoming.timestamp}
            peer
            onOpen={openIncoming}
          >
            {incoming}
          </TeamRun>
        ) : (
          incoming
        ))}

      {self
        ? hasOwnContent && (
            <TeamRun speaker={self} ts={ownTs}>
              {ownContent}
            </TeamRun>
          )
        : ownContent}

      {isForeignReply &&
        (self && finalMsg?.from ? (
          <TeamRun
            speaker={speakerOf(finalMsg.from)}
            ts={finalMsg.timestamp}
            peer
            to={userLabel}
            onOpen={openSender}
          >
            {reply}
          </TeamRun>
        ) : (
          reply
        ))}

      {turn.notices.map((notice) => {
        const isError = notice.severity === "error";
        return (
          <div
            key={notice.id}
            data-severity={notice.severity}
            {...styled("notice", isError ? styles.noticeError : styles.notice)}
          >
            <span
              aria-hidden="true"
              {...stylex.props(
                styles.noticeIcon,
                notice.severity === "warning" && styles.noticeIconWarning,
              )}
            >
              <AppIcon name={noticeIcons[notice.severity]} />
            </span>
            <span {...stylex.props(styles.noticeText)}>
              {notice.message}
              {!isError && (
                <time
                  dateTime={new Date(notice.timestamp).toISOString()}
                  {...stylex.props(styles.noticeTime)}
                >
                  {" · "}
                  {clockTime(notice.timestamp)}
                </time>
              )}
            </span>
          </div>
        );
      })}
    </section>
  );
});

const styles = stylex.create({
  shell: {
    position: "relative",
    flex: 1,
    minHeight: 0,
    display: "flex",
    flexDirection: "column",
  },
  scroller: {
    flex: 1,
    overflowY: "auto",
    overscrollBehaviorY: "contain",
    overflowAnchor: "auto",
    scrollbarWidth: "thin",
    minHeight: 0,
  },
  inner: {
    width: "100%",
    paddingTop: space.xl,
    /** Room for the dock (`--dock-room`, see `dock-room.ts`), which lies over the timeline when a mouse is used. */
    paddingBottom: {
      default: `calc(var(--dock-room, ${space.xl5}) + ${space.lg})`,
      [when.noHover]: space.xl2,
      [when.print]: 0,
    },
    /** Wide enough on the right for the turn rail to sit clear of the window edge. */
    paddingInline: {
      default: space.xl3,
      [when.narrow]: space.lg,
      [when.print]: 0,
    },
  },
  /** The frame every block starts in: one left edge, wide blocks grow right up to its width. */
  frame: {
    /** The width steps `Breakout` snaps boxed blocks to (`widthFrameAttribute`). */
    "--width-step": sizes.stepWidth,
    "--width-frame": sizes.frameWidth,
    display: "flex",
    flexDirection: "column",
    gap: space.lg,
    width: "100%",
    maxWidth: sizes.frameWidth,
    marginInline: "auto",
  },
  turn: {
    display: "flex",
    flexDirection: "column",
    alignItems: "stretch",
    gap: space.md,
    minWidth: 0,
  },
  turnSettled: {
    contentVisibility: "auto",
    containIntrinsicSize: "auto 200px",
  },
  /** Space above each new prompt, added to the previous reply's hover row, so the user can find where a request starts. */
  turnDivided: {
    paddingTop: space.sm,
  },
  /** The user's prompt: right-aligned to the boxed-block line, with its time to the left. */
  /** A copy's first line: where it was copied from, quiet like the hover rows. */
  copiedFrom: {
    display: "flex",
    alignItems: "center",
    gap: space.xs,
    margin: 0,
    color: theme.textMuted,
    fontSize: fontSize.xs,
    lineHeight: lineHeight.normal,
  },
  copiedFromLink: {
    padding: 0,
    borderWidth: 0,
    backgroundColor: "transparent",
    fontFamily: "inherit",
    fontSize: "inherit",
    lineHeight: "inherit",
    color: { default: theme.textBody, ":hover": theme.accentStrong },
    cursor: "pointer",
  },
  /** The prompt and, under it, its hover row, both ending at the frame's right edge, in line with the composer. */
  userMessage: {
    display: "flex",
    flexDirection: "column",
    width: "100%",
    maxWidth: "100%",
  },
  userRow: {
    display: "flex",
    alignItems: "flex-end",
    justifyContent: "flex-end",
    gap: space.sm,
  },
  /** The work trace spans the frame: its summary lines keep to the text column, its tool cards box out. */
  agentSteps: {
    minWidth: 0,
  },
  /** The final reply and, under it, its hover row. */
  agentReply: {
    display: "flex",
    flexDirection: "column",
    minWidth: 0,
  },
  /**
   * A team turn widens left by the gutter and pads it back, so the text keeps its left edge and a
   * peer's hanging icon and bubble edge stay inside the turn's paint box (`contentVisibility` clips).
   */
  turnTeam: {
    marginInlineStart: { default: `calc(-1 * ${space.xl})`, [when.narrow]: 0, [when.print]: 0 },
    paddingInlineStart: { default: space.xl, [when.narrow]: 0, [when.print]: 0 },
  },
  /** One speaker's messages in a team turn, under its name. */
  run: {
    display: "flex",
    flexDirection: "column",
    minWidth: 0,
  },
  runHeader: {
    position: "relative",
    display: "flex",
    alignItems: "baseline",
    gap: space.sm,
    minWidth: 0,
    marginBottom: space.xs,
    lineHeight: lineHeight.normal,
    whiteSpace: "nowrap",
  },
  runName: {
    color: theme.text,
    fontSize: fontSize.sm,
    fontWeight: fontWeight.semibold,
  },
  /** Another session's name opens it; color-only hover, like the other inline links. */
  runNameLink: {
    padding: 0,
    borderWidth: 0,
    borderRadius: radius.sm,
    backgroundColor: "transparent",
    fontFamily: "inherit",
    lineHeight: "inherit",
    color: { default: theme.text, ":hover": theme.accentStrong },
    cursor: "pointer",
  },
  runTag: {
    display: "inline-flex",
    alignItems: "center",
    gap: space.xs,
    color: theme.textMuted,
    fontSize: fontSize.xs,
  },
  /** The session a relayed prompt came from: color-only hover. */
  runTagLink: {
    display: "inline-flex",
    alignItems: "center",
    gap: space.xxs,
    padding: 0,
    borderWidth: 0,
    borderRadius: radius.sm,
    backgroundColor: "transparent",
    fontFamily: "inherit",
    fontSize: "inherit",
    lineHeight: "inherit",
    color: { default: theme.textBody, ":hover": theme.accentStrong },
    cursor: "pointer",
  },
  runTime: {
    color: theme.textMuted,
    fontSize: fontSize.xs,
  },
  /** A peer agent's name takes the accent, so its messages stand out from this session's agent. */
  runNamePeer: {
    color: { default: theme.accentStrong, ":hover": theme.text },
  },
  /** Hangs left of the name in the gutter, so the name keeps the text column's left edge. */
  peerIcon: {
    position: { default: "absolute", [when.narrow]: "static", [when.print]: "static" },
    insetInlineEnd: "100%",
    top: "50%",
    transform: { default: "translateY(-50%)", [when.narrow]: "none", [when.print]: "none" },
    marginInlineEnd: space.sm,
    display: "inline-flex",
    alignSelf: "center",
    color: theme.accent,
  },
  /**
   * A peer agent's message: a bubble on the left, mirroring the user's on the right, that shrinks
   * to short text. It sits outdented by its padding and border, so its text keeps the text
   * column's left edge, and stops at the text column's right edge.
   */
  peerBubble: {
    boxSizing: "border-box",
    width: "fit-content",
    maxWidth: `calc(${sizes.textWidth} + ${space.md} + 1px)`,
    minWidth: 0,
    marginInlineStart: {
      default: `calc(-1 * (${space.md} + 1px))`,
      [when.narrow]: 0,
      [when.print]: 0,
    },
    paddingBlock: space.sm,
    paddingInline: space.md,
    borderWidth: 1,
    borderStyle: "solid",
    borderColor: theme.border,
    borderRadius: radius.lg,
    borderStartStartRadius: radius.sm,
    backgroundColor: theme.surfaceRaised,
    color: theme.text,
  },
  runBody: {
    display: "flex",
    flexDirection: "column",
    gap: space.md,
    minWidth: 0,
  },

  /** A relayed prompt reads like the user's words in a chat program: plain text, no bubble. */
  relayedBody: {
    maxWidth: sizes.textWidth,
    /** Ends like a reply's last paragraph, so runs keep one rhythm. */
    marginBottom: space.md,
    display: "flex",
    flexDirection: "column",
    gap: space.xs,
    color: theme.text,
    fontSize: fontSize.reading,
    lineHeight: lineHeight.relaxed,
    whiteSpace: "pre-wrap",
    overflowWrap: "break-word",
  },
  /** Leading `@guest` mention: accent text on a soft tint, sized with the prompt text. */
  /** A linked guest's mention opens its session; the tint deepens on hover. */
  guestMentionLink: {
    paddingBlock: 0,
    borderWidth: 0,
    fontFamily: "inherit",
    fontSize: "inherit",
    lineHeight: "inherit",
    backgroundColor: { default: theme.accentSurface, ":hover": theme.accentBorder },
    cursor: "pointer",
    transitionProperty: "background-color",
    transitionDuration: duration.fast,
  },
  guestMention: {
    display: "inline-flex",
    alignItems: "center",
    gap: space.xxs,
    verticalAlign: "bottom",
    paddingInline: space.xxs,
    borderRadius: radius.sm,
    backgroundColor: theme.accentSurface,
    color: theme.accentStrong,
    fontWeight: fontWeight.medium,
  },
  /** Marks a message sent into a running turn; text and icon, not color, carry it. */
  steeredMark: {
    display: "inline-flex",
    alignItems: "center",
    gap: space.xxs,
    flexShrink: 0,
    paddingBottom: space.sm,
    color: theme.textMuted,
    fontSize: fontSize.xs,
    lineHeight: lineHeight.normal,
  },
  /** Heads a turn the agent started on its own: no prompt opens it. */
  backgroundLabel: {
    display: "flex",
    alignItems: "center",
    gap: space.xs,
    marginBlock: 0,
    color: theme.textMuted,
    fontSize: fontSize.xs,
    lineHeight: lineHeight.normal,
  },
  /** The agent's note on a steered message, quiet under its bubble. */
  steerNote: {
    alignSelf: "flex-end",
    maxWidth: `min(85%, ${sizes.textWidth})`,
    marginBlock: 0,
    paddingTop: space.xs,
    paddingInline: space.md,
    color: theme.textMuted,
    fontSize: fontSize.xs,
    lineHeight: lineHeight.normal,
    overflowWrap: "break-word",
  },
  /** A neutral bubble: position, not color, tells it apart from agent output. */
  userBubble: {
    display: "flex",
    flexDirection: "column",
    gap: space.xs,
    minWidth: 0,
    maxWidth: `min(85%, ${sizes.textWidth})`,
    paddingBlock: space.sm,
    paddingInline: space.md,
    borderRadius: radius.lg,
    borderEndEndRadius: radius.sm,
    backgroundColor: theme.surfaceRaised,
    color: theme.text,
    fontSize: fontSize.reading,
    lineHeight: lineHeight.normal,
    whiteSpace: "pre-wrap",
    overflowWrap: "break-word",
  },
  userBubbleDropped: {
    color: theme.textMuted,
    opacity: 0.65,
  },
  userAttachments: {
    display: "flex",
    flexWrap: "wrap",
    gap: space.xs,
  },
  attachmentImgLink: {
    display: "block",
    borderRadius: radius.md,
    overflow: "hidden",
    borderWidth: 1,
    borderStyle: "solid",
    borderColor: theme.border,
  },
  attachmentImg: {
    display: "block",
    maxWidth: 200,
    maxHeight: 160,
    objectFit: "cover",
  },
  attachmentChip: {
    display: "inline-flex",
    alignItems: "center",
    gap: space.xs,
    maxWidth: 240,
    paddingBlock: space.xxs,
    paddingInline: space.sm,
    borderRadius: radius.md,
    borderWidth: 1,
    borderStyle: "solid",
    borderColor: theme.border,
    backgroundColor: theme.surface,
    color: { default: theme.textBody, ":hover": theme.text },
    fontSize: fontSize.xs,
    textDecoration: "none",
  },
  attachmentName: {
    overflow: "hidden",
    textOverflow: "ellipsis",
    whiteSpace: "nowrap",
  },
  /** Text fades out above the composer instead of ending at a hard edge. */
  fade: {
    position: "absolute",
    insetInline: 0,
    bottom: 0,
    height: space.xl2,
    pointerEvents: "none",
    backgroundImage: `linear-gradient(to bottom, transparent, ${theme.canvas})`,
    display: { default: "block", [when.print]: "none" },
  },
  /** Above the dock (compact or expanded) when a mouse is used, at the composer's edge on touch screens. */
  jumpWrap: {
    position: "absolute",
    bottom: { default: `var(--dock-cover, ${space.xl4})`, [when.noHover]: space.md },
    left: "50%",
    transform: "translateX(-50%)",
    pointerEvents: "none",
    zIndex: layer.raised,
  },
  /** A round icon-only button raised over the text it floats on. */
  jumpButton: {
    pointerEvents: "auto",
    display: "inline-flex",
    alignItems: "center",
    justifyContent: "center",
    width: sizes.control,
    height: sizes.control,
    paddingBlock: 0,
    paddingInline: 0,
    borderWidth: 1,
    borderStyle: "solid",
    borderColor: { default: theme.border, ":hover": theme.borderStrong },
    borderRadius: radius.full,
    backgroundColor: { default: theme.surfaceRaised, ":hover": theme.surfaceHover },
    color: { default: theme.textBody, ":hover": theme.text },
    boxShadow: theme.shadowRaised,
    cursor: "pointer",
    transitionProperty: "background-color, border-color, color",
    transitionDuration: duration.fast,
  },
  quotePill: {
    position: "fixed",
    transform: "translateX(-50%)",
    zIndex: layer.popover,
    display: "inline-flex",
    alignItems: "center",
    gap: space.xs,
    height: 28,
    paddingBlock: 0,
    paddingInline: space.sm,
    borderWidth: 1,
    borderStyle: "solid",
    borderColor: { default: theme.borderControl, ":hover": theme.borderStrong },
    borderRadius: radius.full,
    backgroundColor: { default: theme.surface, ":hover": theme.surfaceHover },
    color: { default: theme.textBody, ":hover": theme.text },
    fontFamily: "inherit",
    fontSize: fontSize.xs,
    fontWeight: fontWeight.medium,
    boxShadow: theme.shadowRaised,
    cursor: "pointer",
  },
  /** A status event: a quiet chip as wide as its text, so it never reads as content. */
  notice: {
    display: "flex",
    alignItems: "flex-start",
    alignSelf: "flex-start",
    gap: space.xs,
    maxWidth: `min(100%, ${sizes.textWidth})`,
    paddingBlock: space.xs,
    paddingInline: space.md,
    borderRadius: radius.lg,
    backgroundColor: theme.surfaceRaised,
    color: theme.textMuted,
    fontSize: fontSize.xs,
    lineHeight: lineHeight.normal,
  },
  /** A failure keeps a box: it needs attention. */
  noticeError: {
    display: "flex",
    alignItems: "flex-start",
    gap: space.sm,
    width: sizes.textWidth,
    maxWidth: "100%",
    paddingBlock: space.sm,
    paddingInline: space.md,
    borderWidth: 1,
    borderStyle: "solid",
    borderColor: theme.errorBorder,
    borderRadius: radius.md,
    backgroundColor: theme.errorSurface,
    color: theme.error,
    fontSize: fontSize.sm,
    lineHeight: lineHeight.normal,
  },
  noticeText: {
    minWidth: 0,
    whiteSpace: "pre-wrap",
    overflowWrap: "anywhere",
  },
  noticeTime: {
    whiteSpace: "nowrap",
  },
  /** Centers the icon on the first line of text. */
  noticeIcon: {
    display: "inline-flex",
    flexShrink: 0,
    paddingTop: space.xxs,
  },
  noticeIconWarning: {
    color: theme.warning,
  },
});
