/** The questions a session's agent has open for the user: permission to run a tool, and input. */
import { randomUUID } from "node:crypto";
import type {
  ElicitationRequest,
  ElicitationResponse,
  PermissionRequest,
  PermissionScope,
  SessionLiveState,
  ToolCallContentItem,
  ToolCallLocation,
  ToolCallState,
} from "../../protocol/ws-ui.ts";
import type {
  AgentElicitationPrompt,
  AgentPermissionPrompt,
  PermissionDecision,
} from "../agent/agent.ts";
import { toolCallTarget } from "../conversation/tool-call-target.ts";
import { PendingRequests } from "./pending-requests.ts";
import type { PermissionPolicy } from "./permission-policy.ts";
import { highlightDiffs, uiContent } from "./tool-diffs.ts";
import { toolApprovalNote } from "./tools.ts";

interface OpenPermission {
  request: PermissionRequest;
  /** The tool call the request is for, with the request's own content and locations if it sent any. */
  toolCallId?: string;
  content?: ToolCallContentItem[];
  locations?: ToolCallLocation[];
}

interface UserRequestsOptions {
  /** Answer permission requests before the user sees them; the first with an answer wins. */
  policies: readonly PermissionPolicy[];
  cwd: string;
  homeDir?: string;
  toolCall: (toolCallId: string) => ToolCallState | undefined;
  /** Sends the open requests to the UI after each change. */
  emitPatch: (patch: Partial<SessionLiveState>) => void;
}

export class UserRequests {
  private readonly options: UserRequestsOptions;
  private readonly openPermissions = new PendingRequests<OpenPermission, PermissionDecision>(
    { outcome: "cancelled" },
    () => this.emitPermissions(),
  );
  private readonly openInputs = new PendingRequests<ElicitationRequest, ElicitationResponse>(
    { action: "cancel" },
    () => this.options.emitPatch({ elicitationRequests: this.inputs() }),
  );

  constructor(options: UserRequestsOptions) {
    this.options = options;
  }

  /** The status a session shows while a request is open; undefined when none is. */
  waitingStatus(): "waiting_permission" | "waiting_input" | undefined {
    if (this.openPermissions.size > 0) return "waiting_permission";
    return this.openInputs.size > 0 ? "waiting_input" : undefined;
  }

  /** The open permission requests, each with what its tool call shows now. */
  permissions(): PermissionRequest[] {
    const { cwd, homeDir, toolCall } = this.options;
    return this.openPermissions.requests().map((p) => {
      const shown = p.toolCallId ? toolCall(p.toolCallId) : undefined;
      const content = p.content ?? shown?.content;
      const locations = p.locations ?? shown?.locations;
      if (!content && !locations) return p.request;
      const target = toolCallTarget(
        { toolCallId: p.toolCallId ?? "", title: "", status: "pending", content, locations },
        cwd,
        homeDir,
      );
      return {
        ...p.request,
        toolCall: {
          ...(content ? { content: uiContent(content) } : {}),
          ...(locations ? { locations } : {}),
          ...(target ? { target } : {}),
        },
      };
    });
  }

  inputs(): ElicitationRequest[] {
    return this.openInputs.requests();
  }

  /** Ask for permission; resolves at once when a policy answers. */
  askPermission(req: AgentPermissionPrompt): Promise<PermissionDecision> {
    for (const policy of this.options.policies) {
      const optionId = policy(req);
      if (optionId !== undefined) return Promise.resolve({ outcome: "selected", optionId });
    }
    const requestId = randomUUID();
    const note = toolApprovalNote(req);
    // The request shows at once, and again when its own diffs are highlighted.
    highlightDiffs(req.content).then(
      (done) => done.length > 0 && this.emitPermissions(),
      () => {},
    );
    return this.openPermissions.add(requestId, {
      request: {
        requestId,
        title: req.title,
        kind: req.kind,
        rawInput: req.rawInput,
        ...(req.command ? { command: req.command } : {}),
        ...(note ? { note } : {}),
        options: req.options,
        ...(req.scopes?.length ? { scopes: req.scopes } : {}),
      },
      toolCallId: req.toolCallId,
      content: req.content,
      locations: req.locations,
    });
  }

  askInput(req: AgentElicitationPrompt): Promise<ElicitationResponse> {
    const requestId = randomUUID();
    return this.openInputs.add(requestId, { ...req, requestId });
  }

  /**
   * Answer a permission request with `optionId`, or cancel it with `null`. `scope` says where an
   * "always" answer is remembered; it is dropped unless the request offered it.
   */
  answerPermission(requestId: string, optionId: string | null, scope?: PermissionScope): void {
    this.openPermissions.answer(requestId, ({ request }) => {
      if (!optionId) return { outcome: "cancelled" };
      const offered = scope && request.scopes?.includes(scope);
      return { outcome: "selected", optionId, ...(offered ? { scope } : {}) };
    });
  }

  answerInput(requestId: string, response: ElicitationResponse): void {
    this.openInputs.answer(requestId, () => response);
  }

  /** The user finished the page of the URL request `elicitationId`, as the agent reports. */
  completeInput(elicitationId: string): void {
    this.openInputs.answerWhere(
      (request) => request.mode === "url" && request.elicitationId === elicitationId,
      { action: "accept" },
    );
  }

  /** Cancel every open request. Returns whether any was open. */
  clear(): boolean {
    const permissions = this.openPermissions.clear();
    const inputs = this.openInputs.clear();
    return permissions || inputs;
  }

  /** A tool call changed: resend the permission requests when one waits on it, so its card updates. */
  toolCallChanged(toolCallId: string): void {
    if (this.openPermissions.requests().some((p) => p.toolCallId === toolCallId)) {
      this.emitPermissions();
    }
  }

  private emitPermissions(): void {
    this.options.emitPatch({ permissionRequests: this.permissions() });
  }
}
