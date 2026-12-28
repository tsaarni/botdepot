/**
 * Asks a model for the review of an exacting layout designer: every detail of a diagram's picture
 * that could be better, and how. The question names no fault that we know of.
 */
import {
  type AskOptions,
  askModel,
  isObject,
  type ModelReply,
  objectIn,
  type PromptPart,
} from "../shared/ask-model.ts";
import type { Place } from "./marks.ts";

const WEIGHTS = ["major", "minor", "detail"] as const;

/** One thing that the designer would correct. */
export interface Note {
  /** The shapes or edges, by their texts. */
  where: string;
  problem: string;
  change: string;
  /** Hurts understanding, is seen by a careful reader, or is seen by a designer. */
  weight: (typeof WEIGHTS)[number];
  /** Where the fault is seen best. Empty when it is about the whole diagram. */
  at: Place[];
}
export interface Review {
  impression: string;
  /** Empty when nothing needs to change. */
  notes: Note[];
}

/** A fault that has the same cause in one or more diagrams. */
export interface Theme {
  title: string;
  /** What a reader sees. */
  seen: string;
  /** What the compiler should do instead, in every diagram. */
  rule: string;
  /** Its notes, the clearest first: the case, and the place of the note in the review. */
  notes: Array<{ case: string; index: number }>;
  /** The finding of `decisions.json` that says it is intended. */
  intended?: string;
}

const SYSTEM =
  "You are an information designer who has laid out technical diagrams for decades, for standards, textbooks, and the best product documentation. Your own work is impeccable, and you are known for seeing every detail that is even slightly off. You review diagrams before they are published, and your notes are exact enough for someone else to carry out.";

const reviewPrompt = (elements: string, closeUps: number) =>
  [
    "Review the layout and drawing of this technical diagram, as you would before it is published under your name.",
    ...(closeUps
      ? [
          `The first picture is the whole diagram. The ${closeUps} pictures after it are close-ups of its parts, enlarged, from left to right and top to bottom, and they overlap. Judge the composition from the whole, and the details from the close-ups. Where a close-up is cut off is not a fault.`,
        ]
      : []),
    "Its content is fixed: the shapes, their texts, what is connected, the colors, and the fonts. So is its notation: a dashed line and an open arrowhead have a meaning of their own. Everything else is yours to judge: where things stand, their sizes, the space between them, how lines run and meet things, and where texts sit.",
    "Work in this order, and leave nothing out:\n1. The composition as a whole.\n2. Each shape, and how it relates to its neighbors.\n3. Each connection, followed from its start to its end.\n4. Each text and what it belongs to.",
    "Report everything that you would correct, however small. Report only what you can see, and never invent a fault to fill the list: a detail that is right needs no note, and a diagram that is right needs none at all. Put notes with the same cause into one.",
    `Answer with one JSON object and nothing else:\n{"impression": "one or two sentences on the whole", "notes": [{"where": "the shapes or connections, by their texts", "problem": "what is off, exactly", "change": "what to do instead, exactly", "weight": "major" | "minor" | "detail", "at": [{"id": "...", "part": "..."}]}]}`,
    '"major" hurts understanding, "minor" is seen by a careful reader, "detail" is seen by a designer. The heaviest come first.',
    `"at" has the one to three places where the fault is seen best, and is empty for one of the whole diagram. The part of a line is "start", "middle", "end", or "label", which is right for each note about its text. The part of a shape or an enclosure is "whole", "top", "right", "bottom", or "left". The ids are:\n${elements}`,
  ].join("\n\n");

/** The request for one diagram: its `elementsOf`, its whole picture, and any close-ups in reading order. */
export const reviewParts = (
  elements: string,
  whole: Uint8Array,
  closeUps: readonly Uint8Array[],
): PromptPart[] => [
  { text: reviewPrompt(elements, closeUps.length) },
  { png: whole },
  ...closeUps.map((png) => ({ png })),
];

