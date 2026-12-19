/**
 * Where each of an agent's config options is shown, by its ACP `category`: the model and its
 * settings in the composer's model picker, the mode in the mode picker, and everything else in the
 * composer's session settings. Also the choice filtering and labels those controls share.
 */
import type { ConfigOption, ConfigOptionChoice } from "../../protocol/ws-ui.ts";

/** ACP categories that configure the model, shown with it. */
const MODEL_SETTING_CATEGORIES: ReadonlySet<string> = new Set([
  "thought_level",
  "speed",
  "model_config",
]);

export interface ConfigPlacement {
  /** The model selector (category `model`). */
  model?: ConfigOption;
  /** Options that configure the model, such as effort; empty when there is no model selector. */
  modelSettings: ConfigOption[];
  /** The mode selector (category `mode`). */
  mode?: ConfigOption;
  /** Everything else: options with no category or one BotDepot does not know. */
  sessionSettings: ConfigOption[];
}

/** The model selector, also when the agent names it without a category. */
export function isModelOption(opt: ConfigOption): boolean {
  return opt.category === "model" || opt.id === "model" || opt.name.toLowerCase() === "model";
}

/** The mode selector, also when the agent names it without a category. */
export function isModeOption(opt: ConfigOption): boolean {
  return opt.category === "mode" || opt.id === "mode" || opt.name.toLowerCase() === "mode";
}

/** Sort the options into the places they are shown, keeping the agent's order in each. */
export function placeConfigOptions(options: readonly ConfigOption[]): ConfigPlacement {
  const model = options.find(isModelOption);
  const mode = options.find((o) => o !== model && isModeOption(o));
  const modelSettings: ConfigOption[] = [];
  const sessionSettings: ConfigOption[] = [];
  for (const opt of options) {
    if (opt === model || opt === mode) continue;
    if (model && opt.category && MODEL_SETTING_CATEGORIES.has(opt.category)) {
      modelSettings.push(opt);
    } else {
      sessionSettings.push(opt);
    }
  }
  return { model, modelSettings, mode, sessionSettings };
}

/** The name of the option's current choice, or its raw value when the agent does not list it. */
export function currentChoiceName(opt: ConfigOption): string {
  return opt.options.find((c) => c.value === opt.currentValue)?.name ?? opt.currentValue;
}

/** "Name: choice" for each option, for accessible labels and tooltips. */
export function describeSettings(options: readonly ConfigOption[]): string {
  return options.map((o) => `${o.name}: ${currentChoiceName(o)}`).join(", ");
}

/** The choices whose name or value contains every word of `query`, ignoring case. */
export function filterChoices(
  choices: readonly ConfigOptionChoice[],
  query: string,
): ConfigOptionChoice[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (words.length === 0) return [...choices];
  return choices.filter((c) => {
    const text = `${c.name} ${c.value}`.toLowerCase();
    return words.every((w) => text.includes(w));
  });
}

/** Consecutive choices with the same group, in order; ungrouped choices form groups without a name. */
export function groupChoices(
  choices: readonly ConfigOptionChoice[],
): { name?: string; choices: ConfigOptionChoice[] }[] {
  const groups: { name?: string; choices: ConfigOptionChoice[] }[] = [];
  for (const choice of choices) {
    const last = groups.at(-1);
    if (last && last.name === choice.group) last.choices.push(choice);
    else groups.push({ name: choice.group, choices: [choice] });
  }
  return groups;
}

/** Lists longer than this get a search field. */
export const SEARCH_THRESHOLD = 8;

/** Character budget of one segmented control row in a 320px popover, padding counted per segment. */
const SEGMENT_BUDGET = 46;
const SEGMENT_PADDING_CHARS = 4;

/** Whether the choices fit on one row as segments; otherwise they are listed one per line. */
export function fitsSegmented(choices: readonly ConfigOptionChoice[]): boolean {
  const width = choices.reduce((sum, c) => sum + c.name.length + SEGMENT_PADDING_CHARS, 0);
  return choices.length <= 6 && width <= SEGMENT_BUDGET;
}
