/**
 * Asks a model whether the pictures of an animation show what the text of its steps says. One
 * request has each step's text, its picture, and the list of what travelled, which no still shows.
 */
import { type StepFacts, travelText } from "./animation-steps.ts";
import { type AskOptions, askModel, type PromptPart } from "./ask-model.ts";

/** A "no" is always a fault, so that they can be counted. */
export const QUESTIONS = {
  direction:
    "Does everything in the list of what travelled go from the sender to the receiver that the text means? Answer from the list, since the picture cannot show it. Not applicable when nothing travelled, or when the text is not about it.",
  state:
    "Does the picture show the state that the text describes for the end of the step? Not applicable when the text describes nothing that a picture could show.",
  agrees:
    "Is the picture free of anything that contradicts the text, such as another value, another name, or a color or place that says the opposite?",
} as const;
export type Question = keyof typeof QUESTIONS;
export const questions = Object.keys(QUESTIONS) as Question[];

const ANSWERS = ["yes", "no", "not applicable"] as const;
export interface Judgement {
  answer: (typeof ANSWERS)[number];
  reason: string;
}
/** The answers about one step of a request, by its `key` there. */
export type JudgedStep = { key: string } & Record<Question, Judgement>;

/** One picture of a request, with what its text and recording say. */
export interface JudgeStep {
  /** Unlike any other in the request, such as `2`, or `1.2` in the first of several runs. */
  key: string;
  /** Without them, the picture before the first step, which is not judged. */
  facts?: StepFacts;
  chosen: string;
  png: Uint8Array;
  width: number;
  height: number;
}

const SYSTEM =
  "You check whether the pictures of an animation show what its text says. Judge only what you are given, and answer only with the JSON you are asked for.";

/** The request about one animation, in order. */
export function judgeParts(steps: readonly JudgeStep[]): PromptPart[] {
  const keys = steps.flatMap(({ key, facts }) => (facts ? [key] : []));
  const parts: PromptPart[] = [
    {
      text: [
        "Below are the steps of an animation that explains something. Each has its text, the list of what travelled during the step, and the picture at the end of the step. The list has messages and streams of dots; what else moved shows only in the pictures. A message leaves when the next step starts.",
        `Answer these questions about each step:\n${questions.map((id) => `- \`${id}\`: ${QUESTIONS[id]}`).join("\n")}`,
        "Answer `no` only for something that would mislead or puzzle a reader, and not for style. Something that the text leaves out is no fault.",
      ].join("\n\n"),
    },
  ];
  let chosen = "";
  for (const { key, facts, png, ...step } of steps) {
    const isNew = step.chosen !== chosen;
    const shared = facts && isNew ? "\n\nThe steps before this one are the same as above." : "";
    const choice = isNew ? `# With ${step.chosen}${shared}\n\n` : "";
    chosen = step.chosen;
    const travelled = facts?.travelled.map((one) => `- ${travelText(one)}`).join("\n");
    parts.push(
      {
        text: facts
          ? `${choice}## Step ${key}\n\nText: ${facts.text}\n\nTravelled:\n${travelled || "- nothing"}\n\nPicture:`
          : `${choice}## Before the steps\n\nThere is no question about this picture.`,
      },
      { png },
    );
  }
  const example = Object.fromEntries(
    questions.map((id) => [id, { answer: "yes", reason: "one short sentence" }]),
  );
  parts.push({
    text: `Answer with one JSON object and nothing else. \`steps\` has one entry for each of the steps ${keys.join(", ")}, in this order. Each \`answer\` is \`"yes"\`, \`"no"\`, or \`"not applicable"\`:\n\n${JSON.stringify({ steps: [{ step: keys[0], ...example }] })}`,
  });
  return parts;
}

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** The answers about the steps `keys`; throws when any is missing, unknown, or without a reason. */
export function readJudgement(reply: string, keys: readonly string[]): JudgedStep[] {
  const inside = /^\s*```(?:json)?\n([\s\S]*?)\n```\s*$/.exec(reply)?.[1] ?? reply;
  let parsed: unknown;
  try {
    parsed = JSON.parse(inside);
  } catch {
    throw new Error("The answer of the judge is not JSON.");
  }
  const steps = isObject(parsed) ? parsed.steps : undefined;
  if (!Array.isArray(steps)) throw new Error("The answer of the judge has no `steps`.");
  const found = steps.map((step) => (isObject(step) ? String(step.step) : "?"));
  if (found.length !== keys.length || found.some((key, i) => key !== keys[i]))
    throw new Error(
      `The judge answered for the steps ${found.join(", ")}, not ${keys.join(", ")}.`,
    );
  return steps.map((step: Record<string, unknown>, i) => {
    const read = (id: Question): Judgement => {
      const { answer, reason } = isObject(step[id]) ? step[id] : {};
      const known = ANSWERS.find((one) => one === answer);
      if (!known || typeof reason !== "string" || !reason.trim())
        throw new Error(`The judge gave no valid answer to \`${id}\` for step ${keys[i]}.`);
      return { answer: known, reason: reason.replace(/\s+/g, " ").trim() };
    };
    return {
      key: String(keys[i]),
      direction: read("direction"),
      state: read("state"),
      agrees: read("agrees"),
    };
  });
}

export interface JudgeReply {
  /** The answer as it came, also when it is refused. */
  text: string;
  inputTokens: number;
  outputTokens: number;
  costUsd: number;
}

/** Asks `model` once. Fails only when there is no answer; `readJudgement` reads the text. */
export async function askJudge(
  model: string,
  steps: readonly JudgeStep[],
  options: Omit<AskOptions, "system">,
): Promise<JudgeReply> {
  const { text, inputTokens, outputTokens, costUsd } = await askModel(model, judgeParts(steps), {
    ...options,
    system: SYSTEM,
  });
  return { text, inputTokens, outputTokens, costUsd };
}

/** What a picture costs: one token for each 28 by 28 pixels, by Anthropic's documentation. */
export const pictureTokens = ({ width, height }: { width: number; height: number }) =>
  Math.ceil(width / 28) * Math.ceil(height / 28);
