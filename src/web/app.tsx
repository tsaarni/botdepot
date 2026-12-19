/** Top-level application shell: foldable sessions drawer, URL routing, and session wiring. */

import * as stylex from "@stylexjs/stylex";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type {
  EarlierConversation,
  PromptAttachment,
  PromptReference,
  TimelineItem,
} from "../protocol/ws-ui.ts";
import { waitsForUser } from "../shared/session-status.ts";
import { UI_SPOTS, type UiSpotId } from "../shared/ui-spots.ts";
import { Composer } from "./composer/composer.tsx";
import { composerDrafts, useDraftEditing } from "./composer/composer-drafts.ts";
import { teamMembers } from "./composer/team-members.ts";
import { continueCommand } from "./continue-command.ts";
import { ContinueCard } from "./dock/continue-card.tsx";
import { Dock, type DockHandle } from "./dock/dock.tsx";
import { PlanBar } from "./dock/plan-bar.tsx";
import { ReadingCard } from "./dock/reading-card.tsx";
import { RequestCard } from "./dock/request-card.tsx";
import { openPlace, stepBack, stepForward } from "./file-history.ts";
import type { FileTarget } from "./file-links.ts";
import { FileViewerContext, type OpenFileOptions } from "./file-viewer-context.tsx";
import { FileDrawer } from "./files/file-drawer.tsx";
import { matchingAgent } from "./matching-agent.ts";
import { isModKey } from "./mod-key.ts";
import { hasOpenOverlay } from "./open-overlay.ts";
import { PromptReferenceContext } from "./prompt-reference-context.tsx";
import { mergeReferences } from "./prompt-references.ts";
import { isSessionUnread, useSeenSessions } from "./seen-sessions.ts";
import {
  forgetSessionViews,
  sessionView,
  updateSessionView,
  useSessionView,
} from "./session-views.ts";
import { SessionHeader } from "./sessions/session-header.tsx";
import type { SessionMenuHandle } from "./sessions/session-menu.tsx";
import { Sidebar } from "./sessions/sidebar.tsx";
import { SettingsPage } from "./settings/settings-page.tsx";
import { StartScreen } from "./start/start-screen.tsx";
import { styled } from "./style/styled.ts";
import {
  fontSize,
  fontWeight,
  layer,
  lineHeight,
  radius,
  sizes,
  space,
  theme,
  when,
} from "./style/theme.stylex.ts";
import { Timeline } from "./timeline/timeline.tsx";
import { jumpToReferenceInTimeline } from "./timeline-jump.ts";
import { UiSpotlightProvider } from "./ui-spotlight.tsx";
import { useSessions } from "./use-sessions.ts";

/** Top bar height: 32px control + 4px top/bottom padding = 40px. */
const HEADER_HEIGHT = `calc(${sizes.control} + ${space.sm})`;

/** The path of the settings page. */
const SETTINGS_PATH = "/settings";

function focusDrawerToggle() {
  requestAnimationFrame(() => {
    document.querySelector<HTMLElement>(".masthead button[aria-expanded]")?.focus();
  });
}

function settingsFromLocation(): boolean {
  return window.location.pathname === SETTINGS_PATH;
}

function sessionIdFromLocation(): string | null {
  const match = /^\/s\/([^/]+)/.exec(window.location.pathname);
  return match ? match[1] : null;
}

const EMPTY_TYPES: string[] = [];

