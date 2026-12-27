/** Asks a model one question through the command line agent that serves it, for the evals. */
import { spawn } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";

interface ClaudeUsage {
  input_tokens?: number;
  output_tokens?: number;
  cache_creation_input_tokens?: number;
  cache_read_input_tokens?: number;
}

/** What `claude -p --output-format json` prints. */
interface ClaudeJsonOutput {
  type?: string;
  result?: string;
  usage?: ClaudeUsage;
  total_cost_usd?: number;
  duration_ms?: number;
  is_error?: boolean;
}

interface AgyJsonOutput {
  status?: string;
  response?: string;
  duration_seconds?: number;
  usage?: {
    input_tokens?: number;
    output_tokens?: number;
    thinking_tokens?: number;
    cache_read_tokens?: number;
  };
}

/** What a model answered, and what it took. */
export interface ModelReply {
  text: string;
  outputTokens: number;
  inputTokens: number;
  /** At list prices, as `claude` reports it; 0 for `agy`, which reports none. */
  costUsd: number;
  durationMs: number;
}

/** Run `agy --output-format json` for `agy:*` or `gemini-*` models. It takes no system prompt. */
async function runAgy(model: string, prompt: string, cwd: string): Promise<ModelReply> {
  const agyModel = model.startsWith("agy:") ? model.slice(4) : model;
  return new Promise((resolve, reject) => {
    const child = spawn(
      "agy",
      ["--output-format", "json", "--model", agyModel, "--disable-slash-commands", "-p", prompt],
      { cwd, stdio: ["ignore", "pipe", "pipe"] },
    );
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (chunk: Buffer) => {
      stdout += chunk.toString("utf8");
    });
    child.stderr.on("data", (chunk: Buffer) => {
      stderr += chunk.toString("utf8");
    });
    child.on("error", reject);
    child.on("close", (code) => {
      if (code !== 0) {
        reject(new Error(`agy exited ${code}: ${stderr.trim() || stdout.trim()}`));
        return;
      }
      let parsed: AgyJsonOutput;
      try {
        parsed = JSON.parse(stdout) as AgyJsonOutput;
      } catch (err) {
        reject(
          new Error(
            `Failed to parse agy JSON output: ${err instanceof Error ? err.message : String(err)}\n${stdout.slice(0, 400)}`,
          ),
        );
        return;
      }
      if (parsed.status && parsed.status !== "SUCCESS") {
        reject(new Error(`agy returned status ${parsed.status}: ${parsed.response ?? "unknown"}`));
        return;
      }
      const usage = parsed.usage ?? {};
      resolve({
        text: parsed.response ?? "",
        outputTokens: usage.output_tokens ?? 0,
        inputTokens: (usage.input_tokens ?? 0) + (usage.cache_read_tokens ?? 0),
        costUsd: 0,
        durationMs: Math.round((parsed.duration_seconds ?? 0) * 1000),
      });
    });
  });
}

/** How a model is asked. */
export interface AskOptions {
  /** An empty directory outside the repository, so that no project instructions are read. */
  cwd: string;
  system: string;
  effort: string;
}

/** A piece of a prompt that has pictures. */
export type PromptPart = { text: string } | { png: Uint8Array };

/**
 * Ask a model once, without tools: through `agy` for `agy:*` and `gemini-*` models, else through
 * `claude`. Both use the login of the user who runs the eval. Fails when the command does, and for
 * pictures through `agy`.
 */
export function askModel(
  model: string,
  prompt: string | readonly PromptPart[],
  options: AskOptions,
): Promise<ModelReply> {
  if (model.startsWith("agy:") || model.startsWith("gemini-")) {
    if (typeof prompt !== "string")
      return Promise.reject(new Error(`"${model}" cannot get pictures. Use a Claude model.`));
    return runAgy(model, prompt, options.cwd);
  }
  return runClaude(model, prompt, options);
}

