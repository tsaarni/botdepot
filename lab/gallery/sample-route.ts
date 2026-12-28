/**
 * Takes the place of `src/web/app/use-app-route.ts` in the lab's pages: a file has no address of
 * its own for each session, so the route is only state. It starts at the open sample session.
 */
import { useCallback, useState } from "react";
import type { useAppRoute as useRealRoute } from "../../src/web/app/use-app-route.ts";
import { OPEN_SESSION } from "./sample-session.ts";

type RealRoute = ReturnType<typeof useRealRoute>;

export const useAppRoute: typeof useRealRoute = () => {
  const [route, setRoute] = useState<Parameters<RealRoute["go"]>[0]>({ sessionId: OPEN_SESSION });
  return {
    selectedId: typeof route === "object" ? route.sessionId : null,
    settingsOpen: route === "settings",
    go: useCallback((next) => setRoute(next), []),
  };
};
