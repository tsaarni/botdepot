/** The `/ws/agent` handshake, by which `botdepot attach` starts, continues, or resumes a session. */
import type { WebSocket } from "ws";
import type {
  AttachedResponse,
  AttachRequest,
  ReadyNotification,
  ResumedResponse,
  ResumeRequest,
} from "../../protocol/ws-agent.ts";
import type { SessionHub } from "../sessions/session-hub.ts";
import { parseJsonObject } from "./requests.ts";

/** Serve a new agent socket. `baseUrl` starts the session link the CLI prints. */
export function serveAgentSocket(ws: WebSocket, hub: SessionHub, baseUrl: string): void {
  ws.once("message", (raw) => {
    const hello = parseJsonObject(raw.toString("utf8")) as
      | AttachRequest
      | ResumeRequest
      | undefined;
    if (!hello) ws.close(1008, "Invalid attach JSON");
    else if (hello.type === "resume") resume(ws, hub, hello);
    else if (hello.type === "attach") attach(ws, hub, hello, baseUrl);
    else ws.close(1008, "Expected attach or resume handshake");
  });
}

function resume(ws: WebSocket, hub: SessionHub, hello: ResumeRequest): void {
  const session = hub.get(hello.sessionId);
  if (!session?.canResume()) {
    ws.close(4404, "Session not resumable");
    return;
  }
  const lastReceivedSeq = session.resumeTransport(ws, hello.lastReceivedSeq ?? 0);
  const reply: ResumedResponse = { type: "resumed", sessionId: hello.sessionId, lastReceivedSeq };
  ws.send(JSON.stringify(reply));
}

function attach(ws: WebSocket, hub: SessionHub, hello: AttachRequest, baseUrl: string): void {
  const attached = hub.attach(hello);
  if ("error" in attached) {
    ws.close(4409, attached.error);
    return;
  }
  const { session } = attached;
  const reply: AttachedResponse = {
    type: "attached",
    sessionId: session.id,
    url: `${baseUrl}/s/${session.id}`,
  };
  ws.send(JSON.stringify(reply));

  // Wait for `{ type: "ready" }` so the CLI launcher has spawned the agent and wired pipes.
  ws.once("message", (raw) => {
    const msg = parseJsonObject(raw.toString("utf8")) as ReadyNotification | undefined;
    if (!msg) ws.close(1008, "Invalid ready handshake");
    else if (msg.type !== "ready") ws.close(1008, "Expected ready handshake");
    else void session.attachAndStart(ws, Boolean(hello.resumable));
  });
}
