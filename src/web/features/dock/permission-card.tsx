/** The Dock card that asks the user to answer an agent's permission request. */

import * as stylex from "@stylexjs/stylex";
import { memo, type ReactNode, useCallback } from "react";
import type {
  PermissionOption,
  PermissionRequest,
  PermissionScope,
} from "../../../protocol/ws-ui.ts";
import { Button } from "../../base/controls/button.tsx";
import { Disclosure } from "../../base/controls/disclosure.tsx";
import { KeyHints } from "../../base/controls/key-hints.tsx";
import { SplitButton } from "../../base/controls/split-button.tsx";
import { styled } from "../../base/style/styled.ts";
import {
  fontSize,
  lineHeight,
  radius,
  sizes,
  space,
  theme,
} from "../../base/style/theme.stylex.ts";
import { DiffView } from "../../ui/components/diff-view.tsx";
import { formatPayload } from "../../ui/components/tool-card.tsx";
import { DockCard } from "./dock-card.tsx";
import { permissionSummary } from "./permission-summary.ts";
import { useRequestKeys } from "./use-request-keys.ts";

export interface PermissionCardProps {
  request: PermissionRequest;
  agentName?: string;
  /** The pager shown when more requests wait. */
  pager?: ReactNode;
  /** `scope` is set for an "always" answer when the request offers scopes. */
  onRespond: (requestId: string, optionId: string | null, scope?: PermissionScope) => void;
}

/** How the scope menu names each place an "always" answer is remembered. */
const SCOPE_LABELS: Record<PermissionScope, string> = {
  session: "This session",
  workspace: "This workspace",
  user: "All workspaces",
};

/**
 * One permission request phrased as a question, with what it would run or change as evidence.
 * Allow once is the primary action (Enter), reject sits apart on the right (Escape).
 */
export const PermissionCard = memo(function PermissionCard({
  request,
  agentName,
  pager,
  onRespond,
}: PermissionCardProps) {
  const { title, subject, context } = permissionSummary(request, agentName);
  const primary = primaryOption(request.options);
  const reject = rejectOption(request.options);
  const others = request.options.filter((o) => o !== primary && o !== reject);
  const scopes = request.scopes ?? [];
  const diffs = (request.toolCall?.content ?? []).flatMap((c) => (c.type === "diff" ? [c] : []));

  const answer = useCallback(
    (opt: PermissionOption | null, scope?: PermissionScope) =>
      onRespond(
        request.requestId,
        opt?.optionId ?? null,
        opt && isAlways(opt) ? (scope ?? scopes[0]) : undefined,
      ),
    [onRespond, request.requestId, scopes],
  );

  useRequestKeys("permission", (action) => {
    if (action.type === "accept" && primary) answer(primary);
    else if (action.type === "dismiss") answer(reject ?? null);
  });

  return (
    <DockCard
      name="permission-card"
      uiSpot="request-card"
      request
      tone="warning"
      icon="permission"
      title={subject ? <TitleWithSubject title={title} subject={subject} /> : title}
      context={context}
      aside={pager}
      actions={
        <>
          {primary && (
            <Button size="small" variant="primary" onClick={() => answer(primary)}>
              {primary.name}
            </Button>
          )}
          {others.map((opt) =>
            isAlways(opt) && scopes.length > 1 ? (
              <SplitButton
                key={opt.optionId}
                onClick={() => answer(opt, scopes[0])}
                menuLabel={`${opt.name}: choose where to remember it`}
                items={scopes.map((s) => ({
                  id: s,
                  label: SCOPE_LABELS[s],
                  onSelect: () => answer(opt, s),
                }))}
              >
                {opt.name}
              </SplitButton>
            ) : (
              <Button key={opt.optionId} size="small" onClick={() => answer(opt)}>
                {opt.name}
              </Button>
            ),
          )}
        </>
      }
      endActions={
        <>
          <KeyHints
            hints={[
              ...(primary ? [["Enter", primary.name.toLowerCase()] as [string, string]] : []),
              ["Esc", (reject?.name ?? "Cancel").toLowerCase()],
            ]}
          />
          <Button size="small" variant="ghost" onClick={() => answer(reject ?? null)}>
            {reject?.name ?? "Cancel"}
          </Button>
        </>
      }
    >
      {request.command ? (
        <div {...stylex.props(styles.command)}>
          <span aria-hidden="true" {...stylex.props(styles.prompt)}>
            $
          </span>
          <code {...stylex.props(styles.commandText)}>{request.command}</code>
        </div>
      ) : (
        diffs.length > 0 && (
          <div {...stylex.props(styles.evidence)}>
            {diffs.map((d, i) => (
              <DiffView
                // biome-ignore lint/suspicious/noArrayIndexKey: one call may hold several diffs of a path.
                key={`${d.path}:${i}`}
                path={d.path}
                oldText={d.oldText}
                newText={d.newText}
              />
            ))}
          </div>
        )
      )}
      {request.note && <p {...styled("permission-note", styles.note)}>{request.note}</p>}
      {request.rawInput !== undefined && (
        <Disclosure variant="inline" summary={<span>Details</span>}>
          <pre {...stylex.props(styles.code)}>{formatPayload(request.rawInput)}</pre>
        </Disclosure>
      )}
    </DockCard>
  );
});

