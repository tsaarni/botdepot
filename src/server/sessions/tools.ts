/** Unified server-side registry of agent-facing BotDepot tools shared by MCP and `/api/tools`. */
import { z } from "zod";
import type { ToolDescriptor } from "../../protocol/rest-api.ts";
import type { AgentPermissionPrompt } from "../agent/agent.ts";
import type { SubmitArtifactResult } from "../documents/artifacts.ts";
import { type DocumentReport, formatDocumentReport } from "../documents/document-check.ts";
import type { ExportRequest } from "../documents/export-documents.ts";
import { pictureWidth } from "../documents/picture-file.ts";
import { getGuide, listGuides, type ManualRuntimeContext } from "../prompts/guides.ts";
import type { SessionArtifacts } from "./session-artifacts.ts";

/** The caller's session as the tools use it. */
export interface ToolSessionTarget {
  id: string;
  artifacts: Pick<SessionArtifacts, "submitDiagram" | "submitFile" | "exportDiagram">;
  checkDocument(filePath: string): Promise<DocumentReport>;
}

export interface ToolContext {
  /** Caller's session resolved from `X-Botdepot-Session` (may be undefined for sessionless calls). */
  session?: ToolSessionTarget;
  /** Live runtime context appended to the `user-*` guides. */
  manualContext?: ManualRuntimeContext;
  /** Cross-session messaging handler backed by `Teams`. */
  sendMessage?: (input: {
    to: string;
    message: string;
    session_id?: string;
  }) => Promise<ToolResult> | ToolResult;
  /** Export the caller's session into a directory on its host. */
  exportSession?: (input: { dir: string }) => Promise<ToolResult>;
  /** Export documents on the caller's host into an HTML file or a folder there. */
  exportDocuments?: (input: ExportRequest) => Promise<ToolResult>;
}

export interface ToolResult {
  text: string;
  isError?: boolean;
}

