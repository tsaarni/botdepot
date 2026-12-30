/** Registry of highlightable UI chrome landmarks for `#ui:<spot>` links in assistant replies. */

/** Prefix used in Markdown links to highlight a UI landmark (e.g. `[the Dock](#ui:dock)`). */
const UI_SPOT_PREFIX = "#ui:";

interface UiSpotMeta {
  /** Short human-readable label for the landmark. */
  label: string;
  /** Fallback spot to outline when this landmark is currently collapsed or unmounted. */
  fallback?: string;
  /** True when this spot is in the Dock, so revealing it expands the Dock. */
  keepsDock?: boolean;
  /** True when this spot is inside the top-bar More menu, so revealing it opens the menu. */
  opensMenu?: boolean;
}

/** All valid UI spot IDs and their metadata. */
export const UI_SPOTS = {
  "top-bar": { label: "Top bar" },
  "sessions-toggle": { label: "Sessions drawer button" },
  "brand-button": { label: "BotDepot home button" },
  "session-title": { label: "Session title" },
  "attention-pill": { label: "Attention pill", fallback: "sessions-toggle" },
  "team-chat": { label: "Team menu", fallback: "session-action" },
  "cost-chip": { label: "Cost indicator", fallback: "top-bar" },
  "context-gauge": { label: "Context window and usage", fallback: "top-bar" },
  "search-button": { label: "Search button", fallback: "top-bar" },
  "files-button": { label: "Files button", fallback: "top-bar" },
  "steps-toggle": { label: "Tool steps toggle" },
  "session-action": { label: "More menu" },
  "export-markdown": { label: "Export Markdown", fallback: "session-action", opensMenu: true },
  "add-to-team": { label: "Add to team", fallback: "session-action", opensMenu: true },
  "settings-button": { label: "Settings", fallback: "session-action", opensMenu: true },
  "about-button": { label: "About BotDepot", fallback: "session-action", opensMenu: true },
  "session-terminate": {
    label: "Terminate agent or Delete session",
    fallback: "session-action",
    opensMenu: true,
  },
  "sessions-drawer": { label: "Sessions drawer", fallback: "sessions-toggle" },
  timeline: { label: "Conversation timeline" },
  "earlier-conversations": { label: "Conversation switcher", fallback: "timeline" },
  "earlier-turns": { label: "Load earlier turns", fallback: "timeline" },
  "turn-rail": { label: "Turn rail" },
  dock: { label: "Dock", keepsDock: true },
  composer: { label: "Composer", fallback: "dock", keepsDock: true },
  "model-picker": { label: "Model picker", fallback: "dock", keepsDock: true },
  "mode-picker": { label: "Mode picker", fallback: "dock", keepsDock: true },
  "session-settings": { label: "Session settings button", fallback: "dock", keepsDock: true },
  "plan-bar": { label: "Plan bar", fallback: "dock", keepsDock: true },
  "request-card": { label: "Request card", fallback: "dock" },
  "file-viewer": { label: "File viewer" },
} as const satisfies Record<string, UiSpotMeta>;

export type UiSpotId = keyof typeof UI_SPOTS;

const SPOT_KEYS = new Set<string>(Object.keys(UI_SPOTS));

/** Type guard for valid UI spot IDs. */
export function isUiSpot(id: string): id is UiSpotId {
  return SPOT_KEYS.has(id);
}

/** Parse a `#ui:<spot>` href into a valid `UiSpotId`, or `null` if it is not a known UI spot. */
export function parseUiSpotHref(href: string | undefined): UiSpotId | null {
  if (!href) return null;
  const trimmed = href.trim();
  if (!trimmed.toLowerCase().startsWith(UI_SPOT_PREFIX)) return null;
  const raw = trimmed.slice(UI_SPOT_PREFIX.length).trim().toLowerCase();
  return isUiSpot(raw) ? raw : null;
}

/** Extract all raw `#ui:<id>` targets referenced in Markdown links (for validation tests). */
export function extractUiSpotLinks(markdown: string): string[] {
  const targets: string[] = [];
  const pattern = /\]\(#ui:([^)\s]+)\)/gi;
  let match: RegExpExecArray | null = pattern.exec(markdown);
  while (match !== null) {
    targets.push(match[1].toLowerCase());
    match = pattern.exec(markdown);
  }
  return targets;
}
