/** Registry of highlightable UI chrome landmarks for `#ui:<spot>` links in assistant replies. */

/** Prefix used in Markdown links to highlight a UI landmark (e.g. `[the Dock](#ui:dock)`). */
export const UI_SPOT_PREFIX = "#ui:";

export interface UiSpotMeta {
  /** Short human-readable label for the landmark. */
  label: string;
  /** Fallback spot to outline when this landmark is currently collapsed or unmounted. */
  fallback?: UiSpotId;
  /** True when this spot is in the Dock, so revealing it expands the Dock. */
  keepsDock?: boolean;
}

/** All valid UI spot IDs and their metadata. */
export const UI_SPOTS = {
  "top-bar": { label: "Top bar" },
  "sessions-toggle": { label: "Sessions drawer button" },
  "brand-button": { label: "BotDepot home button" },
  "session-title": { label: "Session title" },
  "attention-pill": { label: "Attention pill", fallback: "sessions-toggle" },
  "team-chat": { label: "Team chat pill", fallback: "top-bar" },
  "cost-chip": { label: "Cost indicator", fallback: "top-bar" },
  "context-gauge": { label: "Context window gauge", fallback: "top-bar" },
  "steps-toggle": { label: "Tool steps toggle" },
  "session-action": { label: "Quit / Delete session button", fallback: "top-bar" },
  "settings-button": { label: "Settings button" },
  "sessions-drawer": { label: "Sessions drawer", fallback: "sessions-toggle" },
  timeline: { label: "Conversation timeline" },
  "turn-rail": { label: "Turn rail" },
  dock: { label: "Dock", keepsDock: true },
  composer: { label: "Composer", fallback: "dock", keepsDock: true },
  "model-picker": { label: "Model picker", fallback: "dock", keepsDock: true },
  "mode-picker": { label: "Mode picker", fallback: "dock", keepsDock: true },
  "session-settings": { label: "Session settings button", fallback: "dock", keepsDock: true },
  "plan-bar": { label: "Plan bar", fallback: "dock", keepsDock: true },
  "request-card": { label: "Request card", fallback: "dock" },
  "file-viewer": { label: "File viewer" },
} as const satisfies Record<string, { label: string; fallback?: string; keepsDock?: boolean }>;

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