export function App() {
  const [selectedId, setSelectedId] = useState<string | null>(() => sessionIdFromLocation());
  const [settingsOpen, setSettingsOpen] = useState(settingsFromLocation);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const dockRef = useRef<DockHandle>(null);
  const menuRef = useRef<SessionMenuHandle>(null);

  useEffect(() => {
    const onPopState = () => {
      setSelectedId(sessionIdFromLocation());
      setSettingsOpen(settingsFromLocation());
      setDrawerOpen(false);
    };
    window.addEventListener("popstate", onPopState);
    return () => window.removeEventListener("popstate", onPopState);
  }, []);

  useEffect(() => {
    const onKeyDown = (ev: KeyboardEvent) => {
      if (ev.defaultPrevented || ev.altKey || !ev.shiftKey) return;
      const mod = isModKey(ev);
      if (!mod || ev.key.toLowerCase() !== "e") return;
      ev.preventDefault();
      setDrawerOpen((wasOpen) => {
        if (wasOpen) focusDrawerToggle();
        return !wasOpen;
      });
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  useEffect(() => {
    if (!drawerOpen) return;
    const onKeyDown = (ev: KeyboardEvent) => {
      if (ev.defaultPrevented || ev.key !== "Escape") return;
      ev.preventDefault();
      setDrawerOpen(false);
      focusDrawerToggle();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [drawerOpen]);

  const {
    connected,
    connectInfo,
    userName,
    launchAgents,
    launchHostname,
    launchEnabled,
    sessions,
    effectiveSessionId,
    session: active,
    notFound,
    active: actions,
    deleteSessions,
    clearEndedSessions,
    copySession,
    launchSession,
    continueSession,
    terminateSession,
  } = useSessions(selectedId);

  const sessionsRef = useRef(sessions);
  sessionsRef.current = sessions;
  const getSessions = useCallback(() => sessionsRef.current, []);

  const activeInfo = sessions.find((s) => s.id === effectiveSessionId);
  const members = useMemo(
    () => teamMembers(active?.guests, active?.hosts),
    [active?.guests, active?.hosts],
  );
  const activeLaunchAgent = activeInfo ? matchingAgent(launchAgents, activeInfo) : undefined;
  /** The terminal command that continues an ended or failed session; its card replaces the composer. */
  const resumeCommand =
    active && (active.status === "ended" || active.status === "error")
      ? continueCommand(active)
      : undefined;
  const handleLaunchAgent = useCallback(
    () => (effectiveSessionId ? continueSession(effectiveSessionId) : Promise.resolve()),
    [continueSession, effectiveSessionId],
  );
  const { seenAt, markSeen } = useSeenSessions(effectiveSessionId, activeInfo?.updatedAt);

  const goHome = useCallback(() => {
    setSelectedId(null);
    setSettingsOpen(false);
    setDrawerOpen(false);
    if (window.location.pathname !== "/") {
      window.history.pushState({}, "", "/");
    }
  }, []);

  const handleDeleteSessions = useCallback(
    (ids: string[]) => {
      deleteSessions(ids);
      composerDrafts.deleteMany(ids);
      forgetSessionViews(ids);
      if (selectedId && ids.includes(selectedId)) {
        setSelectedId(null);
        if (window.location.pathname !== "/") {
          window.history.replaceState({}, "", "/");
        }
      }
    },
    [deleteSessions, selectedId],
  );

  const handleClearEnded = useCallback(() => {
    const endedIds = sessions
      .filter((s) => s.status === "ended" || s.status === "error")
      .map((s) => s.id);
    const activeEnded =
      activeInfo && (activeInfo.status === "ended" || activeInfo.status === "error");
    clearEndedSessions();
    composerDrafts.deleteMany(endedIds);
    forgetSessionViews(endedIds);
    if (activeEnded) {
      setSelectedId(null);
      if (window.location.pathname !== "/") {
        window.history.replaceState({}, "", "/");
      }
    }
  }, [clearEndedSessions, activeInfo, sessions]);

  const selectSession = useCallback(
    (id: string) => {
      setSelectedId(id);
      setSettingsOpen(false);
      setDrawerOpen(false);
      const info = sessions.find((s) => s.id === id);
      if (info) markSeen(id, info.updatedAt);
      const target = `/s/${id}`;
      if (window.location.pathname !== target) {
        window.history.pushState({}, "", target);
      }
    },
    [sessions, markSeen],
  );

  const attention = useMemo(() => {
    let waitingCount = 0;
    let firstWaitingId: string | null = null;
    let errorCount = 0;
    let unreadCount = 0;
    for (const s of sessions) {
      if (s.id === effectiveSessionId) continue;
      if (waitsForUser(s.status)) {
        waitingCount++;
        if (!firstWaitingId) firstWaitingId = s.id;
      } else if (isSessionUnread(s, effectiveSessionId, seenAt)) {
        if (s.status === "error") errorCount++;
        unreadCount++;
      }
    }
    return { waitingCount, firstWaitingId, errorCount, unreadCount };
  }, [sessions, effectiveSessionId, seenAt]);

  const badgeCount = attention.waitingCount + attention.unreadCount;
  const activeTitle = active?.title;

  useEffect(() => {
    const base = activeTitle ? `${activeTitle} · BotDepot` : "BotDepot";
    document.title = badgeCount > 0 ? `(${badgeCount}) ${base}` : base;
  }, [activeTitle, badgeCount]);

  const activeId = active?.id;
  const isBusy = !!active && (active.status === "running" || waitsForUser(active.status));
  /** The earlier conversation read in place of the current one, by the session it belongs to. */
  const [readingState, setReadingState] = useState<{
    sessionId: string;
    conversation: EarlierConversation;
  } | null>(null);
  const reading =
    active && readingState?.sessionId === active.id ? readingState.conversation : undefined;
  const activeSessionId = active?.id;
  const readConversation = useCallback(
    (conversation: EarlierConversation | null) =>
      setReadingState(
        conversation && activeSessionId ? { sessionId: activeSessionId, conversation } : null,
      ),
    [activeSessionId],
  );
  const canResumeConversation =
    Boolean(active?.features?.canRestore) && active?.status === "idle" && !isBusy;
  // The sent prompt the composer edits, while it can still be replaced; otherwise the draft sends
  // as a new prompt.
  const draftEditingId = useDraftEditing(activeId);
  const editingItemId = active?.items.some(
    (i) => i.id === draftEditingId && i.kind === "user_message" && i.rewindable,
  )
    ? draftEditingId
    : undefined;

  const openFileTarget = useSessionView(activeId, "openFile");
  const fileHistory = useSessionView(activeId, "fileHistory");

  const openFile = useCallback(
    (target: FileTarget, options?: OpenFileOptions) => {
      if (!activeId) return;
      if (options?.history === false) {
        updateSessionView(activeId, { openFile: target });
        return;
      }
      const view = sessionView(activeId);
      updateSessionView(activeId, openPlace(view.openFile, view.fileHistory, target));
    },
    [activeId],
  );

  const moveInFileHistory = useCallback(
    (step: typeof stepBack) => {
      if (!activeId) return;
      const view = sessionView(activeId);
      const next = view.openFile && step(view.openFile, view.fileHistory);
      if (next) updateSessionView(activeId, next);
    },
    [activeId],
  );
  const fileBack = useCallback(() => moveInFileHistory(stepBack), [moveInFileHistory]);
  const fileForward = useCallback(() => moveInFileHistory(stepForward), [moveInFileHistory]);

  // Closing the viewer forgets where it has been.
  const closeFile = useCallback(() => {
    if (activeId) updateSessionView(activeId, { openFile: undefined, fileHistory: undefined });
  }, [activeId]);

  const openSettings = useCallback(() => {
    setSelectedId(null);
    setSettingsOpen(true);
    setDrawerOpen(false);
    if (window.location.pathname !== SETTINGS_PATH) {
      window.history.pushState({}, "", SETTINGS_PATH);
    }
  }, []);

  const toggleDrawer = useCallback(() => {
    setDrawerOpen((open) => !open);
  }, []);

  const closeDrawer = useCallback(() => {
    setDrawerOpen(false);
  }, []);

  const fileViewerContext = useMemo(() => {
    if (!activeId) return null;
    return {
      sessionId: activeId,
      openFile,
    };
  }, [activeId, openFile]);

  const handleSend = useCallback(
    (
      text: string,
      steer: boolean,
      attachments?: PromptAttachment[],
      promptReferences?: PromptReference[],
    ) => {
      if (editingItemId) actions.editPrompt(editingItemId, text, attachments, promptReferences);
      else actions.sendPrompt(text, steer, attachments, promptReferences);
    },
    [editingItemId, actions],
  );

  const attachReference = useCallback(
    (ref: PromptReference) => {
      if (!activeId) return;
      const items = composerDrafts.load(activeId).references;
      const merged = mergeReferences(items, [ref]);
      if (merged.length > items.length) composerDrafts.saveReferences(activeId, merged);
      dockRef.current?.expandAndFocus();
    },
    [activeId],
  );

  const canAttachReferences = Boolean(
    active && active.status !== "ended" && active.status !== "error",
  );

  // Quoted file lines live in the file drawer; everything else in the timeline.
  const jumpToReference = useCallback(
    (ref: PromptReference) => {
      if (ref.kind !== "lines") {
        jumpToReferenceInTimeline(ref);
        return;
      }
      openFile({
        path: ref.path,
        startLine: ref.startLine,
        endLine: ref.endLine,
        ...(ref.startColumn !== undefined && ref.endColumn !== undefined
          ? { startColumn: ref.startColumn, endColumn: ref.endColumn }
          : {}),
        ...(ref.fromSessionId ? { sessionId: ref.fromSessionId } : {}),
        ...(ref.rev ? { rev: ref.rev } : {}),
      });
    },
    [openFile],
  );

  const promptReferenceContext = useMemo(
    () => ({
      canAttach: canAttachReferences,
      attachReference,
      jumpToReference,
    }),
    [canAttachReferences, attachReference, jumpToReference],
  );

  const handleEditPrompt = useCallback(
    (prompt: Extract<TimelineItem, { kind: "user_message" }>) => {
      if (!activeId) return;
      composerDrafts.startEdit(activeId, prompt.id, {
        text: prompt.text,
        attachments: prompt.attachments ?? [],
        references: prompt.references ?? [],
      });
      dockRef.current?.expandAndFocus();
    },
    [activeId],
  );
  const handleCancelEdit = useCallback(() => {
    if (!activeId) return;
    composerDrafts.cancelEdit(activeId);
    dockRef.current?.focusPrompt();
  }, [activeId]);

  /** Stop the turn and return focus to the prompt, where ↑ recalls the prompt just stopped. */
  const handleCancel = useCallback(() => {
    actions.cancelPrompt();
    dockRef.current?.focusPrompt();
  }, [actions]);

  // Escape stops a running turn when nothing else used it: no text field has focus, no overlay is
  // open, and no other handler (Dock, drawers, menus, permission cards) prevented the default.
  const turnRunning = active?.status === "running";
  useEffect(() => {
    if (!turnRunning) return;
    let timer: number | undefined;
    const onKeyDown = (ev: KeyboardEvent) => {
      if (ev.key !== "Escape" || ev.ctrlKey || ev.metaKey || ev.altKey || ev.shiftKey) return;
      if (
        ev.target instanceof Element &&
        ev.target.closest("input, textarea, select, [contenteditable]")
      ) {
        return;
      }
      if (hasOpenOverlay()) return;
      // Decide after every window listener has run, so their `preventDefault()` counts.
      window.clearTimeout(timer);
      timer = window.setTimeout(() => {
        if (!ev.defaultPrevented) handleCancel();
      });
    };
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [turnRunning, handleCancel]);

  const handleTerminate = useCallback(() => {
    if (activeId) terminateSession(activeId);
  }, [activeId, terminateSession]);

  const handleDeleteActive = useCallback(() => {
    if (activeId) handleDeleteSessions([activeId]);
  }, [activeId, handleDeleteSessions]);

  const handleRevealSpot = useCallback((spot: UiSpotId) => {
    if (spot === "sessions-drawer") {
      setDrawerOpen(true);
    } else if ("opensMenu" in UI_SPOTS[spot] && UI_SPOTS[spot].opensMenu) {
      menuRef.current?.openMenu();
    } else if ("keepsDock" in UI_SPOTS[spot] && UI_SPOTS[spot].keepsDock) {
      dockRef.current?.expandAndFocus();
    }
  }, []);

  return (
    <UiSpotlightProvider onRevealSpot={handleRevealSpot}>
      <div {...styled("shell", styles.shell)}>
        <div {...styled("app-slot", styles.appSlot)}>
          <SessionHeader
            drawerOpen={drawerOpen}
            sessionCount={sessions.length}
            attention={attention}
            onToggleDrawer={toggleDrawer}
            onGoHome={goHome}
            onOpenSettings={openSettings}
            onJumpToSession={selectSession}
            connected={connected}
            session={active}
            menuRef={menuRef}
            onRename={actions.rename}
            onRefreshQuota={actions.refreshQuota}
            onTerminate={handleTerminate}
            onDelete={handleDeleteActive}
          />

          {drawerOpen && (
            <>
              <Sidebar
                sessions={sessions}
                selectedId={effectiveSessionId}
                seenAt={seenAt}
                onSelectSession={selectSession}
                onDeleteSessions={handleDeleteSessions}
                onCopySession={copySession}
                onTerminateSession={terminateSession}
                launchAgents={launchAgents}
                launchHostname={launchHostname}
                onLaunch={launchSession}
                onContinueSession={continueSession}
                onClearEnded={handleClearEnded}
              />
              <button
                type="button"
                aria-label="Close sessions"
                tabIndex={-1}
                onClick={closeDrawer}
                {...stylex.props(styles.scrim)}
              />
            </>
          )}

          <main inert={drawerOpen || undefined} {...styled("workspace-main", styles.main)}>
            {settingsOpen ? (
              <SettingsPage />
            ) : !selectedId ? (
              // Wait for the first `server.info`, so the start screen appears whole instead of
              // drawing the launch section in a moment later.
              launchEnabled !== undefined && (
                <StartScreen
                  sessions={sessions}
                  seenAt={seenAt}
                  launchAgents={launchAgents}
                  launchHostname={launchHostname}
                  onLaunch={launchSession}
                  onSelectSession={selectSession}
                  onDeleteSessions={handleDeleteSessions}
                  onTerminateSession={terminateSession}
                  onCopySession={copySession}
                  onContinueSession={continueSession}
                  launchEnabled={launchEnabled}
                  onOpenSettings={openSettings}
                  connectInfo={connectInfo}
                />
              )
            ) : notFound ? (
              <div {...stylex.props(styles.emptyMain)}>
                <h1 {...stylex.props(styles.emptyHeading)}>Session not found</h1>
                <p {...stylex.props(styles.emptyText)}>
                  Session <code {...stylex.props(styles.inlineCode)}>{selectedId}</code> does not
                  exist or was removed.
                </p>
              </div>
            ) : !active ? null : (
              <FileViewerContext value={fileViewerContext}>
                <PromptReferenceContext value={promptReferenceContext}>
                  <Timeline
                    key={`timeline-${active.id}`}
                    sessionId={active.id}
                    items={active.items}
                    members={members}
                    userName={userName}
                    inTeam={Boolean(active.guests?.length || active.hosts?.length)}
                    isBusy={isBusy}
                    onRewind={actions.rewindPrompt}
                    onEditPrompt={handleEditPrompt}
                    copiedFrom={active.copiedFrom}
                    onOpenSession={selectSession}
                    earlier={active.earlierConversations}
                    reading={reading}
                    onRead={readConversation}
                    canResume={canResumeConversation}
                    onResumeConversation={actions.resumeConversation}
                    onDeleteConversations={actions.deleteConversations}
                  />
                  <Dock key={`dock-${active.id}`} sessionId={active.id} dockRef={dockRef}>
                    {({ expanded, expand, minimize }) => (
                      <>
                        {expanded && <PlanBar plans={active.plans} />}
                        <RequestCard
                          permissionRequests={active.permissionRequests}
                          elicitationRequests={active.elicitationRequests}
                          agentName={active.agentName}
                          onRespondPermission={actions.respondPermission}
                          onRespondElicitation={actions.respondElicitation}
                        />
                        {reading ? (
                          <ReadingCard
                            conversation={reading}
                            canResume={canResumeConversation}
                            onResume={() => {
                              readConversation(null);
                              actions.resumeConversation(reading.id);
                            }}
                            onBack={() => readConversation(null)}
                          />
                        ) : resumeCommand ? (
                          <ContinueCard
                            failed={active.status === "error"}
                            awaitingAgent={Boolean(active.awaitingAgent)}
                            command={resumeCommand}
                            agentName={active.agentName}
                            displayCwd={active.displayCwd}
                            cwd={active.cwd}
                            launchAgentName={activeLaunchAgent?.name}
                            onLaunch={activeLaunchAgent ? handleLaunchAgent : undefined}
                          />
                        ) : (
                          <Composer
                            key={draftEditingId ?? "draft"}
                            sessionId={active.id}
                            status={active.status}
                            configOptions={active.configOptions}
                            configDefaults={active.configDefaults}
                            commands={active.availableCommands}
                            guests={active.guests}
                            hosts={active.hosts}
                            getSessions={getSessions}
                            queuedPrompts={active.queuedPrompts}
                            history={active.promptHistory}
                            canSteer={active.features?.canSteer ?? false}
                            acceptedAttachmentTypes={
                              active.features?.acceptedAttachmentTypes ?? EMPTY_TYPES
                            }
                            compact={!expanded}
                            onExpand={expand}
                            onMinimize={minimize}
                            onSend={handleSend}
                            onSteerQueued={actions.steerQueuedPrompt}
                            onDequeue={actions.dequeuePrompt}
                            editing={Boolean(editingItemId)}
                            onCancelEdit={handleCancelEdit}
                            onCancel={handleCancel}
                            onSetConfig={actions.setConfig}
                            onSetDefault={actions.setConfigDefault}
                          />
                        )}
                      </>
                    )}
                  </Dock>
                </PromptReferenceContext>
              </FileViewerContext>
            )}
          </main>
        </div>

        {active && openFileTarget && (
          <FileDrawer
            sessionId={openFileTarget.sessionId ?? active.id}
            target={openFileTarget}
            onOpenFile={openFile}
            onBack={fileHistory?.back.length ? fileBack : undefined}
            onForward={fileHistory?.forward.length ? fileForward : undefined}
            onClose={closeFile}
            onQuote={canAttachReferences ? attachReference : undefined}
          />
        )}
      </div>
    </UiSpotlightProvider>
  );
}

const styles = stylex.create({
  shell: {
    display: { default: "grid", [when.print]: "block" },
    gridTemplateColumns: "minmax(0, 1fr) auto",
    height: { default: "100dvh", [when.print]: "auto" },
    overflow: { default: "hidden", [when.print]: "visible" },
    backgroundColor: theme.canvas,
    color: theme.textBody,
  },
  appSlot: {
    containerName: "app",
    containerType: "inline-size",
    display: "flex",
    flexDirection: "column",
    minWidth: 0,
    minHeight: 0,
    height: { default: "100dvh", [when.print]: "auto" },
  },
  scrim: {
    position: "fixed",
    zIndex: layer.scrim,
    inset: 0,
    top: HEADER_HEIGHT,
    borderWidth: 0,
    padding: 0,
    backgroundColor: theme.scrim,
    cursor: "default",
  },
  main: {
    position: "relative",
    containerName: "reading",
    containerType: "inline-size",
    flex: 1,
    display: "flex",
    flexDirection: "column",
    minWidth: 0,
    minHeight: 0,
    backgroundColor: theme.canvas,
  },
  emptyMain: {
    margin: "auto",
    width: "100%",
    maxWidth: sizes.textWidth,
    paddingBlock: space.xl3,
    paddingInline: space.xl,
  },
  emptyHeading: {
    margin: 0,
    marginBottom: space.md,
    color: theme.text,
    fontSize: fontSize.xl,
    fontWeight: fontWeight.semibold,
    lineHeight: lineHeight.tight,
  },
  emptyText: {
    marginBlock: `0 ${space.sm}`,
    color: theme.textMuted,
    fontSize: fontSize.sm,
    lineHeight: lineHeight.normal,
  },
  inlineCode: {
    fontFamily: theme.mono,
    fontSize: fontSize.xs,
    color: theme.text,
    backgroundColor: theme.surfaceRaised,
    paddingBlock: space.xxs,
    paddingInline: space.xs,
    borderRadius: radius.sm,
  },
});
