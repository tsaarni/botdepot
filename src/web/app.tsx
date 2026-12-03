/** Top-level application shell: foldable sessions drawer, URL routing, and session wiring. */
import * as stylex from "@stylexjs/stylex";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type {
  ElicitationResponse,
  PermissionScope,
  PromptAttachment,
  PromptReference,
} from "../protocol/ws-ui.ts";
import { UI_SPOTS, type UiSpotId } from "../shared/ui-spots.ts";
import { Composer } from "./chat/composer.tsx";
import { Dock, type DockHandle } from "./chat/dock.tsx";
import { FileDrawer } from "./chat/file-drawer.tsx";
import { PlanBar } from "./chat/plan-bar.tsx";
import { SessionHeader } from "./chat/session-header.tsx";
import { SettingsPage } from "./chat/settings-page.tsx";
import { Sidebar } from "./chat/sidebar.tsx";
import { StartScreen } from "./chat/start-screen.tsx";
import { Timeline } from "./chat/timeline.tsx";
import { composerDrafts } from "./composer-drafts.ts";
import { continueCommand } from "./continue-command.ts";
import {
  type FileTarget,
  FileViewerContext,
  fetchSessionDiff,
  fetchSessionFile,
} from "./file-viewer-context.tsx";
import { matchingAgent } from "./matching-agent.ts";
import { promptHistory } from "./prompt-history.ts";
import {
  jumpToReferenceInTimeline,
  type NewPromptReference,
  PromptReferenceContext,
} from "./prompt-reference-context.tsx";
import { isSessionUnread, useSeenSessions } from "./seen-sessions.ts";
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
import { UiSpotlightProvider } from "./ui-spotlight.tsx";
import { useSessions } from "./use-sessions.ts";

/** Top bar height: 32px control + 4px top/bottom padding = 40px. */
const HEADER_HEIGHT = `calc(${sizes.control} + ${space.sm})`;

/** The path of the settings page. */
const SETTINGS_PATH = "/settings";
const IS_MAC = typeof navigator !== "undefined" && /mac/i.test(navigator.platform);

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
const EMPTY_REFERENCES: PromptReference[] = [];