const isText = (value: unknown): value is string => typeof value === "string" && value !== "";

function readReview(reply: string): Review {
  const { impression, notes } = objectIn(reply);
  if (!isText(impression) || !Array.isArray(notes))
    throw new Error("The answer of the judge has no impression or no notes.");
  return {
    impression,
    notes: notes.map((note: unknown) => {
      const { where, problem, change, weight, at } = isObject(note) ? note : {};
      const known = WEIGHTS.find((one) => one === weight);
      if (!isText(where) || !isText(problem) || !isText(change) || !known)
        throw new Error("A note of the judge has a part missing.");
      const places = (Array.isArray(at) ? at : []).flatMap((place: unknown) => {
        const { id, part } = isObject(place) ? place : {};
        return isText(id) && isText(part) ? [{ id, part }] : [];
      });
      return { where, problem, change, weight: known, at: places };
    }),
  };
}

/** Asks `model` to review one diagram. Fails when there is no answer, or one that cannot be read. */
export async function askReview(
  model: string,
  parts: readonly PromptPart[],
  options: Omit<AskOptions, "system">,
): Promise<{ review: Review; reply: ModelReply }> {
  const reply = await askModel(model, parts, { ...options, system: SYSTEM });
  return { review: readReview(reply.text), reply };
}

/**
 * Asks `model` which faults of the reviews, by case, have the same cause, and which of them are in
 * `intended`. Fails as `askReview`.
 */
export async function askThemes(
  model: string,
  reviews: ReadonlyMap<string, Review>,
  intended: readonly string[],
  options: Omit<AskOptions, "system">,
): Promise<{ themes: Theme[]; reply: ModelReply }> {
  const refs = new Map<string, { case: string; index: number; note: Note }>(
    [...reviews].flatMap(([id, { notes }]) =>
      notes.map((note, index) => [`${id}#${index + 1}`, { case: id, index, note }] as const),
    ),
  );
  const notes = [...refs].map(([ref, { note }]) => {
    const { where, problem, change, weight } = note;
    return { ref, where, problem, change, weight };
  });
  const prompt = [
    'One program drew all of the diagrams below. It places shapes on a grid that the author gives, chooses sizes and gaps, and routes the lines. You reviewed each picture, and these are your notes. The part of "ref" before the # is the diagram.',
    JSON.stringify(notes),
    "Find the faults that have the same cause in at least two diagrams, and state for each the general rule that the program should follow. A rule must hold for any diagram, and must not name shapes of these. Write plain, short sentences. Order them by how much the pictures would gain.",
    ...(intended.length
      ? [
          `These findings are intended. Give each its own theme, which holds no other fault, and copy its text into "intended". Every other theme has null there.\n${intended.map((one) => `- ${one}`).join("\n")}`,
        ]
      : []),
    'Answer with one JSON object and nothing else:\n{"themes": [{"title": "the fault, in a few words", "seen": "what a reader sees", "rule": "what the program should do", "refs": ["the notes about it, the clearest first"], "intended": null}]}',
  ].join("\n\n");
  const reply = await askModel(model, prompt, { ...options, system: SYSTEM });
  const { themes } = objectIn(reply.text);
  if (!Array.isArray(themes)) throw new Error("The answer of the judge has no themes.");
  return {
    themes: themes.map((theme: unknown) => {
      const { title, seen, rule, refs: named, intended: as } = isObject(theme) ? theme : {};
      if (!isText(title) || !isText(seen) || !isText(rule) || !Array.isArray(named))
        throw new Error("A theme of the judge has a part missing.");
      const about = named.flatMap((ref) => {
        const one = refs.get(String(ref));
        return one ? [{ case: one.case, index: one.index }] : [];
      });
      const known = intended.find((one) => one === as);
      return { title, seen, rule, notes: about, ...(known ? { intended: known } : {}) };
    }),
    reply,
  };
}
