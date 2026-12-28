/**
 * `RequestCard`, the agent's waiting requests in the Dock, one at a time: permissions first, then
 * questions, oldest first, with a pager when more wait. It announces each new request politely and
 * never moves focus into it.
 */

import * as stylex from "@stylexjs/stylex";
import { memo, useState } from "react";
import type {
  ElicitationRequest,
  ElicitationResponse,
  PermissionRequest,
  PermissionScope,
} from "../../../protocol/ws-ui.ts";
import { looks } from "../../base/style/looks.ts";
import { fontSize, theme } from "../../base/style/theme.stylex.ts";
import { IconButton } from "../../ui/icon-button.tsx";
import { ElicitationCard } from "./elicitation-card.tsx";
import { PermissionCard } from "./permission-card.tsx";
import { permissionSummary } from "./permission-summary.ts";

export interface RequestCardProps {
  permissionRequests: PermissionRequest[];
  elicitationRequests: ElicitationRequest[];
  agentName?: string;
  onRespondPermission: (
    requestId: string,
    optionId: string | null,
    scope?: PermissionScope,
  ) => void;
  onRespondElicitation: (requestId: string, response: ElicitationResponse) => void;
}

type WaitingRequest =
  | { kind: "permission"; request: PermissionRequest }
  | { kind: "question"; request: ElicitationRequest };

export const RequestCard = memo(function RequestCard({
  permissionRequests,
  elicitationRequests,
  agentName,
  onRespondPermission,
  onRespondElicitation,
}: RequestCardProps) {
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const waiting: WaitingRequest[] = [
    ...permissionRequests.map((request) => ({ kind: "permission" as const, request })),
    ...elicitationRequests.map((request) => ({ kind: "question" as const, request })),
  ];
  const index = Math.max(
    0,
    waiting.findIndex((w) => w.request.requestId === selectedId),
  );
  const current = waiting[index];
  const announcement = current
    ? `${
        current.kind === "permission"
          ? permissionSummary(current.request, agentName).title
          : current.request.message ||
            (current.request.mode === "form" ? current.request.schema.title : undefined) ||
            "Input requested"
      }, waiting for your answer`
    : "";

  const pager =
    waiting.length > 1 ? (
      <>
        <IconButton
          variant="quiet"
          icon="previous"
          label="Previous request"
          disabled={index === 0}
          onClick={() => setSelectedId(waiting[index - 1].request.requestId)}
        />
        <span {...stylex.props(styles.position)}>
          {index + 1} of {waiting.length}
        </span>
        <IconButton
          variant="quiet"
          icon="next"
          label="Next request"
          disabled={index === waiting.length - 1}
          onClick={() => setSelectedId(waiting[index + 1].request.requestId)}
        />
      </>
    ) : undefined;

  return (
    <>
      <div aria-live="polite" {...stylex.props(looks.srOnly)}>
        {announcement}
      </div>
      {current?.kind === "permission" && (
        <PermissionCard
          key={current.request.requestId}
          request={current.request}
          agentName={agentName}
          pager={pager}
          onRespond={onRespondPermission}
        />
      )}
      {current?.kind === "question" && (
        <ElicitationCard
          key={current.request.requestId}
          request={current.request}
          agentName={agentName}
          pager={pager}
          onRespond={onRespondElicitation}
        />
      )}
    </>
  );
});

const styles = stylex.create({
  position: {
    color: theme.textMuted,
    fontFamily: theme.mono,
    fontSize: fontSize.xs,
    fontVariantNumeric: "tabular-nums",
    whiteSpace: "nowrap",
  },
});
