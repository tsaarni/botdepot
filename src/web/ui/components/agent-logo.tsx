/** `AgentLogo`, a known agent's one-color logo, or the generic bot icon for other agents. */
import type { ComponentType, SVGProps } from "react";
import Claude from "~icons/simple-icons/claude";
import Copilot from "~icons/simple-icons/githubcopilot";
import Pi from "~icons/simple-icons/pi";
import { AppIcon } from "../../base/controls/app-icon.tsx";
import { Icon } from "../../base/controls/icon.tsx";

// Antigravity and Kiro are not in simple-icons: their brand marks from the Iconify `logos` set,
// reduced to one `currentColor` fill (Kiro's eyes cut out with `evenodd`).
function Antigravity(props: SVGProps<SVGSVGElement>) {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true" {...props}>
      <path
        fill="currentColor"
        d="M21.751 22.607c1.34 1.005 3.35.335 1.508-1.508C17.73 15.74 18.904 1 12.037 1S6.342 15.74.815 21.1c-2.01 2.009.167 2.511 1.507 1.506c5.192-3.517 4.857-9.714 9.715-9.714s4.522 6.197 9.714 9.715"
      />
    </svg>
  );
}

function Kiro(props: SVGProps<SVGSVGElement>) {
  return (
    <svg viewBox="0 0 256 312" aria-hidden="true" {...props}>
      <path
        fill="currentColor"
        fillRule="evenodd"
        d="M49.375 241.177c-32.186 71.33 36.35 89.215 86.9 47.471c14.854 46.813 70.609 11.894 90.603-24.37c44.07-79.928 26.273-161.466 21.705-178.285c-31.328-114.698-187.91-114.812-214.86.585c-6.294 20.194-6.404 43.162-9.969 67.009c-1.797 12.025-3.064 19.7-7.717 32.348c-2.676 7.272-6.357 13.73-12.14 24.612c-8.982 16.904-5.192 49.53 41.103 32.61v.012z M142.393 135.634c-12.853 0-14.772-15.359-14.772-24.515c0-8.264 1.48-14.83 4.286-18.993c2.467-3.663 5.996-5.52 10.486-5.52s8.342 1.887 11.06 5.61c3.095 4.243 4.73 10.778 4.73 18.903c0 15.352-5.902 24.515-15.788 24.515zm52.875 0c-12.854 0-14.774-15.359-14.774-24.515c0-8.264 1.482-14.83 4.287-18.993c2.467-3.663 5.996-5.52 10.487-5.52s8.34 1.887 11.058 5.61c3.096 4.243 4.733 10.778 4.733 18.903c0 15.352-5.903 24.515-15.79 24.515z"
      />
    </svg>
  );
}

/**
 * Logos by well-known agent name: the name an agent reports in ACP `agentInfo` (see
 * `docs/acp-capabilities-<agent>.md`), its built-in launch name, or its command when it reports none.
 */
const logos = new Map<string, ComponentType<SVGProps<SVGSVGElement>>>([
  ["Claude Agent", Claude],
  ["Claude Code", Claude],
  ["Antigravity ACP Server", Antigravity],
  ["Antigravity", Antigravity],
  ["Copilot", Copilot],
  ["Kiro CLI Agent", Kiro],
  ["Kiro", Kiro],
  ["kiro-cli", Kiro],
  ["pi (OpenMA ACP)", Pi],
  ["Pi", Pi],
]);

/**
 * The logo of the agent named `agent`, or the generic bot icon for an agent not in `logos`.
 * Decorative: always pair it with the agent's name. Size in px, 14 in controls.
 */
export function AgentLogo({ agent, size = 14 }: { agent: string | undefined; size?: number }) {
  const logo = agent ? logos.get(agent) : undefined;
  return logo ? <Icon icon={logo} size={size} /> : <AppIcon name="bot" size={size} />;
}
