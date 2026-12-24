/** ACP `elicitation/create` requests as BotDepot's question prompts. */
import type * as acp from "@agentclientprotocol/sdk/unstable";
import type {
  ElicitationEnumOption,
  ElicitationPropertySchema,
  ElicitationSchema,
  ElicitationStringFormat,
} from "../../protocol/ws-ui.ts";
import type { AgentElicitationPrompt } from "./agent.ts";

const STRING_FORMATS = new Set<ElicitationStringFormat>(["email", "uri", "date", "date-time"]);

function normalizeEnumOptions(options: acp.EnumOption[]): ElicitationEnumOption[] {
  return options.map((opt) => ({
    const: opt.const,
    title: opt.title,
    ...(opt.description ? { description: opt.description } : {}),
  }));
}

function normalizeElicitationProperty(
  raw: acp.ElicitationPropertySchema,
): ElicitationPropertySchema {
  if (raw.type === "string") {
    const p = raw as acp.StringPropertySchema & { type: "string" };
    const format =
      p.format && STRING_FORMATS.has(p.format as ElicitationStringFormat)
        ? (p.format as ElicitationStringFormat)
        : undefined;
    return {
      type: "string",
      ...(p.title ? { title: p.title } : {}),
      ...(p.description ? { description: p.description } : {}),
      ...(typeof p.minLength === "number" ? { minLength: p.minLength } : {}),
      ...(typeof p.maxLength === "number" ? { maxLength: p.maxLength } : {}),
      ...(p.pattern ? { pattern: p.pattern } : {}),
      ...(format ? { format } : {}),
      ...(typeof p.default === "string" ? { default: p.default } : {}),
      ...(Array.isArray(p.enum) ? { enum: [...p.enum] } : {}),
      ...(Array.isArray(p.oneOf) ? { oneOf: normalizeEnumOptions(p.oneOf) } : {}),
    };
  }
  if (raw.type === "number" || raw.type === "integer") {
    const p = raw as (acp.NumberPropertySchema | acp.IntegerPropertySchema) & {
      type: "number" | "integer";
    };
    return {
      type: p.type,
      ...(p.title ? { title: p.title } : {}),
      ...(p.description ? { description: p.description } : {}),
      ...(typeof p.minimum === "number" ? { minimum: p.minimum } : {}),
      ...(typeof p.maximum === "number" ? { maximum: p.maximum } : {}),
      ...(typeof p.default === "number" ? { default: p.default } : {}),
    };
  }
  if (raw.type === "boolean") {
    const p = raw as acp.BooleanPropertySchema & { type: "boolean" };
    return {
      type: "boolean",
      ...(p.title ? { title: p.title } : {}),
      ...(p.description ? { description: p.description } : {}),
      ...(typeof p.default === "boolean" ? { default: p.default } : {}),
    };
  }
  if (raw.type === "array") {
    const p = raw as acp.MultiSelectPropertySchema & { type: "array" };
    const rawItems = p.items as Record<string, unknown> | undefined;
    const items =
      rawItems && Array.isArray(rawItems.anyOf)
        ? { anyOf: normalizeEnumOptions(rawItems.anyOf as acp.EnumOption[]) }
        : rawItems && Array.isArray(rawItems.enum)
          ? { enum: (rawItems.enum as unknown[]).filter((v): v is string => typeof v === "string") }
          : { enum: [] };
    return {
      type: "array",
      ...(p.title ? { title: p.title } : {}),
      ...(p.description ? { description: p.description } : {}),
      ...(typeof p.minItems === "number" ? { minItems: p.minItems } : {}),
      ...(typeof p.maxItems === "number" ? { maxItems: p.maxItems } : {}),
      ...(Array.isArray(p.default) ? { default: [...p.default] } : {}),
      items,
    };
  }
  const fallback = raw as Record<string, unknown>;
  return {
    type: "string",
    ...(typeof fallback.title === "string" && fallback.title ? { title: fallback.title } : {}),
    ...(typeof fallback.description === "string" && fallback.description
      ? { description: fallback.description }
      : {}),
  };
}

function normalizeElicitationSchema(raw: acp.ElicitationSchema): ElicitationSchema {
  const properties: Record<string, ElicitationPropertySchema> = {};
  for (const [key, prop] of Object.entries(raw.properties ?? {})) {
    properties[key] = normalizeElicitationProperty(prop);
  }
  return {
    ...(raw.title ? { title: raw.title } : {}),
    ...(raw.description ? { description: raw.description } : {}),
    properties,
    ...(raw.required?.length ? { required: [...raw.required] } : {}),
  };
}

/**
 * An ACP `elicitation/create` request as BotDepot's question prompt. Undefined when the mode is not
 * supported or a required field is missing.
 */
export function normalizeElicitationRequest(
  params: acp.CreateElicitationRequest,
): AgentElicitationPrompt | undefined {
  const toolCallId =
    "toolCallId" in params && typeof params.toolCallId === "string" ? params.toolCallId : undefined;
  if (params.mode === "form" && "requestedSchema" in params && params.requestedSchema) {
    return {
      mode: "form",
      message: params.message,
      schema: normalizeElicitationSchema(params.requestedSchema),
      ...(toolCallId ? { toolCallId } : {}),
    };
  }
  if (
    params.mode === "url" &&
    "url" in params &&
    typeof params.url === "string" &&
    "elicitationId" in params &&
    typeof params.elicitationId === "string"
  ) {
    return {
      mode: "url",
      message: params.message,
      elicitationId: params.elicitationId,
      url: params.url,
      ...(toolCallId ? { toolCallId } : {}),
    };
  }
  return undefined;
}
