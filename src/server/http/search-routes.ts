/** `GET /api/search`, which finds text in the conversations of every session. */
import type { SearchResponse } from "../../protocol/rest-api.ts";
import type { SessionHub } from "../sessions/session-hub.ts";
import type { Route } from "./request-checks.ts";
import { sendJson } from "./responses.ts";

export function searchRoutes(hub: SessionHub): Route[] {
  return [
    {
      method: "GET",
      pattern: /^\/api\/search$/,
      access: "ui",
      handle: async (_req, res, _params, url) => {
        // Each typed letter drops the request before it.
        const isGone = () => res.destroyed;
        const groups = await hub.search(url.searchParams.get("q") ?? "", isGone);
        if (!isGone()) sendJson(res, 200, { groups } satisfies SearchResponse);
      },
    },
  ];
}
