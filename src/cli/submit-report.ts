/** The `botdepot submit` result as text for an agent reading its shell output. */
import type { SubmitArtifactResult } from "../protocol/rest-api.ts";

/** The submit result as lines an agent reads in its shell output: status, diagnostics, reference. */
export function submitReport(id: string, result: SubmitArtifactResult): string {
  const lines = [
    result.ok
      ? `Submitted ${result.kind ?? "artifact"} "${id}" revision ${result.rev}.`
      : `Failed artifact "${id}" revision ${result.rev}. Fix the errors and submit again with the same id.`,
  ];
  if (result.diagnostics.length > 0) {
    lines.push("", "diagnostics:");
    for (const d of result.diagnostics) lines.push(`- ${d.severity} ${d.code}: ${d.message}`);
  }
  if (result.ok && result.reference) lines.push("", `Reference: ${result.reference}`);
  return lines.join("\n");
}
