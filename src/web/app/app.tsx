/** Top-level application shell: URL routing, the sessions drawer, and the page for the route. */

import * as stylex from "@stylexjs/stylex";
import { type SetStateAction, useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { SearchGroup, SearchHit } from "../../protocol/rest-api.ts";
import type { EarlierConversation, PromptReference } from "../../protocol/ws-ui.ts";
import { isStopped } from "../../shared/session-status.ts";
import { UI_SPOTS, type UiSpotId } from "../../shared/ui-spots.ts";
import { styled } from "../base/style/styled.ts";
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
} from "../base/style/theme.stylex.ts";
import { mergeReferences } from "../data/prompt-references.ts";
import { composerDrafts } from "../data/state/composer-drafts.ts";
import { useSeenSessions } from "../data/state/seen-sessions.ts";
import {
  connectSessions,
  getSessionList,
  selectSession,
  useOpenSession,
  useServerState,
  useSessionList,
} from "../data/state/session-store.ts";
import type { DockHandle } from "../features/dock/dock.tsx";
import { QuickOpen } from "../features/files/quick-open.tsx";
import { SearchPanel } from "../features/search/search-panel.tsx";
import { SessionHeader } from "../features/sessions/session-header.tsx";
import type { SessionMenuHandle } from "../features/sessions/session-menu.tsx";
import { Sidebar } from "../features/sessions/sidebar.tsx";
import { SettingsPage } from "../features/settings/settings-page.tsx";
import { StartScreen } from "../features/start/start-screen.tsx";
import type { TimelineReveal } from "../features/timeline/timeline.tsx";
import { FileDrawer } from "../features/viewer/file-drawer.tsx";
import { UiSpotlightProvider } from "../views/markdown/ui-spotlight.tsx";
import { sessionAttention } from "./attention.ts";
import { SessionWorkspace } from "./session-workspace.tsx";
import { useAppRoute } from "./use-app-route.ts";
import { useFileDrawer } from "./use-file-drawer.ts";
import { useDrawerKeys, useFilesKey, useSearchKey } from "./use-global-keys.ts";

/** Top bar height: 32px control + 4px top/bottom padding = 40px. */
const HEADER_HEIGHT = `calc(${sizes.control} + ${space.sm})`;

