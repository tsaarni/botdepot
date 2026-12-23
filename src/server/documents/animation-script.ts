/** Reads an animation's script without running it: its syntax errors and the icons it names. */
import vm from "node:vm";
import type { ArtifactDiagnostic } from "../../protocol/ws-ui.ts";
import { lucideIcons } from "./lucide-icons.ts";

/** The script's syntax error, if it has one. The script is only parsed: the server never runs it. */
export function checkAnimationScript(script: string): ArtifactDiagnostic[] {
  try {
    // As the frame wraps it, so `await` works at the top.
    new vm.Script(`(async function () {\n${script}\n})`, { filename: "animation.js" });
    return [];
  } catch (err) {
    const line = Number(/animation\.js:(\d+)/.exec((err as Error).stack ?? "")?.[1]) - 1;
    const at = line > 0 ? `Line ${line} of the script: ` : "";
    return [
      { severity: "error", code: "ANIMATION_SCRIPT", message: `${at}${(err as Error).message}.` },
    ];
  }
}

/** The Lucide bodies of the icons that `icon("name")` calls in the script name, and those unknown. */
export function animationIcons(script: string): {
  icons: Record<string, string>;
  diagnostics: ArtifactDiagnostic[];
} {
  const icons: Record<string, string> = {};
  const diagnostics: ArtifactDiagnostic[] = [];
  const names = [...script.matchAll(/\bicon\(\s*["'`]([^"'`$]+)["'`]/g)].map((m) => m[1]);
  for (const name of new Set(names)) {
    const body = lucideIcons().body(name);
    if (body) icons[name] = body;
    else
      diagnostics.push({
        severity: "error",
        code: "ICON",
        message: `There is no Lucide icon "${name}".`,
      });
  }
  return { icons, diagnostics };
}
