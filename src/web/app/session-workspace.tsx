/**
 * The open session's page: its timeline, and the dock under it with the plan, requests, and the
 * composer or the card that takes its place. Keyed by session, so its state starts fresh for each.
 */
import { type RefObject, useCallback, useMemo } from "react";
import { elementAnchor } from "../../document/anchors.ts";
import type {
  EarlierConversation,
  PromptAttachment,
  PromptReference,
  SessionData,
  TeamMember,
  TimelineItem,
} from "../../protocol/ws-ui.ts";
import type { FileTarget } from "../../shared/file-links.ts";
import { isStopped, waitsForUser } from "../../shared/session-status.ts";
import { FileViewerContext, type OpenFileOptions } from "../data/files/file-viewer-context.tsx";
import { matchingAgent } from "../data/matching-agent.ts";
import { PromptReferenceContext } from "../data/prompt-references.ts";
import { continueCommand } from "../data/shell-commands.ts";
import { composerDrafts, useDraftEditing } from "../data/state/composer-drafts.ts";
import {
  continueSession,
  loadTimeline,
  openSessionActions,
  useServerState,
} from "../data/state/session-store.ts";
import { Composer } from "../features/composer/composer.tsx";
import { ContinueCard } from "../features/dock/continue-card.tsx";
import { Dock, type DockHandle } from "../features/dock/dock.tsx";
import { PlanBar } from "../features/dock/plan-bar.tsx";
import { ReadingCard } from "../features/dock/reading-card.tsx";
import { RequestCard } from "../features/dock/request-card.tsx";
import { Timeline, type TimelineReveal } from "../features/timeline/timeline.tsx";
import { jumpToReferenceInTimeline } from "../views/markdown/timeline-jump.ts";
import { useEscapeToCancel } from "./use-global-keys.ts";

const EMPTY_TYPES: string[] = [];
const NO_MEMBERS: TeamMember[] = [];

export interface SessionWorkspaceProps {
  session: SessionData;
  dockRef: RefObject<DockHandle | null>;
  onOpenSession: (id: string) => void;
  /** Show a file in the file drawer. */
  openFile: (target: FileTarget, options?: OpenFileOptions) => void;
  /** Add a reference to the draft and focus the prompt. */
  attachReference: (ref: PromptReference) => void;
  /** The earlier conversation read in place of the current one. */
  reading: EarlierConversation | null;
  setReading: (conversation: EarlierConversation | null) => void;
  /** The timeline item to go to; `onRevealed` tells that it was. */
  reveal?: TimelineReveal;
  onRevealed: () => void;
}

