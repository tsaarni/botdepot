/** `useAppRoute`, where the app is, home, a session, or the settings page, kept in the URL path. */
import { useCallback, useEffect, useRef, useState } from "react";

/** Home (`/`), a session (`/s/<id>`), or the settings page (`/settings`). */
export type AppRoute = "home" | "settings" | { sessionId: string };

const SETTINGS_PATH = "/settings";

function routePath(route: AppRoute): string {
  if (route === "home") return "/";
  if (route === "settings") return SETTINGS_PATH;
  return `/s/${route.sessionId}`;
}

function routeFromLocation(): AppRoute {
  const path = window.location.pathname;
  if (path === SETTINGS_PATH) return "settings";
  const match = /^\/s\/([^/]+)/.exec(path);
  return match ? { sessionId: match[1] } : "home";
}

/**
 * The route the URL names. `go` moves to another one and adds a history entry, or with `replace`
 * changes the current entry, as when the open session is deleted. The browser's Back and Forward
 * change the route too, and then call `onPopState`.
 */
export function useAppRoute(onPopState: () => void) {
  const [route, setRoute] = useState(routeFromLocation);
  const onPopStateRef = useRef(onPopState);
  onPopStateRef.current = onPopState;

  useEffect(() => {
    const pop = () => {
      setRoute(routeFromLocation());
      onPopStateRef.current();
    };
    window.addEventListener("popstate", pop);
    return () => window.removeEventListener("popstate", pop);
  }, []);

  const go = useCallback((next: AppRoute, { replace = false }: { replace?: boolean } = {}) => {
    setRoute(next);
    const path = routePath(next);
    if (window.location.pathname === path) return;
    if (replace) window.history.replaceState({}, "", path);
    else window.history.pushState({}, "", path);
  }, []);

  return {
    /** The session the URL opens; null at home and on the settings page. */
    selectedId: typeof route === "object" ? route.sessionId : null,
    settingsOpen: route === "settings",
    go,
  };
}
