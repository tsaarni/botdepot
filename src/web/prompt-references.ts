/** Identity of prompt references: two references with the same content are the same reference. */
import type { PromptReference } from "../protocol/ws-ui.ts";

/** A key that is equal for references with the same content. */
export function referenceKey(ref: PromptReference): string {
  switch (ref.kind) {
    case "quote":
      return `quote:${ref.itemId ?? ""}:${ref.text}`;
    case "lines":
      return `lines:${ref.fromSessionId ?? ""}:${ref.path}@${ref.rev ?? ""}:${ref.startLine}:${ref.startColumn ?? ""}-${ref.endLine}:${ref.endColumn ?? ""}`;
    case "diagram":
      return `diagram:${ref.fromSessionId ?? ""}:${ref.diagramId}:${ref.elementId ?? ""}`;
  }
}

/** `first` followed by the references of `second` that `first` does not already hold. */
export function mergeReferences(
  first: readonly PromptReference[],
  second: readonly PromptReference[],
): PromptReference[] {
  const merged = [...first];
  const keys = new Set(first.map(referenceKey));
  for (const ref of second) {
    const key = referenceKey(ref);
    if (keys.has(key)) continue;
    keys.add(key);
    merged.push(ref);
  }
  return merged;
}