export function SessionWorkspace({
  session,
  dockRef,
  onOpenSession,
  openFile,
  attachReference,
  reading,
  setReading,
  reveal,
  onRevealed,
}: SessionWorkspaceProps) {
  const { userName, launchAgents } = useServerState();
  const members = session.team ?? NO_MEMBERS;
  const launchAgent = matchingAgent(launchAgents, session);
  /** The terminal command that continues an ended or failed session; its card replaces the composer. */
  const resumeCommand = isStopped(session.status) ? continueCommand(session) : undefined;
  const sessionId = session.id;
  const handleLaunchAgent = useCallback(() => continueSession(sessionId), [sessionId]);
  const isBusy = session.status === "running" || waitsForUser(session.status);
  const canResumeConversation =
    Boolean(session.features?.canRestore) && session.status === "idle" && !isBusy;
  // The sent prompt the composer edits, while it can still be replaced; otherwise the draft sends
  // as a new prompt.
  const draftEditingId = useDraftEditing(sessionId);
  const editingItemId = session.items.some(
    (i) => i.id === draftEditingId && i.kind === "user_message" && i.rewindable,
  )
    ? draftEditingId
    : undefined;

  const canAttach = !isStopped(session.status);
  const fileViewerContext = useMemo(() => ({ sessionId, openFile }), [sessionId, openFile]);

  // Quotes from files live in the file drawer; everything else in the timeline.
  const jumpToReference = useCallback(
    (ref: PromptReference) => {
      const owner = ref.fromSessionId ? { sessionId: ref.fromSessionId } : {};
      if (ref.kind === "diagram" && ref.file) {
        const { path, rev, artifactId } = ref.file;
        const anchor = elementAnchor(ref.diagramId, ref.elementId);
        openFile({
          path,
          anchor,
          ...(rev ? { rev } : {}),
          ...(artifactId ? { artifactId } : {}),
          ...owner,
        });
        return;
      }
      if (ref.kind === "page-context") {
        openFile({ path: ref.artifactId, artifactId: ref.artifactId, ...owner });
        return;
      }
      if (ref.kind !== "lines") {
        const timeline = document.querySelector(".timeline-scroller");
        void loadTimeline(ref.itemId).then(() =>
          requestAnimationFrame(() => {
            // Meanwhile the user may have gone to another session.
            if (timeline?.isConnected) jumpToReferenceInTimeline(ref);
          }),
        );
        return;
      }
      const file = {
        path: ref.path,
        ...(ref.rev ? { rev: ref.rev } : {}),
        ...(ref.artifactId ? { artifactId: ref.artifactId } : {}),
        ...owner,
      };
      if (ref.rendered || ref.section !== undefined) {
        openFile({
          ...file,
          ...(ref.anchor
            ? { anchor: ref.anchor }
            : { find: { text: ref.text, line: ref.startLine } }),
        });
        return;
      }
      openFile({
        ...file,
        startLine: ref.startLine,
        endLine: ref.endLine,
        ...(ref.startColumn !== undefined && ref.endColumn !== undefined
          ? { startColumn: ref.startColumn, endColumn: ref.endColumn }
          : {}),
      });
    },
    [openFile],
  );

  const promptReferenceContext = useMemo(
    () => ({
      canAttach,
      attachReference,
      jumpToReference,
    }),
    [canAttach, attachReference, jumpToReference],
  );

  const handleSend = useCallback(
    (
      text: string,
      steer: boolean,
      attachments?: PromptAttachment[],
      promptReferences?: PromptReference[],
    ) => {
      if (editingItemId) {
        openSessionActions.editPrompt(editingItemId, text, attachments, promptReferences);
      } else {
        openSessionActions.sendPrompt(text, steer, attachments, promptReferences);
      }
    },
    [editingItemId],
  );

  const handleEditPrompt = useCallback(
    (prompt: Extract<TimelineItem, { kind: "user_message" }>) => {
      composerDrafts.startEdit(sessionId, prompt.id, {
        text: prompt.text,
        attachments: prompt.attachments ?? [],
        references: prompt.references ?? [],
      });
      dockRef.current?.expandAndFocus();
    },
    [sessionId, dockRef],
  );
  const handleCancelEdit = useCallback(() => {
    composerDrafts.cancelEdit(sessionId);
    dockRef.current?.focusPrompt();
  }, [sessionId, dockRef]);

  /** Stop the turn and return focus to the prompt, where ↑ recalls the prompt just stopped. */
  const handleCancel = useCallback(() => {
    openSessionActions.cancelPrompt();
    dockRef.current?.focusPrompt();
  }, [dockRef]);
  useEscapeToCancel(session.status === "running", handleCancel);

  return (
    <FileViewerContext value={fileViewerContext}>
      <PromptReferenceContext value={promptReferenceContext}>
        <Timeline
          sessionId={session.id}
          items={session.items}
          unloadedTurns={session.unloadedTurns}
          members={members}
          userName={userName}
          inTeam={members.length > 0}
          isBusy={isBusy}
          onRewind={openSessionActions.rewindPrompt}
          onEditPrompt={handleEditPrompt}
          copiedFrom={session.copiedFrom}
          onOpenSession={onOpenSession}
          earlier={session.earlierConversations}
          reading={reading ?? undefined}
          onRead={setReading}
          canResume={canResumeConversation}
          onResumeConversation={openSessionActions.resumeConversation}
          onDeleteConversations={openSessionActions.deleteConversations}
          reveal={reveal}
          onRevealed={onRevealed}
        />
        <Dock sessionId={session.id} dockRef={dockRef}>
          {({ expanded, expand, minimize }) => (
            <>
              {expanded && <PlanBar plans={session.plans} />}
              <RequestCard
                permissionRequests={session.permissionRequests}
                elicitationRequests={session.elicitationRequests}
                agentName={session.agentName}
                onRespondPermission={openSessionActions.respondPermission}
                onRespondElicitation={openSessionActions.respondElicitation}
              />
              {reading ? (
                <ReadingCard
                  conversation={reading}
                  canResume={canResumeConversation}
                  onResume={() => {
                    setReading(null);
                    openSessionActions.resumeConversation(reading.id);
                  }}
                  onBack={() => setReading(null)}
                />
              ) : resumeCommand ? (
                <ContinueCard
                  failed={session.status === "error"}
                  awaitingAgent={Boolean(session.awaitingAgent)}
                  command={resumeCommand}
                  agentName={session.agentName}
                  displayCwd={session.displayCwd}
                  cwd={session.cwd}
                  launchAgentName={launchAgent?.name}
                  onLaunch={launchAgent ? handleLaunchAgent : undefined}
                />
              ) : (
                <Composer
                  key={draftEditingId ?? "draft"}
                  sessionId={session.id}
                  status={session.status}
                  configOptions={session.configOptions}
                  configDefaults={session.configDefaults}
                  commands={session.availableCommands}
                  members={members}
                  queuedPrompts={session.queuedPrompts}
                  history={session.promptHistory}
                  canSteer={session.features?.canSteer ?? false}
                  acceptedAttachmentTypes={session.features?.acceptedAttachmentTypes ?? EMPTY_TYPES}
                  compact={!expanded}
                  onExpand={expand}
                  onMinimize={minimize}
                  onSend={handleSend}
                  onSteerQueued={openSessionActions.steerQueuedPrompt}
                  onDequeue={openSessionActions.dequeuePrompt}
                  editing={Boolean(editingItemId)}
                  onCancelEdit={handleCancelEdit}
                  onCancel={handleCancel}
                  onSetConfig={openSessionActions.setConfig}
                  onSetDefault={openSessionActions.setConfigDefault}
                />
              )}
            </>
          )}
        </Dock>
      </PromptReferenceContext>
    </FileViewerContext>
  );
}
