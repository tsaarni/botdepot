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
  EarlierConversation,
  EarlierConversations,
  PromptReference,
  TeamMember,
  TimelineItem,
} from "../../protocol/ws-ui.ts";
import {
  agentMessageRole,
  groupTimelineIntoTurns,
  hasTeamMessage,
  quoteAuthorLabel,
  stabilizeTurns,
  type Turn,
  turnDurationMs,
} from "../../shared/turns.ts";
import { attachmentUrl } from "../attachments.ts";
import { AppIcon, type AppIconName } from "../controls/app-icon.tsx";
import { looks } from "../controls/looks.ts";
import { isEditableTarget } from "../editable-target.ts";
import { FileViewerContext, useFileViewer } from "../file-viewer-context.tsx";
import { AssistantMessage } from "../markdown-renderer.tsx";
import { hasOpenOverlay } from "../open-overlay.ts";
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
import { ConversationSwitcher } from "./conversation-switcher.tsx";
import { MessageMeta, messageMetaHost } from "./message-meta.tsx";
import { MessageStep } from "./message-step.tsx";
import { Notice } from "./notice.tsx";
import { QuotePill } from "./quote-pill.tsx";
import { ReferenceChips } from "./reference-chips.tsx";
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
  if (hasOpenOverlay()) return false;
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
  /** The linked sessions, guests and hosts, whose `@name` a prompt can address. */
  members: TeamMember[];
  /** The user's name in team chats, without the `@`; `you` shows as is. */
  userName: string;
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
  /** The conversations `/clear` archived; the bar shows while there are any. */
  earlier?: EarlierConversations;
  /** The earlier conversation shown in place of the current one, to read. */
  reading?: EarlierConversation;
  /** Show an earlier conversation, or the current one with `null`. */
  onRead: (conversation: EarlierConversation | null) => void;
  /** The agent can reopen an earlier conversation now. */
  canResume: boolean;
  onResumeConversation: (conversationId: string) => void;
  /** Delete `conversationIds`, or all earlier conversations when omitted. */
  onDeleteConversations: (conversationIds?: string[]) => void;
}

/** The turns of an earlier conversation, loaded to read. */
interface LoadedConversation {
  id: string;
  turns: Turn[];
}

/** The timeline of an earlier conversation, with nothing to rewind or edit; throws when refused. */
async function fetchConversationTurns(sessionId: string, conversationId: string): Promise<Turn[]> {
  const res = await fetch(
    `/api/sessions/${encodeURIComponent(sessionId)}/conversations/${encodeURIComponent(conversationId)}`,
    { headers: { "X-Botdepot-UI": "1" } },
  );
  if (!res.ok) throw new Error(`Could not load the conversation (${res.status})`);
  const { items } = (await res.json()) as { items: TimelineItem[] };
  const readOnly = items.map((item): TimelineItem => {
    if (item.kind !== "user_message" || !item.rewindable) return item;
    const { rewindable: _, ...rest } = item;
    return rest;
  });
  return groupTimelineIntoTurns(readOnly, false, sessionId);
}

const noop = () => {};

