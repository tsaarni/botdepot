/** Server-wide Zod-validated configuration registry (loaded from `<configDir>/config.yaml`). */
import { existsSync, readFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { parse as parseYaml } from "yaml";
import { z } from "zod";
import { configDir } from "../shared/paths.ts";

const BASE64URL_TOKEN_RE = /^[A-Za-z0-9_-]{16,128}$/;

export const listenTlsSchema = z
  .object({
    cert: z.string().min(1).optional(),
    key: z.string().min(1).optional(),
  })
  .refine((v) => Boolean(v.cert) === Boolean(v.key), {
    message: "Both listen.tls.cert and listen.tls.key must be specified together",
  });

export const listenConfigSchema = z.object({
  address: z.string().min(1).optional(),
  tls: listenTlsSchema.optional(),
  /** Whether the web UI on the HTTPS listener can launch agents; the loopback UI always can. */
  launch: z.boolean().default(false),
});

/**
 * One `agents.<id>` entry: an agent the web UI can launch. A built-in id (`claude`, `kiro`, `agy`,
 * `pi`) fills in the fields not set; any other id needs `name` and `command`. `env` is set over
 * the server's environment when the agent starts.
 */
export const agentConfigSchema = z
  .object({
    name: z.string().min(1),
    command: z.string().min(1),
    args: z.array(z.string()),
    env: z.record(z.string(), z.string()),
  })
  .partial()
  .strict();

export const authConfigSchema = z.object({
  token: z
    .string()
    .regex(BASE64URL_TOKEN_RE, "auth.token must be a 16-128 character base64url string")
    .optional(),
});

export const appConfigSchema = z.object({
  listen: listenConfigSchema.optional(),
  auth: authConfigSchema.optional(),
  agents: z.record(z.string().regex(/^[a-z0-9][a-z0-9-]*$/), agentConfigSchema).default({}),
  orientation: z
    .object({
      enabled: z.boolean().default(true),
    })
    .default({ enabled: true }),
});

export type ListenTlsConfig = Readonly<z.infer<typeof listenTlsSchema>>;
export type ListenConfig = Readonly<z.infer<typeof listenConfigSchema>>;
export type AuthConfig = Readonly<z.infer<typeof authConfigSchema>>;
export type AgentConfig = Readonly<z.infer<typeof agentConfigSchema>>;
export type AppConfig = Readonly<z.infer<typeof appConfigSchema>>;

export const defaultConfig: AppConfig = appConfigSchema.parse({});

function expandPath(raw: string, baseDir: string): string {
  if (raw === "~") return os.homedir();
  if (raw.startsWith("~/")) return path.join(os.homedir(), raw.slice(2));
  return path.resolve(baseDir, raw);
}

/** Load and validate the active server configuration from `<configDir>/config.yaml` + optional overrides. */
export function loadConfig(
  overrides: Record<string, unknown> = {},
  overrideConfigDir?: string,
): AppConfig {
  const dir = configDir(overrideConfigDir);
  const file = path.join(dir, "config.yaml");
  let fileData: Record<string, unknown> = {};
  if (existsSync(file)) {
    const parsed = parseYaml(readFileSync(file, "utf8")) as unknown;
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      fileData = parsed as Record<string, unknown>;
    }
  }
  const merged = appConfigSchema.parse({ ...fileData, ...overrides });
  const tls = merged.listen?.tls;
  if (!merged.listen || !tls?.cert || !tls?.key) return merged;
  return {
    ...merged,
    listen: {
      ...merged.listen,
      tls: {
        ...tls,
        cert: expandPath(tls.cert, dir),
        key: expandPath(tls.key, dir),
      },
    },
  };
}
