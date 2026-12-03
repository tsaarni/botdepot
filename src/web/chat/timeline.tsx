/** Scrollable conversation timeline: one left edge in a centered frame, text at 600px, wide blocks snapped wider. */
import * as stylex from "@stylexjs/stylex";
import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type {
  ElicitationRequest,
  ElicitationResponse,
  PermissionRequest,
  PermissionScope,
  TimelineItem,
} from "../../protocol/ws-ui.ts";
import { attachmentUrl } from "../attachments.ts";
import { AppIcon, type AppIconName } from "../controls/app-icon.tsx";
import { AssistantMessage } from "../mdx-renderer.tsx";
import { usePromptReferences } from "../prompt-reference-context.tsx";
import { widthFrameAttribute } from "../prose/breakout.tsx";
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
import { groupTimelineIntoTurns, stabilizeTurns, type Turn, turnDurationMs } from "../turns.ts";
import { ElicitationCard } from "./elicitation-card.tsx";
import { MessageMeta, messageMetaHost } from "./message-meta.tsx";
import { PermissionCard } from "./permission-card.tsx";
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
/** Share of the remaining distance that a keyboard scroll glide covers each frame. */
const PAGE_GLIDE_RATE = 0.2;
/** How far an ArrowUp or ArrowDown step scrolls, as browsers do. */
const LINE_STEP_PX = 40;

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
  const target = e.target;
  if (e.key !== "PageUp" && e.key !== "PageDown") return target === document.body;
  if (!(target instanceof Element)) return true;
  if (target.closest(".file-drawer")) return false;
  return !isEditableTarget(target) || target.matches(".composer textarea");
}
/** Max characters captured in a single chat quote reference. */
const MAX_QUOTE_CHARS = 4000;

type QuoteSource = "reply" | "prompt" | "thought" | "tool";

