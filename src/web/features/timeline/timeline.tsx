/** Scrollable conversation timeline: one left edge in a centered frame, text at 600px, wide blocks snapped wider. */

import * as stylex from "@stylexjs/stylex";
import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type {
  EarlierConversation,
  EarlierConversations,
  TeamMember,
  TimelineItem,
  TurnStop,
} from "../../../protocol/ws-ui.ts";
import { turnStops } from "../../../shared/turn-stops.ts";
import {
  agentMessageRole,
  groupTimelineIntoTurns,
  hasTeamMessage,
  stabilizeTurns,
  type Turn,
} from "../../../shared/turns.ts";
import { hasOpenOverlay, isEditableTarget } from "../../base/keys.ts";
import { readScrollAnchor, scrollToAnchor } from "../../base/scroll-anchor.ts";
import { focus } from "../../base/style/focus.ts";
import { styled } from "../../base/style/styled.ts";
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
} from "../../base/style/theme.stylex.ts";
import { itemsToShow } from "../../data/items-to-show.ts";
import { PromptReferenceContext, usePromptReferences } from "../../data/prompt-references.ts";
import { loadTimeline } from "../../data/state/session-store.ts";
import { sessionView, updateSessionView } from "../../data/state/session-views.ts";
import { AppIcon } from "../../ui/app-icon.tsx";
import { widthFrameAttribute } from "../../ui/breakout.tsx";
import { Button } from "../../ui/button.tsx";
import { revealItemText } from "../../views/markdown/timeline-jump.ts";
import { QuotePill } from "../../views/quoting/quote-pill.tsx";
import { useSelectionQuote } from "../../views/quoting/use-selection-quote.ts";
import { ConversationSwitcher } from "./conversation-switcher.tsx";
import { messageQuote } from "./message-quote.ts";
import { TurnRail } from "./turn-rail.tsx";
import { TurnView } from "./turn-view.tsx";

const PIN_THRESHOLD_PX = 48;
/**
 * A move up by this part of the visible height unpins the timeline even without the reader's wheel
 * or keys, such as a jump of the browser's find. Scroll anchoring moves less.
 */
const JUMP_UP_SHARE = 1 / 3;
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
/** An item to scroll to and flash, as a search result asks for. */
export interface TimelineReveal {
  /** The earlier conversation it is in; missing for the current one. */
  conversationId?: string;
  itemId: string;
  /** What to flash in it. */
  text: string;
}

export interface TimelineProps {
  sessionId: string;
  items: TimelineItem[];
  /** The turns before `items`, which load on demand. */
  unloadedTurns: TurnStop[];
  /** The teammates whose `@name` a prompt can address. */
  members: TeamMember[];
  /** The user's name in team chats, without the `@`; `you` shows as is. */
  userName: string;
  /** True while the session is in a team. */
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
  /** Go to this item once its conversation is on the page; `onRevealed` tells that it did. */
  reveal?: TimelineReveal;
  onRevealed: () => void;
}

/** An earlier conversation, loaded to read. */
interface LoadedConversation {
  id: string;
  items: TimelineItem[];
  turns: Turn[];
}

/** The timeline of an earlier conversation, with nothing to rewind or edit; throws when refused. */
async function fetchConversation(
  sessionId: string,
  conversationId: string,
): Promise<LoadedConversation> {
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
  return {
    id: conversationId,
    items: readOnly,
    turns: groupTimelineIntoTurns(readOnly, false, sessionId),
  };
}

const noop = () => {};

