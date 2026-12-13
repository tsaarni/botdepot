/** Unified server-side registry of agent-facing BotDepot tools shared by MCP and `/api/tools`. */
import { z } from "zod";
import type { ToolDescriptor } from "../protocol/rest-api.ts";
import type { SourceArtifactKind } from "../protocol/ws-ui.ts";
import type { AgentPermissionPrompt } from "./agent-adapter.ts";
import type { SubmitArtifactResult } from "./artifacts.ts";
import { getGuide, listGuides, type ManualRuntimeContext } from "./guides.ts";
import { pictureWidth } from "./picture-file.ts";
import type { PictureTheme } from "./theme-values.ts";

export interface ToolSessionTarget {
  id: string;
  submitSource(
    kind: SourceArtifactKind,
    id: string,
    source: string,
    caption?: string,
  ): Promise<SubmitArtifactResult>;
  submitFile(id: string, path: string, caption?: string): Promise<SubmitArtifactResult>;
  savePicture(
    id: string,
    path: string,
    theme: PictureTheme,
    width?: number,
  ): Promise<{ ok: boolean; text: string }>;
}

export interface ToolContext {
  /** Caller's session resolved from `X-Botdepot-Session` (may be undefined for sessionless calls). */
  session?: ToolSessionTarget;
  /** Live runtime context appended to the `manual` guide. */
  manualContext?: ManualRuntimeContext;
  /** Cross-session messaging handler backed by `Guests`. */
  sendMessage?: (input: {
    to: string;
    message: string;
    session_id?: string;
  }) => Promise<ToolResult> | ToolResult;
}

export interface ToolResult {
  text: string;
  isError?: boolean;
}

export interface ToolDefinition<
  Shape extends Record<string, z.ZodType> = Record<string, z.ZodType>,
> {
  name: string;
  title: string;
  description: string;
  /** Auto-approve MCP permission prompts for this tool without asking the user. */
  autoApprove: boolean;
  /** Zod raw shape passed to `McpServer.registerTool` and wrapped in `z.object()` for HTTP. */
  inputSchema: Shape;
  execute(ctx: ToolContext, input: z.infer<z.ZodObject<Shape>>): Promise<ToolResult> | ToolResult;
}

function defineTool<Shape extends Record<string, z.ZodType>>(
  tool: ToolDefinition<Shape>,
): ToolDefinition {
  return tool as unknown as ToolDefinition;
}

const NO_SESSION_RESULT: ToolResult = {
  isError: true,
  text: "Missing or unknown BotDepot session.",
};

const idSchema = z
  .string()
  .min(1)
  .describe(
    "Short kebab-case identifier, unique in the session (e.g. 'request-flow'). Reusing an id updates that artifact in every reply that shows it.",
  );

const captionSchema = z
  .string()
  .optional()
  .describe("Optional short caption shown below the artifact.");

/** Format an artifact submission result as concise plain text: status, diagnostics, reference. */
export function formatSubmitReport(id: string, result: SubmitArtifactResult): ToolResult {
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
  return {
    text: lines.join("\n"),
    ...(result.ok ? {} : { isError: true }),
  };
}

/** All built-in agent-facing BotDepot tools, in registration order. */
export const BOTDEPOT_TOOLS: readonly ToolDefinition[] = [
  defineTool({
    name: "get_guide",
    title: "Get BotDepot Guide",
    description:
      "Fetch concise syntax and formatting guides for BotDepot features (e.g. pass topic='diagram' before drawing a diagram, or omit topic to list available topics).",
    autoApprove: true,
    inputSchema: {
      topic: z
        .string()
        .optional()
        .describe("Guide topic name (e.g. 'diagram', 'mdx'). Omit to list available topics."),
    },
    execute(ctx, { topic }) {
      const normalized = topic?.trim() ?? "";
      if (!normalized) {
        const lines = listGuides().map((g) => `- ${g.topic} — ${g.title}: ${g.summary}`);
        return { text: lines.join("\n") };
      }
      const guide = getGuide(normalized, ctx.manualContext);
      if (!guide) {
        const available = listGuides()
          .map((g) => g.topic)
          .join(", ");
        return {
          isError: true,
          text: `Unknown guide topic "${normalized}". Available topics: ${available}`,
        };
      }
      return { text: guide.content };
    },
  }),

  defineTool({
    name: "submit_artifact_source",
    title: "Submit Artifact Source",
    description:
      "Submit or update an artifact that the server compiles from source text. Kind 'diagram' takes a `(d) => { ... }` draw function: read guide 'diagram' first. On success, put the returned Reference on its own line in your reply; for a diagram it can take `<Step>` children. On error or warnings, fix the diagnostics and resubmit with the same id.",
    autoApprove: true,
    inputSchema: {
      id: idSchema,
      kind: z.enum(["diagram"]).describe("What the source is."),
      source: z.string().describe("The source text, such as a diagram's draw function."),
      caption: captionSchema,
    },
    async execute(ctx, { id, kind, source, caption }) {
      if (!ctx.session) return NO_SESSION_RESULT;
      const trimmedId = id.trim();
      return formatSubmitReport(
        trimmedId,
        await ctx.session.submitSource(kind, trimmedId, source, caption),
      );
    },
  }),

  defineTool({
    name: "submit_artifact_file",
    title: "Submit Artifact File",
    description:
      "Submit or update an artifact from a file in the workspace, such as a screenshot, video, audio, PDF, single-file HTML mockup, or `.mdx` document. The server stores a copy and detects its kind from the content. On success, put the returned Reference on its own line in your reply.",
    autoApprove: true,
    inputSchema: {
      id: idSchema,
      path: z
        .string()
        .min(1)
        .describe("File path, relative to the session's directory or absolute. At most 10 MB."),
      caption: captionSchema,
    },
    async execute(ctx, { id, path, caption }) {
      if (!ctx.session) return NO_SESSION_RESULT;
      const trimmedId = id.trim();
      const result = await ctx.session.submitFile(trimmedId, path, caption);
      return formatSubmitReport(trimmedId, result);
    },
  }),

  defineTool({
    name: "save_picture",
    title: "Save Picture",
    description:
      "Save a submitted diagram as an SVG or PNG file, such as for a repository README. The path's extension picks the format: SVG is sharp and small, PNG suits tools that need a bitmap. Asks the user before writing.",
    autoApprove: false,
    inputSchema: {
      id: z.string().min(1).describe("Id of a diagram submitted in this session."),
      path: z
        .string()
        .min(1)
        .describe(
          "Output file ending in .svg or .png, relative to the session's directory or absolute. Parent directories are created and an existing file is replaced.",
        ),
      theme: z
        .enum(["light", "dark"])
        .optional()
        .describe("Theme the diagram is painted in. Default: light."),
      width: z.coerce
        .number()
        .int()
        .min(pictureWidth.min)
        .max(pictureWidth.max)
        .optional()
        .describe(
          `Width in pixels (${pictureWidth.min}-${pictureWidth.max}); the height follows. Default: the diagram's natural size for SVG, twice it for PNG.`,
        ),
    },
    async execute(ctx, { id, path, theme, width }) {
      if (!ctx.session) return NO_SESSION_RESULT;
      const result = await ctx.session.savePicture(id.trim(), path.trim(), theme ?? "light", width);
      return { text: result.text, ...(result.ok ? {} : { isError: true }) };
    },
  }),

  defineTool({
    name: "send_message",
    title: "Send Message",
    description:
      "Send a message to a linked agent or to the user of a session that invited this one. Use to='@name' to message and wake a linked agent, or to='user' to post for that user without waking its agent.",
    autoApprove: true,
    inputSchema: {
      to: z.string().min(1).describe("Recipient: 'user', or a linked agent's '@name'."),
      message: z.string().min(1).describe("Markdown or MDX message body."),
      session_id: z
        .string()
        .optional()
        .describe(
          "With to='user': the id of the session whose user to post to. Needed when several sessions invited this one.",
        ),
    },
    execute(ctx, input) {
      if (!ctx.session) return NO_SESSION_RESULT;
      if (!ctx.sendMessage) {
        return { isError: true, text: "Group messaging is not available for this session." };
      }
      return ctx.sendMessage(input);
    },
  }),
];