/** A prompt with pictures as `claude --input-format stream-json` reads it: one message on a line. */
const messageLine = (parts: readonly PromptPart[]) =>
  `${JSON.stringify({
    type: "user",
    message: {
      role: "user",
      content: parts.map((part) =>
        "text" in part
          ? { type: "text", text: part.text }
          : {
              type: "image",
              source: {
                type: "base64",
                media_type: "image/png",
                data: Buffer.from(part.png).toString("base64"),
              },
            },
      ),
    },
  })}\n`;

/** Run `claude -p` with the prompt on stdin. Only its stream format takes pictures. */
async function runClaude(
  model: string,
  prompt: string | readonly PromptPart[],
  { cwd, system, effort }: AskOptions,
): Promise<ModelReply> {
  return new Promise((resolve, reject) => {
    const child = spawn(
      "claude",
      [
        "-p",
        ...(typeof prompt === "string"
          ? ["--output-format", "json"]
          : ["--input-format", "stream-json", "--output-format", "stream-json", "--verbose"]),
        "--model",
        model,
        "--effort",
        effort,
        "--tools",
        "",
        // Without the instructions, skills, and plugins of the user who runs the eval.
        "--safe-mode",
        "--strict-mcp-config",
        "--system-prompt",
        system,
        "--no-session-persistence",
        "--max-turns",
        "1",
      ],
      { cwd, stdio: ["pipe", "pipe", "pipe"] },
    );
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (chunk: Buffer) => {
      stdout += chunk.toString("utf8");
    });
    child.stderr.on("data", (chunk: Buffer) => {
      stderr += chunk.toString("utf8");
    });
    child.on("error", reject);
    child.on("close", (code) => {
      if (code !== 0) {
        reject(new Error(`claude exited ${code}: ${stderr.trim() || stdout.trim()}`));
        return;
      }
      let parsed: ClaudeJsonOutput;
      try {
        // A stream has the result as one of its lines.
        const lines =
          typeof prompt === "string" ? [stdout] : stdout.split("\n").filter((line) => line.trim());
        const all = lines.map((line) => JSON.parse(line) as ClaudeJsonOutput);
        const result = all.find(({ type }) => type === "result");
        if (!result) throw new Error("there is no result in it");
        parsed = result;
      } catch (err) {
        reject(
          new Error(
            `Failed to parse claude JSON output: ${err instanceof Error ? err.message : String(err)}\n${stdout.slice(0, 400)}`,
          ),
        );
        return;
      }
      if (parsed.is_error) {
        reject(new Error(`claude returned error: ${parsed.result ?? "unknown"}`));
        return;
      }
      const usage = parsed.usage ?? {};
      resolve({
        text: parsed.result ?? "",
        outputTokens: usage.output_tokens ?? 0,
        inputTokens:
          (usage.input_tokens ?? 0) +
          (usage.cache_creation_input_tokens ?? 0) +
          (usage.cache_read_input_tokens ?? 0),
        costUsd: parsed.total_cost_usd ?? 0,
        durationMs: parsed.duration_ms ?? 0,
      });
    });
    child.stdin.write(typeof prompt === "string" ? prompt : messageLine(prompt));
    child.stdin.end();
  });
}

/** Runs `use` with an empty directory outside the repository, so that an agent finds no instructions of this project. */
export async function withEmptyDir<T>(use: (cwd: string) => Promise<T>): Promise<T> {
  const cwd = mkdtempSync(path.join(os.tmpdir(), "botdepot-eval-"));
  try {
    return await use(cwd);
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
}

export const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** The JSON object in a model's answer, also with text around it. Fails when there is none. */
export function objectIn(answer: string): Record<string, unknown> {
  const parsed: unknown = JSON.parse(/\{[\s\S]*\}/.exec(answer)?.[0] ?? "null");
  if (!isObject(parsed)) throw new Error("The answer is not a JSON object.");
  return parsed;
}