export function App() {
  const [selectedId, setSelectedId] = useState<string | null>(() => sessionIdFromLocation());
  const [settingsOpen, setSettingsOpen] = useState(settingsFromLocation);
  const [openFileTarget, setOpenFileTarget] = useState<FileTarget | null>(null);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [draftRefs, setDraftRefs] = useState<Record<string, PromptReference[]>>({});
  const dockRef = useRef<DockHandle>(null);

  // Sync with browser Back/Forward navigation.
  useEffect(() => {
    const onPopState = () => {
      setSelectedId(sessionIdFromLocation());
      setSettingsOpen(settingsFromLocation());
      setOpenFileTarget(null);
      setDrawerOpen(false);
    };
    window.addEventListener("popstate", onPopState);
    return () => window.removeEventListener("popstate", onPopState);
  }, []);

  // Toggle sessions drawer with Cmd+B (macOS) / Ctrl+B (other platforms).
  useEffect(() => {
    const onKeyDown = (ev: KeyboardEvent) => {
      if (ev.defaultPrevented || ev.altKey || ev.shiftKey) return;
      const mod = IS_MAC ? ev.metaKey && !ev.ctrlKey : ev.ctrlKey && !ev.metaKey;
      if (!mod || ev.key.toLowerCase() !== "b") return;
      ev.preventDefault();
      setDrawerOpen((wasOpen) => {
        if (wasOpen) focusDrawerToggle();
        return !wasOpen;
      });
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  // Close sessions drawer on Escape and return focus to its toggle button.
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
    launchAgents,
    launchHostname,
    launchEnabled,
    sessions,
    effectiveSessionId,
    session: active,
    notFound,
    sendPrompt,
    steerQueuedPrompt,
    dequeuePrompt,
    cancelPrompt,
    rewindPrompt,
    renameSession,
    setConfig,
    setConfigDefault,
    respondPermission,
    respondElicitation,
    deleteSessions,
    clearEndedSessions,
    copySession,
    launchSession,
    continueSession,
    terminateSession,
  } = useSessions(selectedId);

  const activeItems = active?.items;
  const historyRef = useRef<string[]>([]);
  const history = useMemo(() => {
    historyRef.current = promptHistory(activeItems ?? [], historyRef.current);
    return historyRef.current;
  }, [activeItems]);

  const activeInfo = sessions.find((s) => s.id === effectiveSessionId);
  const activeLaunchAgent = activeInfo ? matchingAgent(launchAgents, activeInfo) : undefined;
  const handleLaunchAgent = useCallback(
    () => (effectiveSessionId ? continueSession(effectiveSessionId) : Promise.resolve()),
    [continueSession, effectiveSessionId],
  );
  const { seenAt, markSeen } = useSeenSessions(effectiveSessionId, activeInfo?.updatedAt);

  const goHome = useCallback(() => {
    setSelectedId(null);
    setSettingsOpen(false);
    setOpenFileTarget(null);
    setDrawerOpen(false);
    if (window.location.pathname !== "/") {
      window.history.pushState({}, "", "/");
    }
  }, []);

  const handleDeleteSessions = useCallback(
    (ids: string[]) => {
      deleteSessions(ids);
      composerDrafts.deleteMany(ids);
      setDraftRefs((prev) => {
        if (!ids.some((id) => id in prev)) return prev;
        const next = { ...prev };
        for (const id of ids) delete next[id];
        return next;
      });
      if (selectedId && ids.includes(selectedId)) {
        setSelectedId(null);
        setOpenFileTarget(null);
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
    setDraftRefs((prev) => {
      if (!endedIds.some((id) => id in prev)) return prev;
      const next = { ...prev };
      for (const id of endedIds) delete next[id];
      return next;
    });
    if (activeEnded) {
      setSelectedId(null);
      setOpenFileTarget(null);
      if (window.location.pathname !== "/") {
        window.history.replaceState({}, "", "/");
      }
    }
  }, [clearEndedSessions, activeInfo, sessions]);

  const selectSession = useCallback(
    (id: string) => {
      setSelectedId(id);
      setSettingsOpen(false);
      setOpenFileTarget(null);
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
    let permissionCount = 0;
    let firstPermissionId: string | null = null;
    let errorCount = 0;
    let unreadCount = 0;
    for (const s of sessions) {
      if (s.id === effectiveSessionId) continue;
      if (s.status === "waiting_permission" || s.status === "waiting_input") {
        permissionCount++;
        if (!firstPermissionId) firstPermissionId = s.id;
      } else if (isSessionUnread(s, effectiveSessionId, seenAt)) {
        if (s.status === "error") errorCount++;
        unreadCount++;
      }
    }
    return { permissionCount, firstPermissionId, errorCount, unreadCount };
  }, [sessions, effectiveSessionId, seenAt]);

  const badgeCount = attention.permissionCount + attention.unreadCount;
  const activeTitle = active?.title;

  // Reflect active session and background unread/permission count in the browser tab title.
  useEffect(() => {
    const base = activeTitle ? `${activeTitle} · BotDepot` : "BotDepot";
    document.title = badgeCount > 0 ? `(${badgeCount}) ${base}` : base;
  }, [activeTitle, badgeCount]);

  const activeId = active?.id;
  const isBusy =
    !!active &&
    (active.status === "running" ||
      active.status === "waiting_permission" ||
      active.status === "waiting_input");

  const openFile = useCallback((target: FileTarget) => {
    setOpenFileTarget(target);
  }, []);

  const closeFile = useCallback(() => {
    setOpenFileTarget(null);
  }, []);

  const openSettings = useCallback(() => {
    setSelectedId(null);
    setSettingsOpen(true);
    setOpenFileTarget(null);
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
      fetchFile: (
        filePath: string,
        range?: { startLine?: number; endLine?: number },
        signal?: AbortSignal,
      ) => fetchSessionFile(activeId, filePath, range, signal),
      fetchDiff: (
        req: { path: string; oldText?: string | null; newText: string },
        signal?: AbortSignal,
      ) => fetchSessionDiff(activeId, req, signal),
    };
  }, [activeId, openFile]);

  const handleSend = useCallback(
    (
      text: string,
      steer: boolean,
      attachments?: PromptAttachment[],
      promptReferences?: PromptReference[],
    ) => {
      if (activeId) sendPrompt(activeId, text, steer, attachments, promptReferences);
    },
    [activeId, sendPrompt],
  );

  const references = (activeId && draftRefs[activeId]) || EMPTY_REFERENCES;

  const attachReference = useCallback(
    (ref: NewPromptReference) => {
      if (!activeId) return;
      setDraftRefs((prev) => {
        const items = prev[activeId] ?? [];
        if (
          ref.kind === "diagram" &&
          items.some(
            (item) =>
              item.kind === "diagram" &&
              item.diagramId === ref.diagramId &&
              item.elementId === ref.elementId,
          )
        ) {
          return prev;
        }
        return { ...prev, [activeId]: [...items, { ...ref, id: crypto.randomUUID() }] };
      });
      dockRef.current?.expandAndFocus();
    },
    [activeId],
  );

  const removeReference = useCallback(
    (id: string) => {
      if (!activeId) return;
      setDraftRefs((prev) => {
        const items = prev[activeId];
        if (!items) return prev;
        const filtered = items.filter((item) => item.id !== id);
        if (filtered.length === 0) {
          const next = { ...prev };
          delete next[activeId];
          return next;
        }
        return { ...prev, [activeId]: filtered };
      });
    },
    [activeId],
  );

  const restoreReferences = useCallback(
    (restored: PromptReference[]) => {
      if (!activeId) return;
      setDraftRefs((prev) => ({
        ...prev,
        [activeId]: [...restored, ...(prev[activeId] ?? [])],
      }));
    },
    [activeId],
  );

  const clearReferences = useCallback(() => {
    if (!activeId) return;
    setDraftRefs((prev) => {
      if (!(activeId in prev)) return prev;
      const next = { ...prev };
      delete next[activeId];
      return next;
    });
  }, [activeId]);

  const canAttachReferences = Boolean(
    active && active.status !== "ended" && active.status !== "error",
  );

  const promptReferenceContext = useMemo(
    () => ({
      canAttach: canAttachReferences,
      attachReference,
      jumpToReference: jumpToReferenceInTimeline,
    }),
    [canAttachReferences, attachReference],
  );

  const handleRename = useCallback(
    (title: string) => {
      if (activeId) renameSession(activeId, title);
    },
    [activeId, renameSession],
  );

  const handleRewind = useCallback(
    (itemId: string) => {
      if (activeId) rewindPrompt(activeId, itemId);
    },
    [activeId, rewindPrompt],
  );

  const handleSteerQueued = useCallback(
    (promptId: string) => {
      if (activeId) steerQueuedPrompt(activeId, promptId);
    },
    [activeId, steerQueuedPrompt],
  );

  const handleDequeue = useCallback(
    (promptId?: string) => {
      if (activeId) dequeuePrompt(activeId, promptId);
    },
    [activeId, dequeuePrompt],
  );

  const handleCancel = useCallback(() => {
    if (activeId) cancelPrompt(activeId);
  }, [activeId, cancelPrompt]);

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
      if (
        document.querySelector('.sessions-nav, [role="dialog"], [role="menu"], [role="listbox"]')
      ) {
        return;
      }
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

  const handleSetConfig = useCallback(
    (configId: string, value: string) => {
      if (activeId) setConfig(activeId, configId, value);
    },
    [activeId, setConfig],
  );

  const handleSetConfigDefault = useCallback(
    (configId: string, value: string | null) => {
      if (activeId) setConfigDefault(activeId, configId, value);
    },
    [activeId, setConfigDefault],
  );

  const handleTerminate = useCallback(() => {
    if (activeId) terminateSession(activeId);
  }, [activeId, terminateSession]);

  const handleDeleteActive = useCallback(() => {
    if (activeId) handleDeleteSessions([activeId]);
  }, [activeId, handleDeleteSessions]);

  const handleRespondPermission = useCallback(
    (requestId: string, optionId: string | null, scope?: PermissionScope) => {
      if (activeId) respondPermission(activeId, requestId, optionId, scope);
    },
    [activeId, respondPermission],
  );

  const handleRespondElicitation = useCallback(
    (requestId: string, response: ElicitationResponse) => {
      if (activeId) respondElicitation(activeId, requestId, response);
    },
    [activeId, respondElicitation],
  );

  const handleRevealSpot = useCallback((spot: UiSpotId) => {
    if (spot === "sessions-drawer") {
      setDrawerOpen(true);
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
            settingsOpen={settingsOpen}
            onJumpToSession={selectSession}
            connected={connected}
            session={active}
            onRename={handleRename}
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
                    isBusy={isBusy}
                    permissionRequests={active.permissionRequests}
                    onRespondPermission={handleRespondPermission}
                    elicitationRequests={active.elicitationRequests}
                    onRespondElicitation={handleRespondElicitation}
                    onRewind={handleRewind}
                    copiedFrom={active.copiedFrom}
                    onOpenSession={selectSession}
                  />
                  <Dock key={`dock-${active.id}`} dockRef={dockRef}>
                    {({ expanded, expand, minimize }) => (
                      <>
                        {expanded && <PlanBar plans={active.plans} />}
                        <Composer
                          sessionId={active.id}
                          status={active.status}
                          awaitingAgent={Boolean(active.awaitingAgent)}
                          configOptions={active.configOptions}
                          configDefaults={active.configDefaults}
                          commands={active.availableCommands}
                          continueCommand={continueCommand(active)}
                          displayCwd={active.displayCwd}
                          launchAgentName={activeLaunchAgent?.name}
                          onLaunchAgent={activeLaunchAgent ? handleLaunchAgent : undefined}
                          queuedPrompts={active.queuedPrompts}
                          history={history}
                          canSteer={active.features?.canSteer ?? false}
                          acceptedAttachmentTypes={
                            active.features?.acceptedAttachmentTypes ?? EMPTY_TYPES
                          }
                          references={references}
                          onRemoveReference={removeReference}
                          onRestoreReferences={restoreReferences}
                          onClearReferences={clearReferences}
                          compact={!expanded}
                          onExpand={expand}
                          onMinimize={minimize}
                          onSend={handleSend}
                          onSteerQueued={handleSteerQueued}
                          onDequeue={handleDequeue}
                          onCancel={handleCancel}
                          onSetConfig={handleSetConfig}
                          onSetDefault={handleSetConfigDefault}
                        />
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
            sessionId={active.id}
            target={openFileTarget}
            onOpenFile={openFile}
            onClose={closeFile}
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
