/** Reads an animation's script without running it: its syntax errors and the icons it names. */
import vm from "node:vm";
import type { ArtifactDiagnostic } from "../../protocol/ws-ui.ts";
import { lucideIcons } from "./lucide-icons.ts";

/** What a script finds defined, as `http/animation-frame/frame.js` passes it. */
const API =
  "stage, width, height, el, center, along, color, gsap, step, option, add, icon, box, token, text, send, move, swap, connect, draw, circle, cut, show, hide, tone, set, pulse, shake, focus";

/**
 * The call that runs `script` as the body of a function that gets the API, with more arguments
 * from `rest`. The script starts on the second line.
 */
export const wrapScript = (script: string, rest = "", keyword = "function"): string =>
  `runAnimation(${keyword} ({ ${API} }) {\n${script}\n}${rest})`;

/** What is wrong with a script that only parses. */
export interface ScriptCheck {
  diagnostics: ArtifactDiagnostic[];
  /** It waits for something at its top, which only the browser can. */
  isAsync: boolean;
}

/** Finds the script's syntax error, if it has one. The script is only parsed here. */
export function checkAnimationScript(script: string): ScriptCheck {
  const errorOf = (keyword: string): Error | undefined => {
    try {
      new vm.Script(wrapScript(script, "", keyword), { filename: "animation.js" });
      return undefined;
    } catch (err) {
      return err as Error;
    }
  };
  if (!errorOf("function")) return { diagnostics: [], isAsync: false };
  // As the frame wraps it, so `await` works at the top.
  const error = errorOf("async function");
  if (!error) return { diagnostics: [], isAsync: true };
  const line = Number(/animation\.js:(\d+)/.exec(error.stack ?? "")?.[1]) - 1;
  return { diagnostics: [scriptError(`${error.message}.`, line)], isAsync: false };
}

/** An error of the script, on `line` of it when that is known. */
export function scriptError(message: string, line = 0): ArtifactDiagnostic {
  const at = line > 0 ? `Line ${line} of the script: ` : "";
  return { severity: "error", code: "ANIMATION_SCRIPT", message: at + message };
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