interface ToolDefinition<Shape extends Record<string, z.ZodType> = Record<string, z.ZodType>> {
  name: string;
  title: string;
  description: string;
  /** Auto-approve MCP permission prompts for this tool without asking the user. */
  autoApprove: boolean;
  /** What the user should know before allowing the tool, shown in the permission request. */
  approvalNote?: string;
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
      "Read a BotDepot guide. `agent-*` guides say how to write diagrams, animations, and Markdown: read 'agent-diagram' before drawing one. `user-*` guides are the user manual, for questions about BotDepot. Omit topic to list them all.",
    autoApprove: true,
    inputSchema: {
      topic: z
        .string()
        .optional()
        .describe(
          "Guide topic name (e.g. 'agent-diagram', 'user-manual'). Omit to list available topics.",
        ),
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
    name: "submit_diagram",
    title: "Submit Diagram",
    description:
      "Submit or update a diagram, chart, or animation that BotDepot compiles and shows in the chat. Read guide 'agent-diagram' first, and 'agent-animation' before animating. On success, put the returned Reference on its own line in your reply, adding a `caption` attribute if the figure needs one. On error or warnings, fix the diagnostics and resubmit with the same id.",
    autoApprove: true,
    inputSchema: {
      id: idSchema,
      source: z
        .string()
        .describe(
          "Markdown code blocks: the diagram's JSON in a ```json block, and for an animation its steps in a ```js block.",
        ),
    },
    async execute(ctx, { id, source }) {
      if (!ctx.session) return NO_SESSION_RESULT;
      const trimmedId = id.trim();
      return formatSubmitReport(
        trimmedId,
        await ctx.session.artifacts.submitDiagram(trimmedId, source),
      );
    },
  }),

  defineTool({
    name: "submit_file",
    title: "Submit File",
    description:
      "Submit or update a copy of a workspace file to show in the chat, such as a screenshot, video, audio, PDF, single-file HTML mockup, or a data file (CSV, TSV, JSON) for a chart to read. BotDepot detects its kind from the content. On success, put the returned Reference on its own line in your reply, adding a caption as the image's alt text or the link's text.",
    autoApprove: true,
    inputSchema: {
      id: idSchema,
      path: z
        .string()
        .min(1)
        .describe("File path, relative to the session's directory or absolute. At most 10 MB."),
    },
    async execute(ctx, { id, path }) {
      if (!ctx.session) return NO_SESSION_RESULT;
      const trimmedId = id.trim();
      const result = await ctx.session.artifacts.submitFile(trimmedId, path);
      return formatSubmitReport(trimmedId, result);
    },
  }),

  defineTool({
    name: "check_document",
    title: "Check Document",
    description:
      "Check a Markdown or MDX file you wrote for what the reader would see broken: diagrams that do not compile, unclosed tags, and links, images, and excerpts with a missing target. Reports each error and warning with its line and changes nothing. Run it after writing or editing a document, and fix what it reports.",
    autoApprove: true,
    inputSchema: {
      path: z
        .string()
        .min(1)
        .describe("Path of the .md or .mdx file, relative to the session's directory or absolute."),
    },
    async execute(ctx, { path }) {
      if (!ctx.session) return NO_SESSION_RESULT;
      try {
        const report = await ctx.session.checkDocument(path.trim());
        const failed = report.diagnostics.some((d) => d.severity === "error");
        return { text: formatDocumentReport(report), ...(failed ? { isError: true } : {}) };
      } catch (err) {
        const reason = err instanceof Error ? err.message : String(err);
        return { isError: true, text: `Could not check ${path}: ${reason}` };
      }
    },
  }),

  defineTool({
    name: "export_diagram",
    title: "Export Diagram",
    description:
      "Write a submitted diagram as an SVG or PNG file, such as for a repository README; an animation is saved as the diagram it starts from. The path's extension picks the format: SVG is sharp and small, PNG suits tools that need a bitmap. Asks the user before writing.",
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
      const result = await ctx.session.artifacts.exportDiagram(
        id.trim(),
        path.trim(),
        theme ?? "light",
        width,
      );
      return { text: result.text, ...(result.ok ? {} : { isError: true }) };
    },
  }),

  defineTool({
    name: "export_session",
    title: "Export Session",
    description:
      "Export this session as Markdown into a directory: `<slug>.md`, and beside it each diagram as a light and a dark SVG, shown by the reader's color scheme, and each image or file it shows, named `<slug>_<name>` and linked relatively. The same files the user's Export Markdown download holds. Asks the user before writing. Existing files with these names are replaced.",
    autoApprove: false,
    inputSchema: {
      dir: z
        .string()
        .min(1)
        .describe(
          "Directory to write into, relative to the session's directory or absolute. Created when missing.",
        ),
    },
    async execute(ctx, input) {
      if (!ctx.session || !ctx.exportSession) return NO_SESSION_RESULT;
      return ctx.exportSession(input);
    },
  }),

  defineTool({
    name: "export_documents",
    title: "Export Documents",
    description:
      "Export Markdown and MDX documents as HTML that opens in any browser without BotDepot or a network: one file with everything inside, or a site folder with a page for each document. Several documents get a menu and links between them; a directory can hold a `site.yaml` that sets the title, the order, and the repository (guide `agent-markdown`). Styles, fonts, code, math, diagrams, excerpts, and workspace images are inside, and pages follow the reader's light or dark theme. A diagram's steps, hover values, and legend work as in BotDepot, and code has wrap and copy buttons; without scripts and in print, a diagram's steps are listed below it. An animation shows the diagram it starts from. Links to files outside the export become plain text unless `site.yaml` names the repository, and images from the web stay links to the web. Asks the user before writing. An existing export is replaced: files that only the earlier one wrote are deleted. Returns where it went, its size by part, the deleted files, the problems `check_document` finds and others, each with its line, and the web addresses the pages load.",
    autoApprove: false,
    approvalNote:
      "An existing export at the output is replaced. Files that only the earlier export wrote are deleted.",
    inputSchema: {
      paths: z
        .union([z.array(z.string().min(1)).min(1), z.string().min(1)])
        .describe(
          "Several .md or .mdx files, in the order of the pages, or one directory for all documents in it. Relative to the session's directory or absolute.",
        ),
      output: z
        .string()
        .min(1)
        .describe(
          "A file ending in .html, which is replaced, or else a site folder, which must be new, empty, or hold an earlier export. Relative to the session's directory or absolute.",
        ),
      title: z
        .string()
        .optional()
        .describe(
          "Title of the site, or of the page when there is one document. Default: from `site.yaml`, the document's frontmatter, or its first heading.",
        ),
    },
    async execute(ctx, { paths, output, title }) {
      if (!ctx.session || !ctx.exportDocuments) return NO_SESSION_RESULT;
      return ctx.exportDocuments({
        paths: [paths].flat().map((path) => path.trim()),
        output: output.trim(),
        ...(title ? { title } : {}),
      });
    },
  }),

  defineTool({
    name: "send_message",
    title: "Send Message",
    description:
      "Send a message to a teammate's agent or to the user of its session. Use to='@name' to message and wake that agent, or to='user' to post for that user without waking its agent.",
    autoApprove: true,
    inputSchema: {
      to: z.string().min(1).describe("Recipient: 'user', or a teammate's '@name'."),
      message: z.string().min(1).describe("Markdown message body."),
      session_id: z
        .string()
        .optional()
        .describe(
          "With to='user': the id of the teammate's session whose user to post to, always needed. Answer your own user in your normal reply.",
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
function findTool(name: string): ToolDefinition | undefined {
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

/** The name of BotDepot's own MCP server in every agent session. */
export const BOTDEPOT_MCP_SERVER = "botdepot";

/** Matches a title that is one of the tools' names, or ends in it right after BotDepot's server name. */
const titleOf = (names: readonly string[]) =>
  new RegExp(`^(?:(?:.*[^a-z0-9])?${BOTDEPOT_MCP_SERVER}[\\s_:./-]+)?(?:${names.join("|")})$`, "i");

const AUTO_APPROVE_TITLE_RE = titleOf(AUTO_APPROVE_TOOL_NAMES);

/**
 * Whether a permission request runs one of BotDepot's auto-approved tools. A request that names
 * its MCP tool matches by server and tool whatever its kind (agy reports MCP calls as `execute`);
 * otherwise the title must be the tool's name, alone or after BotDepot's server name, so another
 * server's tool of the same name never matches when the title names that server. Kinds that run
 * commands or change files never match.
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
  return AUTO_APPROVE_TITLE_RE.test(req.title);
}

/**
 * The note of the BotDepot tool that a permission request runs, over MCP or as a `botdepot tool`
 * command; undefined for tools without one.
 */
export function toolApprovalNote(
  req: Pick<AgentPermissionPrompt, "title" | "command" | "mcpTool">,
): string | undefined {
  return BOTDEPOT_TOOLS.find(({ name, approvalNote }) => {
    if (!approvalNote) return false;
    if (req.mcpTool) return req.mcpTool.server === BOTDEPOT_MCP_SERVER && req.mcpTool.name === name;
    return (
      titleOf([name]).test(req.title) ||
      new RegExp(`\\btool\\s(?:.*\\s)?${name}\\b`).test(req.command ?? "")
    );
  })?.approvalNote;
}
