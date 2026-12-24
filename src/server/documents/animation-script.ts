/** Reads an animation's script without running it: its syntax errors and the icons it names. */
import vm from "node:vm";
import type { ArtifactDiagnostic } from "../../protocol/ws-ui.ts";
import { lucideIcons } from "./lucide-icons.ts";

/** What a script finds defined, besides the calls that take a function. */
export const CALLS =
  "center bounds along icon box token text dot shape row column grid code pointer note brace send move put take swap replace connect cut show hide tone spotlight pulse shake flow spin blink rest focus zoom wait";
/** All that a script can call. */
export const API = [
  "step",
  "option",
  "together",
  "inOrder",
  "stagger",
  "set",
  "animate",
  ...CALLS.split(" "),
];

/** What a script may expect but does not find, and what to write instead. */
export const NOT_THERE: Record<string, string> = {
  circle: "Write `dot()`.",
  draw: "Write `shape()`.",
  el: "Every call takes the id itself.",
  width: "The figure fits what is on the stage, so place things with `below` or `rightOf`.",
  height: "The figure fits what is on the stage, so place things with `below` or `rightOf`.",
};

/**
 * The call that runs `script` as the body of a function that gets the API. The script starts on the second line. It is in a function of its own, so that it can
 * name a variable `row` or `text`.
 */
export const wrapScript = (script: string): string =>
  `runAnimation(function ({ ${API.join(", ")} }) { (function () {\n${script}\n})(); })`;

/** The script's syntax error, if it has one. The script is only parsed here. */
export function checkAnimationScript(script: string): ArtifactDiagnostic[] {
  try {
    new vm.Script(wrapScript(script), { filename: "animation.js" });
    return [];
  } catch (err) {
    const { message, stack } = err as Error;
    const line = Number(/animation\.js:(\d+)/.exec(stack ?? "")?.[1]) - 1;
    return [scriptError(`${message}.`, line)];
  }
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