export const Timeline = memo(function Timeline({
  sessionId,
  items,
  unloadedTurns,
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
  reveal,
  onRevealed,
}: TimelineProps) {
  // `members` is new with each status change; the map, which every turn gets, only with other members.
  const memberKey = JSON.stringify(members.map((m) => [m.name, m.sessionId]));
  const memberSessionIds = useMemo(
    () => new Map<string, string>(JSON.parse(memberKey)),
    [memberKey],
  );
  // Team turns read as chat runs, also after the team breaks up while its messages remain.
  const isTeamTimeline = useMemo(
    () => inTeam || unloadedTurns.some((turn) => turn.isTeam) || hasTeamMessage(items, sessionId),
    [inTeam, unloadedTurns, items, sessionId],
  );
  const scrollerRef = useRef<HTMLDivElement>(null);
  const frameRef = useRef<HTMLDivElement>(null);
  /** Where the reader left this session in this tab; restored once its turns are on the page. */
  const [savedScroll] = useState(() => sessionView(sessionId).scroll);
  const restoreRef = useRef(savedScroll);
  const pinnedRef = useRef(!savedScroll);
  const prevTurnsRef = useRef<Turn[]>([]);
  const [isPinned, setIsPinned] = useState(!savedScroll);
  const promptRefs = usePromptReferences();
  // An earlier conversation being read has no composer to quote into.
  const canQuote = Boolean(promptRefs?.canAttach) && !reading;

  const referenceOf = useCallback(
    (range: Range, text: string) => messageQuote(range, text, isTeamTimeline),
    [isTeamTimeline],
  );
  const { pendingQuote, offerReference, attachPendingQuote } = useSelectionQuote({
    canQuote,
    referenceOf,
    attachReference: promptRefs?.attachReference,
    frameRef,
    scrollerRef,
  });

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

  const stops = useMemo(
    () => [...unloadedTurns, ...turnStops(turns, sessionId)],
    [unloadedTurns, turns, sessionId],
  );

  // Precompute in O(n): the next prompt to this agent for Rewind (skipping teammates' and orphan turns)
  // and whether any later turn contains a teammate's message.
  const { nextRewindPrompts, hasLaterTeamMessage } = useMemo(() => {
    const nextRewindPrompts: Array<Turn["userMessage"] | undefined> = new Array(turns.length);
    const hasLaterTeamMessage: boolean[] = new Array(turns.length);
    let nextHostPrompt: Turn["userMessage"] | undefined;
    let seenTeamMessage = false;
    for (let i = turns.length - 1; i >= 0; i--) {
      nextRewindPrompts[i] = nextHostPrompt;
      hasLaterTeamMessage[i] = seenTeamMessage;
      const t = turns[i];
      if (t.userMessage && !t.userMessage.toGuests?.length) {
        nextHostPrompt = t.userMessage;
      }
      if (
        t.incoming ||
        (t.finalMessage && agentMessageRole(t.finalMessage, sessionId) === "note")
      ) {
        seenTeamMessage = true;
      }
    }
    return { nextRewindPrompts, hasLaterTeamMessage };
  }, [turns, sessionId]);

  /** The first turn on the page, to tell when earlier ones come in above it. */
  const firstTurnRef = useRef<string>(undefined);
  // Read while the page still shows the turns from before: what the reader looks at stays in place.
  const keep = useMemo(() => {
    const first = firstTurnRef.current;
    const isPrepended = turns.findIndex((turn) => turn.id === first) > 0;
    return isPrepended && scrollerRef.current ? readScrollAnchor(scrollerRef.current) : null;
  }, [turns]);

  const unpin = useCallback(() => {
    if (!pinnedRef.current) return;
    pinnedRef.current = false;
    setIsPinned(false);
  }, []);

  const lastScrollTopRef = useRef(0);
  /** Go to the end while pinned, unless something scrolled well up since, such as a jump to a turn. */
  const followEnd = useCallback(() => {
    const el = scrollerRef.current;
    if (!el || !pinnedRef.current) return;
    const jump = el.clientHeight * JUMP_UP_SHARE;
    const distance = el.scrollHeight - el.scrollTop - el.clientHeight;
    // Content that shrinks also moves the position up, but to the new end.
    if (lastScrollTopRef.current - el.scrollTop > jump && distance > jump) {
      unpin();
      return;
    }
    el.scrollTop = el.scrollHeight;
    lastScrollTopRef.current = el.scrollTop;
  }, [unpin]);

  // Return to the saved spot once, then keep the viewport on the latest content while pinned. A
  // saved turn that is gone, after a rewind or `/clear`, leaves the timeline at the end.
  useLayoutEffect(() => {
    const el = scrollerRef.current;
    firstTurnRef.current = turns[0]?.id;
    if (!el || turns.length === 0) return;
    const restore = restoreRef.current;
    if (restore) {
      restoreRef.current = undefined;
      if (scrollToAnchor(el, restore)) return;
      pinnedRef.current = true;
      setIsPinned(true);
    }
    if (pinnedRef.current) {
      // The end moved down by the turns that came in above, so the last position says nothing.
      if (keep) lastScrollTopRef.current = 0;
      followEnd();
    } else if (keep) scrollToAnchor(el, keep);
  }, [turns, keep, followEnd]);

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
    const observer = new ResizeObserver(followEnd);
    observer.observe(inner);
    return () => observer.disconnect();
  }, [followEnd]);

  /** An earlier conversation is shown; it never grows, so nothing pins it to the end. */
  const readingRef = useRef(false);
  const onScroll = useCallback(() => {
    const el = scrollerRef.current;
    if (!el) return;
    const up = lastScrollTopRef.current - el.scrollTop;
    const movedUp = up > 0;
    const jumpedUp = up > el.clientHeight * JUMP_UP_SHARE;
    lastScrollTopRef.current = el.scrollTop;
    const distance = el.scrollHeight - el.scrollTop - el.clientHeight;
    const nearBottom = distance < PIN_THRESHOLD_PX;
    const byReader = pressedRef.current || performance.now() < userScrollUntilRef.current;
    // At the very end it stays pinned: content that shrinks (a folded card, a smaller dock) moves
    // the scroll position up to the new end, which is not the reader leaving it. Moving up near
    // the end, as the reader's wheel steps do, never pins again.
    const pin =
      !readingRef.current &&
      (distance <= 1 || (nearBottom ? !movedUp : !byReader && !jumpedUp && pinnedRef.current));
    if (pin !== pinnedRef.current && (pin || byReader || jumpedUp)) {
      pinnedRef.current = pin;
      setIsPinned(pin);
    }
    // The saved place is in the current conversation, not one being read.
    if (!readingRef.current && !saveTimerRef.current) {
      saveTimerRef.current = window.setTimeout(saveScroll, SAVE_DELAY_MS);
    }
  }, [saveScroll]);

  const jumpToLatest = useCallback(() => {
    pinnedRef.current = true;
    setIsPinned(true);
    lastScrollTopRef.current = 0;
    followEnd();
  }, [followEnd]);

  const [loaded, setLoaded] = useState<LoadedConversation | null>(null);
  const readingId = reading?.id;
  useEffect(() => {
    if (!readingId) return;
    let live = true;
    fetchConversation(sessionId, readingId).then(
      (conversation) => live && setLoaded(conversation),
      () => live && onRead(null),
    );
    return () => {
      live = false;
    };
  }, [sessionId, readingId, onRead]);
  const shownTurns = readingId && loaded?.id === readingId ? loaded.turns : undefined;
  const shownStops = useMemo(
    () => shownTurns && turnStops(shownTurns, sessionId),
    [shownTurns, sessionId],
  );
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
  const shownItemsRef = useRef(items);
  shownItemsRef.current = (shownTurns && loaded?.items) || items;
  useEffect(() => {
    // An earlier conversation must load first, and one that was read must go.
    if (!reveal || reveal.conversationId !== readingId || shownId !== readingId) return;
    let live = true;
    const { itemId, text } = reveal;
    void (readingId ? Promise.resolve() : loadTimeline(itemId)).then(() =>
      requestAnimationFrame(() => {
        if (!live) return;
        // Else a reply that streams would scroll back to the end. `onScroll` pins it again there.
        unpin();
        revealItemText(itemsToShow(shownItemsRef.current, itemId), text);
        onScroll();
        onRevealed();
      }),
    );
    return () => {
      live = false;
    };
  }, [reveal, readingId, shownId, onRevealed, unpin, onScroll]);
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
                stops={stops}
                earlier={earlier}
                reading={reading}
                canResume={canResume}
                onRead={onRead}
                onBack={backToCurrent}
                onResume={resumeConversation}
                onDelete={deleteConversations}
              />
            )}
            {!reading && unloadedTurns.length > 0 && (
              <div data-ui-spot="earlier-turns">
                <Button size="small" variant="ghost" onClick={() => void loadTimeline()}>
                  <AppIcon name="arrowUp" />
                  Load earlier turns ({unloadedTurns.length})
                </Button>
                <Button
                  size="small"
                  variant="ghost"
                  title="Loads the whole conversation, so that the browser's find covers it"
                  onClick={() => void loadTimeline(unloadedTurns[0].turnId)}
                >
                  Load all
                </Button>
              </div>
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
                    rewindHasTeamMessages={false}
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
                  const rewindHasTeamMessages = Boolean(
                    nextPrompt?.rewindable && hasLaterTeamMessage[idx],
                  );
                  return (
                    <TurnView
                      key={turn.id}
                      sessionId={sessionId}
                      turn={turn}
                      isFirst={idx === 0}
                      nextPrompt={nextPrompt}
                      rewindHasTeamMessages={rewindHasTeamMessages}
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

      <TurnRail
        sessionId={sessionId}
        stops={shownStops ?? stops}
        loadedFrom={shownStops ? 0 : unloadedTurns.length}
        scrollerRef={scrollerRef}
      />

      {pendingQuote && (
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