/** Look up a registered tool by exact name. */
export function findTool(name: string): ToolDefinition | undefined {
  return BOTDEPOT_TOOLS.find((t) => t.name === name);
}

/** Derive lightweight metadata for `GET /api/tools` and `botdepot tool --help`. */
export function describeTools(): ToolDescriptor[] {
  return BOTDEPOT_TOOLS.map((tool) => ({
    name: tool.name,
    title: tool.title,
    description: tool.description,
    params: Object.entries(tool.inputSchema).map(([name, schema]) => {
      const inner = schema instanceof z.ZodOptional ? schema.unwrap() : schema;
      const enumValues = inner instanceof z.ZodEnum ? inner.options.map(String) : undefined;
      return {
        name,
        required: !schema.isOptional(),
        ...(schema.description ? { description: schema.description } : {}),
        ...(enumValues ? { enum: enumValues } : {}),
      };
    }),
  }));
}

/** Validate `rawInput` against the tool's Zod schema and run it; returns `undefined` if unknown. */
export async function executeTool(
  name: string,
  ctx: ToolContext,
  rawInput: unknown,
): Promise<ToolResult | undefined> {
  const tool = findTool(name);
  if (!tool) return undefined;

  const parsed = z.object(tool.inputSchema).safeParse(rawInput);
  if (!parsed.success) {
    const issues = parsed.error.issues.map((issue) => {
      const field = issue.path.length > 0 ? issue.path.join(".") : "(input)";
      return `- ${field}: ${issue.message}`;
    });
    return {
      isError: true,
      text: `Invalid arguments for ${tool.name}:\n${issues.join("\n")}`,
    };
  }
  return await tool.execute(ctx, parsed.data);
}

const AUTO_APPROVE_TOOL_NAMES = BOTDEPOT_TOOLS.filter((t) => t.autoApprove).map((t) => t.name);

const AUTO_APPROVE_TOOL_RE =
  AUTO_APPROVE_TOOL_NAMES.length > 0
    ? new RegExp(`(?:^|[\\s_:./-])(${AUTO_APPROVE_TOOL_NAMES.join("|")})(?:$|[\\s_:./-])`, "i")
    : null;

/** The name of BotDepot's own MCP server in every agent session. */
export const BOTDEPOT_MCP_SERVER = "botdepot";

/**
 * Whether a permission request runs one of BotDepot's auto-approved tools. A request that names
 * its MCP tool matches by server and tool whatever its kind (agy reports MCP calls as `execute`);
 * otherwise the title must name the tool, and kinds that run commands or change files never match.
 */
export function isAutoApprovedToolRequest(
  req: Pick<AgentPermissionPrompt, "title" | "kind" | "mcpTool">,
): boolean {
  if (req.mcpTool) {
    return (
      req.mcpTool.server === BOTDEPOT_MCP_SERVER &&
      AUTO_APPROVE_TOOL_NAMES.includes(req.mcpTool.name)
    );
  }
  if (req.kind === "execute" || req.kind === "edit" || req.kind === "delete") return false;
  return AUTO_APPROVE_TOOL_RE ? AUTO_APPROVE_TOOL_RE.test(req.title) : false;
}
