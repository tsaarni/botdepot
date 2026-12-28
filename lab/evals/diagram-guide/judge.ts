/**
 * Asks a model to compare two pictures of the same source, from an earlier compiler and from this
 * one, without saying which is which.
 */
import { type AskOptions, askModel, objectIn } from "../shared/ask-model.ts";

export type Side = "before" | "after";

export interface Verdict {
  winner: Side | "tie";
  /** From 1 to 10. */
  scores: Record<Side, number>;
  defects: Record<Side, string[]>;
  reason: string;
  costUsd: number;
}

const SYSTEM =
  "You compare pictures of technical diagrams as a reader would, and answer only with the JSON you are asked for.";

const promptFor = (brief: string) =>
  `Two diagrams were drawn for the same brief: first picture A, then picture B.

Brief:
${brief}

Judge each picture as a reader would: does it show what the brief asks, is it easy to follow, and does it have defects such as edges crossing each other or running through shapes, overlapping or clipped labels, cramped or lopsided layout, or missing elements. Ignore small differences in colors and fonts.

Answer with only this JSON: {"winner": "A" | "B" | "tie", "scoreA": 1-10, "scoreB": 1-10, "defectsA": ["..."], "defectsB": ["..."], "reason": "one sentence"}`;

/** Which of `pictures` shows the brief better. Fails when there is no answer that can be read. */
export async function askVerdict(
  model: string,
  brief: string,
  pictures: Record<Side, Uint8Array>,
  options: Omit<AskOptions, "system">,
): Promise<Verdict> {
  const [a, b]: [Side, Side] = Math.random() < 0.5 ? ["after", "before"] : ["before", "after"];
  const parts = [
    { text: promptFor(brief) },
    { text: "Picture A:" },
    { png: pictures[a] },
    { text: "Picture B:" },
    { png: pictures[b] },
  ];
  const reply = await askModel(model, parts, { ...options, system: SYSTEM });
  const answer = objectIn(reply.text);
  const winner = { A: a, B: b, tie: "tie" as const }[String(answer.winner)];
  const [scoreA, scoreB] = [Number(answer.scoreA), Number(answer.scoreB)];
  if (!winner || !scoreA || !scoreB) throw new Error("The judge gave no winner or no scores.");
  const listOf = (value: unknown) => (Array.isArray(value) ? value.map(String) : []);
  return {
    winner,
    scores: { [a]: scoreA, [b]: scoreB } as Record<Side, number>,
    defects: { [a]: listOf(answer.defectsA), [b]: listOf(answer.defectsB) } as Record<
      Side,
      string[]
    >,
    reason: String(answer.reason ?? ""),
    costUsd: reply.costUsd,
  };
}
