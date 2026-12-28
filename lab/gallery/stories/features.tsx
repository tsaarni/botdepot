/** Stories of the app's features in states of their own. The story of the app shows the others. */
import * as stylex from "@stylexjs/stylex";
import type { ToolCallState } from "../../../src/protocol/ws-ui.ts";
import { sizes } from "../../../src/web/base/style/theme.stylex.ts";
import { useOpenSession } from "../../../src/web/data/state/session-store.ts";
import { ConfigPicker } from "../../../src/web/features/composer/config-picker.tsx";
import { ContinueCard } from "../../../src/web/features/dock/continue-card.tsx";
import { ElicitationCard } from "../../../src/web/features/dock/elicitation-card.tsx";
import { PermissionCard } from "../../../src/web/features/dock/permission-card.tsx";
import { PlanBar } from "../../../src/web/features/dock/plan-bar.tsx";
import { TeamMenu } from "../../../src/web/features/sessions/team-menu.tsx";
import { UsagePane } from "../../../src/web/features/sessions/usage-pane.tsx";
import { ToolCard } from "../../../src/web/features/timeline/tool-card.tsx";
import {
  elicitationRequest,
  modelOption,
  OPEN_SESSION,
  permissionRequest,
  plan,
} from "../sample-session.ts";
import { Hold, nothing, Stack, type StoryGroup } from "../story.tsx";

const toolCall: ToolCallState = {
  toolCallId: "tests",
  title: "Run tests",
  kind: "execute",
  status: "completed",
  command: "pnpm test:unit",
  startedAt: 1000,
  completedAt: 4200,
  content: [{ type: "content", content: { type: "text", text: "412 tests passed" } }],
};

export const featureStories: StoryGroup = {
  id: "features",
  title: "App features",
  folders: ["src/web/features"],
  stories: [
    {
      file: "src/web/features/sessions/team-menu.tsx",
      hint: "Add and remove members: a sample server answers.",
      show: () => <TeamMenuSample />,
    },
    {
      file: "src/web/features/composer/config-picker.tsx",
      show: () => (
        <Hold start={modelOption.currentValue}>
          {(currentValue, onChange) => (
            <ConfigPicker
              kind="model"
              uiSpot="model-picker"
              option={{ ...modelOption, currentValue }}
              onSetConfig={(_id, value) => onChange(value)}
            />
          )}
        </Hold>
      ),
    },
    {
      file: "src/web/features/dock/plan-bar.tsx",
      wide: true,
      covers: ["src/web/features/dock/dock-card.tsx"],
      show: () => <PlanBar plans={[plan]} />,
    },
    {
      file: "src/web/features/dock/permission-card.tsx",
      wide: true,
      show: () => (
        <PermissionCard request={permissionRequest} agentName="Claude Agent" onRespond={nothing} />
      ),
    },
    {
      file: "src/web/features/dock/elicitation-card.tsx",
      wide: true,
      show: () => (
        <ElicitationCard
          request={elicitationRequest}
          agentName="Claude Agent"
          onRespond={nothing}
        />
      ),
    },
    {
      file: "src/web/features/dock/continue-card.tsx",
      wide: true,
      show: () => (
        <ContinueCard
          failed={false}
          awaitingAgent={false}
          command="botdepot attach claude"
          agentName="Claude Agent"
          displayCwd="~/work"
          cwd="/home/me/work"
          launchAgentName="Claude Code"
          onLaunch={async () => {}}
        />
      ),
    },
    {
      file: "src/web/features/timeline/tool-card.tsx",
      wide: true,
      show: () => (
        <div {...stylex.props(s.text)}>
          <Stack>
            <ToolCard toolCall={toolCall} />
            <ToolCard
              toolCall={{
                ...toolCall,
                toolCallId: "lint",
                title: "Run lint",
                command: "pnpm verify",
                status: "failed",
              }}
            />
          </Stack>
        </div>
      ),
    },
    {
      file: "src/web/features/sessions/usage-pane.tsx",
      show: () => (
        <UsagePane
          showLimits
          usage={{
            context: { share: 0.5, used: 64_000, size: 128_000 },
            cost: { amount: 0.5, unit: "USD" },
          }}
          quota={{
            updatedAt: Date.UTC(2026, 0, 1, 12),
            pools: [
              {
                id: "plan",
                label: "Plan",
                meters: [
                  { id: "ok", label: "Normal", usedPercent: 40 },
                  { id: "high", label: "From 80%", usedPercent: 80 },
                  { id: "warned", label: "Agent warns", usedPercent: 60, status: "warning" },
                  {
                    id: "over",
                    label: "Exceeded",
                    used: 120,
                    limit: 100,
                    unit: "credits",
                    status: "exceeded",
                  },
                ],
              },
            ],
          }}
        />
      ),
    },
  ],
};

function TeamMenuSample() {
  const { session } = useOpenSession(OPEN_SESSION);
  return session && <TeamMenu session={session} onOpenSession={nothing} />;
}

const s = stylex.create({ text: { maxWidth: sizes.textWidth } });