export function App() {
  const [drawerOpen, setDrawerOpen] = useState(false);
  const { selectedId, settingsOpen, go } = useAppRoute(() => setDrawerOpen(false));
  const dockRef = useRef<DockHandle>(null);
  const menuRef = useRef<SessionMenuHandle>(null);
  useDrawerKeys(drawerOpen, setDrawerOpen);
  const [filesOpen, setFilesOpen] = useState(false);

  // The store leaves a session the user deleted; `go` is stable, so this connects once.
  useEffect(() => connectSessions({ onRemoved: () => go("home", { replace: true }) }), [go]);
  useEffect(() => selectSession(selectedId), [selectedId]);
  const sessions = useSessionList();
  const { launchEnabled } = useServerState();
  const { session: active, notFound } = useOpenSession(selectedId);
  const activeId = active?.id;
  const fileDrawer = useFileDrawer(activeId);
  const openFiles = useCallback(() => setFilesOpen(true), []);
  const [read, setRead] = useState<{ sessionId: string; conversation: EarlierConversation }>();
  const reading = read && read.sessionId === activeId ? read.conversation : null;
  const setReading = useCallback(
    (conversation: EarlierConversation | null) =>
      setRead(activeId && conversation ? { sessionId: activeId, conversation } : undefined),
    [activeId],
  );
  const closeFiles = useCallback(() => setFilesOpen(false), []);
  const [searchOpen, setSearchOpen] = useState(false);
  const showFiles = useCallback((open: SetStateAction<boolean>) => {
    setSearchOpen(false);
    setFilesOpen(open);
  }, []);
  useFilesKey(activeId !== undefined, showFiles);
  const openSearch = useCallback(() => {
    setFilesOpen(false);
    setSearchOpen(true);
  }, []);
  useSearchKey(openSearch);
  /** The search result to go to once its session is open. */
  const [reveal, setReveal] = useState<TimelineReveal & { sessionId: string }>();
  const clearReveal = useCallback(() => setReveal(undefined), []);

  const selectedInfo = sessions.find((s) => s.id === selectedId);
  const { seenAt, markSeen } = useSeenSessions(selectedId, selectedInfo?.updatedAt);
  const attention = useMemo(
    () => sessionAttention(sessions, selectedId, seenAt),
    [sessions, selectedId, seenAt],
  );

  const badgeCount = attention.waitingCount + attention.unreadCount;
  const activeTitle = active?.title;
  useEffect(() => {
    const base = activeTitle ? `${activeTitle} · BotDepot` : "BotDepot";
    document.title = badgeCount > 0 ? `(${badgeCount}) ${base}` : base;
  }, [activeTitle, badgeCount]);

  const goHome = useCallback(() => {
    go("home");
    setDrawerOpen(false);
  }, [go]);

  const openSettings = useCallback(() => {
    go("settings");
    setDrawerOpen(false);
  }, [go]);

  const openSession = useCallback(
    (id: string) => {
      go({ sessionId: id });
      setDrawerOpen(false);
      // Read here, so that the function, which every turn gets, stays the same as the list changes.
      const info = getSessionList().find((s) => s.id === id);
      if (info) markSeen(id, info.updatedAt);
    },
    [markSeen, go],
  );

  /** Close the file viewer where it covers the conversation, as on small screens. */
  function uncoverConversation() {
    const viewer = document.querySelector(".file-drawer");
    if (viewer && getComputedStyle(viewer).position === "fixed") fileDrawer.close();
  }

  function openHit({ sessionId, earlier }: SearchGroup, { itemId }: SearchHit, text: string) {
    if (sessionId === activeId) uncoverConversation();
    if (sessionId !== selectedId) openSession(sessionId);
    setRead(earlier && { sessionId, conversation: earlier });
    setReveal({ sessionId, conversationId: earlier?.id, itemId, text });
    setDrawerOpen(false);
  }

  const toggleDrawer = useCallback(() => setDrawerOpen((open) => !open), []);
  const closeDrawer = useCallback(() => setDrawerOpen(false), []);

  /** Add `ref` to the open session's draft, then expand the dock and focus the prompt. */
  const attachReference = useCallback(
    (ref: PromptReference) => {
      if (!activeId) return;
      const items = composerDrafts.load(activeId).references;
      composerDrafts.saveReferences(activeId, mergeReferences(items, [ref]));
      dockRef.current?.expandAndFocus();
    },
    [activeId],
  );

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
            attention={attention}
            onToggleDrawer={toggleDrawer}
            onGoHome={goHome}
            onOpenSettings={openSettings}
            onJumpToSession={openSession}
            session={active}
            menuRef={menuRef}
            onOpenFiles={openFiles}
            onOpenSearch={openSearch}
          />

          {drawerOpen && (
            <>
              <Sidebar selectedId={selectedId} onSelectSession={openSession} />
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
                <StartScreen onSelectSession={openSession} onOpenSettings={openSettings} />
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
              <SessionWorkspace
                key={active.id}
                session={active}
                dockRef={dockRef}
                onOpenSession={openSession}
                openFile={fileDrawer.openFile}
                attachReference={attachReference}
                reading={reading}
                setReading={setReading}
                reveal={reveal?.sessionId === active.id ? reveal : undefined}
                onRevealed={clearReveal}
              />
            )}
          </main>
        </div>

        {active && fileDrawer.target && (
          <FileDrawer
            sessionId={fileDrawer.target.sessionId ?? active.id}
            target={fileDrawer.target}
            onOpenFile={fileDrawer.openFile}
            onOpenFiles={openFiles}
            onBack={fileDrawer.back}
            backTo={fileDrawer.backTo}
            onForward={fileDrawer.forward}
            onClose={fileDrawer.close}
            onQuote={isStopped(active.status) ? undefined : attachReference}
            promptSessionId={active.id}
          />
        )}
        {searchOpen && (
          <SearchPanel
            sessionId={activeId}
            onOpenHit={openHit}
            onClose={() => setSearchOpen(false)}
          />
        )}
        {active && filesOpen && (
          <QuickOpen
            key={active.id}
            session={active}
            current={fileDrawer.target}
            recent={fileDrawer.recent}
            onOpenFile={fileDrawer.openFile}
            onShowConversation={() => {
              setReading(null);
              uncoverConversation();
            }}
            onClose={closeFiles}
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