export const Timeline = memo(function Timeline({
  sessionId,
  items,
  members,
  userName,
  inTeam,
  isBusy,
  onRewind,
  onEditPrompt,
  copiedFrom,
  onOpenSession,
  earlier,
  reading,
  onRead,
  canResume,
  onResumeConversation,
  onDeleteConversations,
}: TimelineProps) {
  const memberSessionIds = useMemo(
    () => new Map(members.map((m) => [m.name, m.sessionId])),
    [members],
  );
  // Team turns read as chat runs, also after the team breaks up while its messages remain.
  const isTeamTimeline = useMemo(
    () => inTeam || hasTeamMessage(items, sessionId),
    [inTeam, items, sessionId],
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
  // An earlier conversation being read has no composer to quote into.
  const canQuote = Boolean(promptRefs?.canAttach) && !reading;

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
  /** An earlier conversation is shown; it never grows, so nothing pins it to the end. */
  const readingRef = useRef(false);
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
    const pin =
      !readingRef.current &&
      (distance <= 1 || (nearBottom ? !movedUp : !byReader && pinnedRef.current));
    if (pin !== pinnedRef.current && (pin || byReader)) {
      pinnedRef.current = pin;
      setIsPinned(pin);
    }
    // The saved place is in the current conversation, not one being read.
    if (!readingRef.current && !saveTimerRef.current) {
      saveTimerRef.current = window.setTimeout(saveScroll, SAVE_DELAY_MS);
    }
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

  const [loaded, setLoaded] = useState<LoadedConversation | null>(null);
  const readingId = reading?.id;
  useEffect(() => {
    if (!readingId) return;
    let live = true;
    fetchConversationTurns(sessionId, readingId).then(
      (turns) => live && setLoaded({ id: readingId, turns }),
      () => live && onRead(null),
    );
    return () => {
      live = false;
    };
  }, [sessionId, readingId, onRead]);
  const shownTurns = readingId && loaded?.id === readingId ? loaded.turns : undefined;
  const noneLeft = !earlier?.count;
  // Deleted elsewhere, such as in another tab.
  useEffect(() => {
    if (readingId && noneLeft) onRead(null);
  }, [readingId, noneLeft, onRead]);
  readingRef.current = readingId !== undefined;
  // Open a conversation being read at its start, unpinned so the current conversation's updates
  // do not scroll it; back on the current one, follow its latest turn.
  const shownId = shownTurns ? readingId : undefined;
  const wasReadingRef = useRef(false);
  useLayoutEffect(() => {
    if (shownId) {
      wasReadingRef.current = true;
      unpin();
      if (scrollerRef.current) scrollerRef.current.scrollTop = 0;
    } else if (!readingId && wasReadingRef.current) {
      wasReadingRef.current = false;
      jumpToLatest();
    }
  }, [shownId, readingId, unpin, jumpToLatest]);
  const resumeConversation = useCallback(
    (conversationId: string) => {
      onRead(null);
      onResumeConversation(conversationId);
    },
    [onRead, onResumeConversation],
  );
  /** Delete `conversationIds`, or all earlier conversations when omitted. */
  const deleteConversations = useCallback(
    (conversationIds?: string[]) => {
      if (readingId && (!conversationIds || conversationIds.includes(readingId))) onRead(null);
      onDeleteConversations(conversationIds);
    },
    [onDeleteConversations, readingId, onRead],
  );
  const backToCurrent = useCallback(() => onRead(null), [onRead]);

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
            {earlier && earlier.count > 0 && (
              <ConversationSwitcher
                sessionId={sessionId}
                items={items}
                earlier={earlier}
                reading={reading}
                canResume={canResume}
                onRead={onRead}
                onBack={backToCurrent}
                onResume={resumeConversation}
                onDelete={deleteConversations}
              />
            )}
            {shownTurns && (
              <div {...styled("earlier-conversation")}>
                {shownTurns.map((turn, idx) => (
                  <TurnView
                    key={turn.id}
                    sessionId={sessionId}
                    turn={turn}
                    isFirst={idx === 0}
                    nextPrompt={undefined}
                    rewindHasGuestMessages={false}
                    isBusy={false}
                    hasMembers={false}
                    memberSessionIds={memberSessionIds}
                    userName={userName}
                    onRewind={noop}
                    onEditPrompt={noop}
                    onOpenSession={onOpenSession}
                  />
                ))}
              </div>
            )}
            <PromptReferenceContext value={timelinePromptRefs}>
              {!reading &&
                turns.map((turn, idx) => {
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
                      hasMembers={members.length > 0}
                      memberSessionIds={memberSessionIds}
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

      <TurnRail sessionId={sessionId} turns={shownTurns ?? turns} scrollerRef={scrollerRef} />

      {canQuote && pendingQuote && (
        <QuotePill
          fixed
          top={pendingQuote.top}
          left={pendingQuote.left}
          onQuote={attachPendingQuote}
        />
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
      openFile: (...[target, options]: Parameters<typeof parent.openFile>) =>
        parent.openFile({ ...target, sessionId }, options),
    };
  }, [parent, sessionId]);
  return <FileViewerContext value={value}>{children}</FileViewerContext>;
}

/**
 * Style leading `@name` mentions inside a user bubble addressed to linked sessions. A mention of
 * a session still linked opens it; one no longer linked stays plain.
 */
function renderPromptText(
  text: string,
  toGuests: string[] | undefined,
  memberSessionIds: Map<string, string>,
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
    const guestId = memberSessionIds.get(candidate);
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
 * A message from another session's agent that woke this one: a folded step like the ones this
 * agent sends, scoped to the sender's session for files and diagrams. `canQuote` offers Quote.
 */
function TeamMessage({
  sessionId,
  item,
  userName,
  canQuote,
}: {
  sessionId: string;
  item: Extract<TimelineItem, { kind: "agent_message" }>;
  userName: string;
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
      {...styled("incoming-message", messageMetaHost, styles.agentReply)}
    >
      <MessageStep
        item={item}
        direction="received"
        userName={userName}
        footer={
          <MessageMeta
            ts={item.timestamp}
            text={item.text}
            align="start"
            onQuote={canQuote ? quote : undefined}
          />
        }
      >
        {from && from.sessionId !== sessionId ? (
          <ScopedFileViewer sessionId={from.sessionId}>{body}</ScopedFileViewer>
        ) : (
          body
        )}
      </MessageStep>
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
  hasMembers,
  memberSessionIds,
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
  hasMembers: boolean;
  /** Session ids of the linked sessions by name, so `@name` in a prompt opens that session. */
  memberSessionIds: Map<string, string>;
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
  const canQuote = hasMembers && Boolean(promptRefs?.canAttach);

  const incoming = turn.incoming && (
    <TeamMessage
      sessionId={sessionId}
      item={turn.incoming}
      userName={userName}
      canQuote={canQuote}
    />
  );
  const replyMeta = finalMsg && !turn.isActive && (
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
  );
  // Another agent's message to the user opens under a "From @name" line, like messages between agents.
  const reply = finalMsg && (
    <div
      data-item-id={finalMsg.id}
      data-quote-source="reply"
      data-from-author={replyAuthor}
      data-from-session-id={replyFromSessionId}
      {...styled("agent-reply", messageMetaHost, styles.agentReply)}
    >
      {isForeignReply && finalMsg.from ? (
        <MessageStep
          item={finalMsg}
          direction="received"
          userName={userName}
          defaultExpanded
          footer={replyMeta}
        >
          <ScopedFileViewer sessionId={finalMsg.from.sessionId}>
            <AssistantMessage
              text={finalMsg.text}
              blocks={finalMsg.blocks}
              isStreaming={turn.isActive}
            />
          </ScopedFileViewer>
        </MessageStep>
      ) : (
        <>
          <AssistantMessage
            text={finalMsg.text}
            blocks={finalMsg.blocks}
            isStreaming={turn.isActive}
          />
          {replyMeta}
        </>
      )}
    </div>
  );
  const command = prompt?.command ? /^\/\S+/.exec(prompt.text)?.[0] : undefined;
  const promptContent = prompt && (
    <>
      {prompt.references && prompt.references.length > 0 && (
        <ReferenceChips references={prompt.references} inBubble />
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
                <span {...stylex.props(looks.truncate)}>{att.name}</span>
              </a>
            ),
          )}
        </div>
      )}
      {prompt.text && (
        <div>
          {command ? (
            <>
              <code {...styled("prompt-command", styles.promptCommand)}>{command}</code>
              {prompt.text.slice(command.length)}
            </>
          ) : (
            renderPromptText(prompt.text, prompt.toGuests, memberSessionIds, onOpenSession)
          )}
        </div>
      )}
    </>
  );
  const canEdit = Boolean(prompt?.rewindable && !prompt.toGuests?.length && !prompt.fromSession);
  const ownReply = !isForeignReply && reply;
  const ownContent = (
    <>
      {incoming}
      {showSteps && (
        <div {...styled("agent-steps", styles.agentSteps)}>
          <TurnSteps turn={turn} userName={userName} />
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
        !isFirst && (prompt ? styles.turnDivided : turn.incoming && styles.turnContinued),
      )}
    >
      {prompt && (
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
            <p title="The agent's note on this message" {...styled("steer-note", styles.steerNote)}>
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
      )}

      {turn.background && (
        <p
          title="The agent continued without a prompt, for example after a background command finished"
          {...styled("background-label", styles.backgroundLabel)}
        >
          <AppIcon name="clock" />
          Background activity
        </p>
      )}

      {ownContent}

      {isForeignReply && reply}

      {turn.notices.map((notice) => (
        <Notice key={notice.id} notice={notice} />
      ))}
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
    // Reserve the scrollbar's width even when nothing overflows, so the timeline and the dock,
    // centred beside it, do not move sideways as a classic scrollbar comes and goes.
    scrollbarGutter: "stable",
    minHeight: 0,
    // Whatever scrolls into view, by focus or `scrollIntoView`, stops clear of the edges and of the
    // dock lying over the bottom, so its focus ring or highlight shows whole.
    scrollPaddingTop: space.md,
    scrollPaddingBottom: {
      default: `calc(var(--dock-cover, ${space.xl4}) + ${space.md})`,
      [when.noHover]: space.md,
    },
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
  /** `contentVisibility` clips paint to the turn's box; the margin keeps focus rings at its edges whole. */
  turnSettled: {
    contentVisibility: "auto",
    containIntrinsicSize: "auto 200px",
    overflowClipMargin: space.sm,
  },
  /** Space above each new prompt, added to the previous reply's hover row, so the user can find where a request starts. */
  turnDivided: {
    paddingTop: space.sm,
  },
  /** A turn another agent's message starts continues the exchange before it, so it sits closer. */
  turnContinued: {
    marginTop: `calc(-1 * ${space.sm})`,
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
  /** A sent prompt's leading slash command: mono on the accent surface, like a mention. */
  promptCommand: {
    paddingInline: space.xs,
    borderRadius: radius.sm,
    backgroundColor: theme.accentSurface,
    color: theme.accentStrong,
    fontFamily: theme.mono,
    fontSize: fontSize.sm,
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
});