function TitleWithSubject({ title, subject }: { title: string; subject: string }) {
  const at = title.lastIndexOf(subject);
  return (
    <>
      {title.slice(0, at)}
      <code {...stylex.props(styles.subject)}>{subject}</code>
      {title.slice(at + subject.length)}
    </>
  );
}

/** An answer the agent remembers for later requests. */
function isAlways(opt: PermissionOption): boolean {
  return opt.kind === "allow_always" || opt.kind === "reject_always";
}

/** The one option drawn as the primary action: allow once, else the first allowing option. */
function primaryOption(options: PermissionOption[]): PermissionOption | undefined {
  return (
    options.find((opt) => opt.kind === "allow_once") ??
    options.find((opt) => opt.kind?.startsWith("allow"))
  );
}

/** The option Escape answers: reject once, else the first rejecting option. */
function rejectOption(options: PermissionOption[]): PermissionOption | undefined {
  return (
    options.find((opt) => opt.kind === "reject_once") ??
    options.find((opt) => opt.kind?.startsWith("reject"))
  );
}

const styles = stylex.create({
  subject: {
    paddingInline: space.xs,
    borderRadius: radius.sm,
    backgroundColor: theme.surfaceRaised,
    fontFamily: theme.mono,
    fontSize: fontSize.xs,
  },
  command: {
    display: "flex",
    alignItems: "baseline",
    gap: space.sm,
    paddingBlock: space.sm,
    paddingInline: space.md,
    borderWidth: 1,
    borderStyle: "solid",
    borderColor: theme.border,
    borderRadius: radius.md,
    backgroundColor: theme.canvas,
    fontFamily: theme.mono,
    fontSize: fontSize.xs,
    lineHeight: lineHeight.normal,
    maxHeight: sizes.listMaxHeight,
    overflowY: "auto",
  },
  prompt: {
    color: theme.textMuted,
    userSelect: "none",
    flexShrink: 0,
  },
  commandText: {
    color: theme.text,
    whiteSpace: "pre-wrap",
    wordBreak: "break-word",
  },
  note: {
    marginBlock: 0,
    color: theme.textBody,
    fontSize: fontSize.sm,
    lineHeight: lineHeight.normal,
  },
  evidence: {
    display: "flex",
    flexDirection: "column",
    gap: space.sm,
    maxHeight: sizes.listMaxHeight,
    overflowY: "auto",
  },
  code: {
    margin: 0,
    maxHeight: sizes.listMaxHeight,
    overflow: "auto",
    paddingBlock: space.sm,
    paddingInline: space.md,
    borderWidth: 1,
    borderStyle: "solid",
    borderColor: theme.border,
    borderRadius: radius.md,
    backgroundColor: theme.canvas,
    color: theme.textBody,
    fontFamily: theme.mono,
    fontSize: fontSize.xs,
    lineHeight: lineHeight.normal,
  },
});
