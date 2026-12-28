/** Stories of the views that several features share: code, completion, quoting, and sessions. */
import * as stylex from "@stylexjs/stylex";
import type { HostRevision } from "../../../src/protocol/ws-host.ts";
import { sizes } from "../../../src/web/base/style/theme.stylex.ts";
import { ConfirmPopover, type ConfirmRequest } from "../../../src/web/ui/confirm-popover.tsx";
import { DiffBadge } from "../../../src/web/views/code/diff-badge.tsx";
import { DiffCard } from "../../../src/web/views/code/diff-view.tsx";
import { Excerpt } from "../../../src/web/views/code/excerpt.tsx";
import { MarkNumber } from "../../../src/web/views/code/mark-number.tsx";
import { RevisionBadge } from "../../../src/web/views/code/revision-badge.tsx";
import { SourceView } from "../../../src/web/views/code/source-view.tsx";
import { QuotePill } from "../../../src/web/views/quoting/quote-pill.tsx";
import { ReferenceChips } from "../../../src/web/views/quoting/reference-chips.tsx";
import { AgentLogo } from "../../../src/web/views/session/agent-logo.tsx";
import { AgentPicker } from "../../../src/web/views/session/agent-picker.tsx";
import { PresenceDot } from "../../../src/web/views/session/presence-dot.tsx";
import { SessionActions } from "../../../src/web/views/session/session-actions.tsx";
import { readData } from "../data.ts";
import { agents, sampleSession } from "../sample-session.ts";
import { Hold, nothing, Row, type StoryGroup } from "../story.tsx";

const { code, diff } = readData().samples;

const session = sampleSession({ id: "sample", title: "Sample" });

const revision: HostRevision = {
  rev: "main",
  commit: "368f9290000000000000000000000000000000000",
  shortCommit: "368f929",
  branches: ["main"],
  repository: "/work",
  repositoryPath: "",
};

export const viewStories: StoryGroup = {
  id: "views",
  title: "Shared views",
  folders: [
    "src/web/views/code",
    "src/web/views/completion",
    "src/web/views/quoting",
    "src/web/views/session",
  ],
  stories: [
    {
      file: "src/web/views/session/agent-picker.tsx",
      show: () => (
        <Hold start="claude">
          {(value, onChange) => <AgentPicker agents={agents} agentId={value} onChange={onChange} />}
        </Hold>
      ),
    },
    {
      file: "src/web/views/session/agent-logo.tsx",
      show: () => (
        <Row>
          {["Claude Agent", "Copilot", "Antigravity", "Kiro", "Pi", "other"].map((name) => (
            <AgentLogo key={name} agent={name} size={20} />
          ))}
        </Row>
      ),
    },
    {
      file: "src/web/views/session/session-actions.tsx",
      show: () => (
        <Hold<ConfirmRequest | null> start={null}>
          {(request, setRequest) => (
            <>
              <SessionActions
                session={session}
                budget={4}
                launchAgents={agents}
                onCopy={nothing}
                onContinue={async () => {}}
                onTerminate={nothing}
                onDelete={nothing}
                onConfirm={setRequest}
              />
              {request && <ConfirmPopover request={request} onClose={() => setRequest(null)} />}
            </>
          )}
        </Hold>
      ),
    },
    {
      file: "src/web/views/session/presence-dot.tsx",
      show: () => (
        <Row>
          {(["idle", "running", "waiting_permission", "disconnected", "ended"] as const).map(
            (status) => (
              <span key={status}>
                <PresenceDot status={status} /> {status}
              </span>
            ),
          )}
        </Row>
      ),
    },
    {
      file: "src/web/views/quoting/reference-chips.tsx",
      show: () => (
        <ReferenceChips
          onRemove={nothing}
          references={[
            { kind: "quote", text: "a quoted reply", source: "reply" },
            { kind: "diagram", diagramId: "layers", elementId: "ui", label: "ui" },
          ]}
        />
      ),
    },
    {
      file: "src/web/views/quoting/quote-pill.tsx",
      show: () => (
        <div {...stylex.props(s.pill)}>
          <QuotePill top={36} left={60} onQuote={nothing} />
        </div>
      ),
    },
    {
      file: "src/web/views/code/revision-badge.tsx",
      show: () => <RevisionBadge revision={revision} />,
    },
    {
      file: "src/web/views/code/diff-badge.tsx",
      show: () => (
        <DiffBadge
          diff={{
            spec: "main",
            base: revision,
            mergeBase: false,
            status: "modified",
            additions: 12,
            deletions: 3,
          }}
        />
      ),
    },
    {
      file: "src/web/views/code/mark-number.tsx",
      show: () => (
        <Row>
          <MarkNumber number={1} tone="solid" size="medium" />
          <MarkNumber number={2} kind="bug" tone="solid" size="medium" />
          <MarkNumber number={3} kind="question" tone="solid" size="medium" />
          <MarkNumber number={4} kind="suggestion" tone="solid" size="medium" />
          <MarkNumber number={5} kind="nit" tone="plain" size="medium" />
        </Row>
      ),
    },
    {
      file: "src/web/views/code/diff-view.tsx",
      wide: true,
      show: () => <DiffCard path="package.json" diff={diff} copyText="" />,
    },
    {
      file: "src/web/views/code/source-view.tsx",
      wide: true,
      show: () => (
        <div {...stylex.props(s.scroll)}>
          <SourceView
            lines={code.lines}
            marks={[
              { number: 1, startLine: 18, endLine: 20 },
              { number: 2, kind: "bug", startLine: 24, endLine: 24 },
            ]}
          />
        </div>
      ),
    },
    {
      file: "src/web/views/code/excerpt.tsx",
      wide: true,
      show: () => (
        <Excerpt
          path={code.path}
          lines="13-19"
          highlight="15"
          caption="Lines of the Switch control"
          view={{
            kind: "code",
            path: code.path,
            displayPath: code.path,
            language: "tsx",
            totalLines: code.totalLines,
            startLine: 13,
            endLine: 19,
            lines: code.lines.slice(0, 7),
          }}
        />
      ),
    },
  ],
};

const s = stylex.create({
  pill: { position: "relative", height: sizes.control },
  scroll: { overflowX: "auto" },
});