interface SelectionQuote {
  text: string;
  itemId?: string;
  source: QuoteSource;
  top: number;
  left: number;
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

function parseQuoteSource(raw: string | undefined): QuoteSource {
  if (raw === "prompt" || raw === "thought" || raw === "tool") return raw;
  return "reply";
}

export interface TimelineProps {
  sessionId: string;
  items: TimelineItem[];
  isBusy: boolean;
  permissionRequests: PermissionRequest[];
  onRespondPermission: (
    requestId: string,
    optionId: string | null,
    scope?: PermissionScope,
  ) => void;
  elicitationRequests: ElicitationRequest[];
  onRespondElicitation: (requestId: string, response: ElicitationResponse) => void;
  /** Rewind to the reply before the prompt `itemId`, dropping that prompt and what follows. */
  onRewind: (itemId: string) => void;
  /** The session this one is a copy of; its name opens it. */
  copiedFrom?: { sessionId: string; title: string };
  onOpenSession: (sessionId: string) => void;
}

export const Timeline = memo(function Timeline({
  sessionId,
  items,
  isBusy,
  permissionRequests,
  onRespondPermission,
  elicitationRequests,
  onRespondElicitation,
  onRewind,
  copiedFrom,
  onOpenSession,
}: TimelineProps) {
  const scrollerRef = useRef<HTMLDivElement>(null);
  const frameRef = useRef<HTMLDivElement>(null);
  const pinnedRef = useRef(true);
  const jumpingRef = useRef(false);
  const prevTurnsRef = useRef<Turn[]>([]);
  const [isPinned, setIsPinned] = useState(true);
  const [selectionQuote, setSelectionQuote] = useState<SelectionQuote | null>(null);
  const promptRefs = usePromptReferences();
  const canQuote = Boolean(promptRefs?.canAttach);

  const turns = useMemo(() => {
    const next = stabilizeTurns(prevTurnsRef.current, groupTimelineIntoTurns(items, isBusy));
    prevTurnsRef.current = next;
    return next;
  }, [items, isBusy]);

  // Keep viewport anchored to the latest content while pinned.
  useLayoutEffect(() => {
    const el = scrollerRef.current;
    if (
      !el ||
      !pinnedRef.current ||
      (turns.length === 0 && permissionRequests.length === 0 && elicitationRequests.length === 0)
    ) {
      return;
    }
    el.scrollTop = el.scrollHeight;
  }, [turns, permissionRequests, elicitationRequests]);

  const unpin = useCallback(() => {
    if (!pinnedRef.current) return;
    jumpingRef.current = false;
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
      stopPaging();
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
      stopPaging();
    };
    const release = () => {
      pressedRef.current = false;
      note();
    };
    // PageUp and PageDown move a target that one frame loop glides toward, so a held key's
    // repeats extend a single motion instead of restarting a smooth scroll each time.
    let pageTarget: number | undefined;
    let pageFrame = 0;
    const stopPaging = () => {
      cancelAnimationFrame(pageFrame);
      pageFrame = 0;
      pageTarget = undefined;
    };
    const glide = () => {
      const el = scrollerRef.current;
      if (!el || pageTarget === undefined) return stopPaging();
      const left = pageTarget - el.scrollTop;
      if (Math.abs(left) < 1) {
        el.scrollTop = pageTarget;
        return stopPaging();
      }
      const before = el.scrollTop;
      el.scrollTop += Math.sign(left) * Math.max(1, Math.abs(left) * PAGE_GLIDE_RATE);
      // Stop at an edge the target can no longer reach, such as after the content shrank.
      if (el.scrollTop === before) return stopPaging();
      pageFrame = requestAnimationFrame(glide);
    };
    const page = (el: HTMLElement, e: KeyboardEvent) => {
      // Page by the part the dock leaves visible, so no line hides behind it.
      const cover = Number.parseFloat(getComputedStyle(el).getPropertyValue("--dock-cover")) || 0;
      const visible = el.clientHeight - cover;
      const pageStep = Math.max(visible - PAGE_OVERLAP_PX, visible / 2);
      const max = el.scrollHeight - el.clientHeight;
      const up = SCROLL_UP_KEYS.has(e.key) || (e.key === " " && e.shiftKey);
      if (up && el.scrollTop > 0) unpin();
      // A held key's repeats lead the current position by one step; separate presses add up.
      const from = e.repeat || pageTarget === undefined ? el.scrollTop : pageTarget;
      const step = e.key.startsWith("Arrow") ? LINE_STEP_PX : pageStep;
      const next = e.key === "Home" ? 0 : e.key === "End" ? max : from + (up ? -step : step);
      pageTarget = Math.min(max, Math.max(0, next));
      if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
        el.scrollTop = pageTarget;
        return stopPaging();
      }
      if (!pageFrame) pageFrame = requestAnimationFrame(glide);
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
      stopPaging();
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
      stopPaging();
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
    if (jumpingRef.current) {
      if (nearBottom) jumpingRef.current = false;
      return;
    }
    const byReader = pressedRef.current || performance.now() < userScrollUntilRef.current;
    // At the very end it stays pinned: content that shrinks (a folded card, a smaller dock) moves
    // the scroll position up to the new end, which is not the reader leaving it. Moving up near
    // the end, as the reader's wheel steps do, never pins again.
    const pin = distance <= 1 || (nearBottom ? !movedUp : !byReader && pinnedRef.current);
    if (pin !== pinnedRef.current && (pin || byReader)) {
      pinnedRef.current = pin;
      setIsPinned(pin);
    }
  }, []);

  const cancelJump = useCallback(() => {
    jumpingRef.current = false;
  }, []);

  const jumpToLatest = useCallback(() => {
    const el = scrollerRef.current;
    pinnedRef.current = true;
    setIsPinned(true);
    if (!el) return;
    jumpingRef.current = true;
    el.scrollTo({ top: el.scrollHeight, behavior: "smooth" });
  }, []);

  // Show a floating Quote pill when the reader selects text inside the timeline.
  useEffect(() => {
    if (!canQuote) return;
    const readSelection = () => {
      const frame = frameRef.current;
      const sel = window.getSelection();
      if (!frame || !sel || sel.isCollapsed || sel.rangeCount === 0) {
        setSelectionQuote(null);
        return;
      }
      const anchorEl = elementOfNode(sel.anchorNode);
      const focusEl = elementOfNode(sel.focusNode);
      if (
        !anchorEl ||
        !focusEl ||
        !frame.contains(anchorEl) ||
        !frame.contains(focusEl) ||
        isExcludedFromQuote(anchorEl) ||
        isExcludedFromQuote(focusEl)
      ) {
        setSelectionQuote(null);
        return;
      }
      const raw = sel.toString().trim();
      if (!raw) {
        setSelectionQuote(null);
        return;
      }
      const rect = sel.getRangeAt(0).getBoundingClientRect();
      if (rect.width === 0 && rect.height === 0) {
        setSelectionQuote(null);
        return;
      }
      const text =
        raw.length > MAX_QUOTE_CHARS ? `${raw.slice(0, MAX_QUOTE_CHARS)}… (truncated)` : raw;
      const itemEl = anchorEl.closest<HTMLElement>("[data-item-id]");
      const sourceEl = anchorEl.closest<HTMLElement>("[data-quote-source]");
      const top = Math.max(48, rect.top - 36);
      const left = Math.min(Math.max(48, rect.left + rect.width / 2), window.innerWidth - 48);
      setSelectionQuote({
        text,
        itemId: itemEl?.dataset.itemId,
        source: parseQuoteSource(sourceEl?.dataset.quoteSource),
        top,
        left,
      });
    };
    const clearQuote = () => setSelectionQuote(null);
    const scroller = scrollerRef.current;
    document.addEventListener("selectionchange", readSelection);
    scroller?.addEventListener("scroll", clearQuote, { passive: true });
    return () => {
      document.removeEventListener("selectionchange", readSelection);
      scroller?.removeEventListener("scroll", clearQuote);
    };
  }, [canQuote]);

  const attachSelectionQuote = useCallback(() => {
    if (!selectionQuote || !promptRefs) return;
    promptRefs.attachReference({
      kind: "quote",
      text: selectionQuote.text,
      source: selectionQuote.source,
      ...(selectionQuote.itemId ? { itemId: selectionQuote.itemId } : {}),
    });
    window.getSelection()?.removeAllRanges();
    setSelectionQuote(null);
  }, [selectionQuote, promptRefs]);

  return (
    <div data-ui-spot="timeline" {...styled("timeline-shell", styles.shell)}>
      <div
        ref={scrollerRef}
        onScroll={onScroll}
        onWheel={cancelJump}
        onPointerDown={cancelJump}
        {...styled("timeline-scroller", styles.scroller)}
      >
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
            {turns.map((turn, idx) => (
              <TurnView
                key={turn.id}
                sessionId={sessionId}
                turn={turn}
                isFirst={idx === 0}
                nextPrompt={turns[idx + 1]?.userMessage}
                isBusy={isBusy}
                onRewind={onRewind}
              />
            ))}

            {permissionRequests.map((req, idx) => (
              <PermissionCard
                key={req.requestId}
                request={req}
                index={idx}
                count={permissionRequests.length}
                onRespond={onRespondPermission}
              />
            ))}

            {elicitationRequests.map((req, idx) => (
              <ElicitationCard
                key={req.requestId}
                request={req}
                index={idx}
                count={elicitationRequests.length}
                onRespond={onRespondElicitation}
              />
            ))}
          </div>
        </div>
      </div>

      <div aria-hidden="true" {...stylex.props(styles.fade)} />

      <TurnRail turns={turns} scrollerRef={scrollerRef} />

      {canQuote && selectionQuote && (
        <button
          type="button"
          onMouseDown={(e) => e.preventDefault()}
          onClick={attachSelectionQuote}
          style={{ top: selectionQuote.top, left: selectionQuote.left }}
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

const TurnView = memo(function TurnView({
  sessionId,
  turn,
  isFirst,
  nextPrompt,
  isBusy,
  onRewind,
}: {
  sessionId: string;
  turn: Turn;
  isFirst: boolean;
  /** The prompt that starts the next turn; when the agent can fork before it, this reply offers Rewind. */
  nextPrompt: Turn["userMessage"];
  isBusy: boolean;
  onRewind: (itemId: string) => void;
}) {
  const showSteps = turn.steps.length > 0 || turn.isActive;
  const prompt = turn.userMessage;

  return (
    <section
      data-turn-id={turn.id}
      {...styled(
        "turn",
        styles.turn,
        !turn.isActive && styles.turnSettled,
        !isFirst && styles.turnDivided,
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
                        <span {...stylex.props(styles.attachmentName)}>{att.name}</span>
                      </a>
                    ),
                  )}
                </div>
              )}
              {prompt.text}
            </div>
          </div>
          {prompt.steerNote && (
            <p title="The agent's note on this message" {...styled("steer-note", styles.steerNote)}>
              {prompt.steerNote}
            </p>
          )}
          <MessageMeta ts={prompt.timestamp} text={prompt.text} align="end" />
        </article>
      )}

      {showSteps && (
        <div {...styled("agent-steps", styles.agentSteps)}>
          <TurnSteps turn={turn} />
        </div>
      )}

      {turn.finalMessage && (
        <div
          data-item-id={turn.finalMessage.id}
          data-quote-source="reply"
          {...styled("agent-reply", messageMetaHost, styles.agentReply)}
        >
          <AssistantMessage
            text={turn.finalMessage.text}
            blocks={turn.finalMessage.blocks}
            isStreaming={turn.isActive}
          />
          {!turn.isActive && (
            <MessageMeta
              ts={turn.finalMessage.timestamp}
              text={turn.finalMessage.text}
              align="start"
              durationMs={turnDurationMs(turn)}
              rewind={
                nextPrompt?.rewindable
                  ? { disabled: isBusy, onRewind: () => onRewind(nextPrompt.id) }
                  : undefined
              }
            />
          )}
        </div>
      )}

      {turn.notices.map((notice) => (
        <div
          key={notice.id}
          {...styled(
            "notice",
            styles.notice,
            notice.severity === "error"
              ? styles.noticeError
              : notice.severity === "warning"
                ? styles.noticeWarning
                : styles.noticeInfo,
          )}
        >
          <span
            aria-hidden="true"
            {...stylex.props(
              styles.noticeIcon,
              notice.severity === "warning" && styles.noticeIconWarning,
              notice.severity === "info" && styles.noticeIconInfo,
            )}
          >
            <AppIcon name={noticeIcons[notice.severity]} />
          </span>
          <span {...stylex.props(styles.noticeText)}>{notice.message}</span>
        </div>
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
  notice: {
    display: "flex",
    alignItems: "flex-start",
    gap: space.sm,
    width: sizes.textWidth,
    maxWidth: "100%",
    paddingBlock: space.sm,
    paddingInline: space.md,
    borderWidth: 1,
    borderStyle: "solid",
    borderColor: theme.border,
    borderInlineStartWidth: 3,
    borderRadius: radius.md,
    backgroundColor: theme.surface,
    color: theme.textBody,
    fontSize: fontSize.sm,
    lineHeight: lineHeight.normal,
  },
  noticeText: {
    minWidth: 0,
    whiteSpace: "pre-wrap",
    overflowWrap: "anywhere",
  },
  noticeIcon: {
    display: "inline-flex",
    flexShrink: 0,
    paddingTop: space.xxs,
  },
  noticeIconWarning: {
    color: theme.warning,
  },
  noticeIconInfo: {
    color: theme.accent,
  },
  noticeError: {
    borderInlineStartColor: theme.error,
    color: theme.error,
  },
  noticeWarning: {
    borderInlineStartColor: theme.warning,
  },
  noticeInfo: {
    borderInlineStartColor: theme.accent,
  },
});
