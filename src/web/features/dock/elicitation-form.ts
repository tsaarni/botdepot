/** Pure state, option extraction, and validation helpers for ACP elicitation forms. */
import type {
  ElicitationContentValue,
  ElicitationPropertySchema,
  ElicitationSchema,
  ElicitationStringFormat,
} from "../../../protocol/ws-ui.ts";

/** Raw form field values held in UI state before validation and numeric coercion. */
export type FormFieldValue = string | boolean | string[];

/** Normalized choice for single-select (`enum`/`oneOf`) and multi-select (`items.enum`/`anyOf`). */
export interface SelectChoice {
  value: string;
  label: string;
  description?: string;
}

export type ValidationResult =
  | { ok: true; content: Record<string, ElicitationContentValue> }
  | { ok: false; errors: Record<string, string> };

/** Build initial form state from the schema's defaults. */
export function initialFormValues(schema: ElicitationSchema): Record<string, FormFieldValue> {
  const values: Record<string, FormFieldValue> = {};
  for (const [key, prop] of Object.entries(schema.properties)) {
    switch (prop.type) {
      case "string":
        values[key] = prop.default ?? "";
        break;
      case "number":
      case "integer":
        values[key] = prop.default !== undefined ? String(prop.default) : "";
        break;
      case "boolean":
        values[key] = prop.default ?? false;
        break;
      case "array":
        values[key] = prop.default ? [...prop.default] : [];
        break;
    }
  }
  return values;
}

/** Single-select options for a string property, or `undefined` if it is a free-text input. */
export function singleSelectOptions(
  prop: Extract<ElicitationPropertySchema, { type: "string" }>,
): SelectChoice[] | undefined {
  if (prop.oneOf && prop.oneOf.length > 0) {
    return prop.oneOf.map((o) => ({
      value: o.const,
      label: o.title,
      ...(o.description ? { description: o.description } : {}),
    }));
  }
  if (prop.enum && prop.enum.length > 0) {
    return prop.enum.map((v) => ({ value: v, label: v }));
  }
  return undefined;
}

/**
 * The field key and choices when the schema asks a single question with one answer from a list,
 * which the card shows as numbered rows that answer on a click; otherwise `undefined`.
 */
export function singleChoice(
  schema: ElicitationSchema,
): { key: string; choices: SelectChoice[]; initial: string } | undefined {
  const entries = Object.entries(schema.properties);
  if (entries.length !== 1) return undefined;
  const [key, prop] = entries[0];
  if (prop.type !== "string") return undefined;
  const choices = singleSelectOptions(prop);
  if (!choices) return undefined;
  const initial = choices.some((c) => c.value === prop.default) ? prop.default : undefined;
  return { key, choices, initial: initial ?? choices[0].value };
}

/** Multi-select options for an array property. */
export function multiSelectOptions(
  prop: Extract<ElicitationPropertySchema, { type: "array" }>,
): SelectChoice[] {
  if ("anyOf" in prop.items) {
    return prop.items.anyOf.map((o) => ({
      value: o.const,
      label: o.title,
      ...(o.description ? { description: o.description } : {}),
    }));
  }
  return prop.items.enum.map((v) => ({ value: v, label: v }));
}

/** HTML `<input type>` for a string property's `format`. */
export function stringInputType(format?: ElicitationStringFormat): string {
  switch (format) {
    case "email":
      return "email";
    case "uri":
      return "url";
    case "date":
      return "date";
    case "date-time":
      return "datetime-local";
    default:
      return "text";
  }
}

/** Only `http:` and `https:` URLs are rendered as clickable links. */
export function isSafeUrl(raw: string): boolean {
  try {
    const parsed = new URL(raw);
    return parsed.protocol === "http:" || parsed.protocol === "https:";
  } catch {
    return false;
  }
}

function validateStringFormat(value: string, format: ElicitationStringFormat): string | undefined {
  switch (format) {
    case "email":
      return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value) ? undefined : "Enter a valid email address";
    case "uri":
      try {
        new URL(value);
        return undefined;
      } catch {
        return "Enter a valid URL";
      }
    case "date":
      return /^\d{4}-\d{2}-\d{2}$/.test(value) ? undefined : "Enter a valid date (YYYY-MM-DD)";
    case "date-time":
      return Number.isNaN(Date.parse(value)) ? "Enter a valid date and time" : undefined;
  }
}

/** Validate form values against the schema and coerce them into ACP `ElicitationContentValue`s. */
export function validateAndBuildContent(
  schema: ElicitationSchema,
  values: Record<string, FormFieldValue>,
): ValidationResult {
  const required = new Set(schema.required ?? []);
  const errors: Record<string, string> = {};
  const content: Record<string, ElicitationContentValue> = {};

  for (const [key, prop] of Object.entries(schema.properties)) {
    const isRequired = required.has(key);
    const raw = values[key];

    if (prop.type === "string") {
      const str = typeof raw === "string" ? raw : "";
      if (str.length === 0) {
        if (isRequired) {
          errors[key] = "Required";
        }
        continue;
      }
      const choices = singleSelectOptions(prop);
      if (choices) {
        if (!choices.some((c) => c.value === str)) {
          errors[key] = "Select a valid option";
          continue;
        }
      } else {
        if (prop.minLength !== undefined && str.length < prop.minLength) {
          errors[key] = `Must be at least ${prop.minLength} characters`;
          continue;
        }
        if (prop.maxLength !== undefined && str.length > prop.maxLength) {
          errors[key] = `Must be at most ${prop.maxLength} characters`;
          continue;
        }
        if (prop.pattern) {
          try {
            if (!new RegExp(prop.pattern).test(str)) {
              errors[key] = "Does not match the expected format";
              continue;
            }
          } catch {
            // Ignore invalid agent-supplied regex patterns.
          }
        }
        if (prop.format) {
          const fmtErr = validateStringFormat(str, prop.format);
          if (fmtErr) {
            errors[key] = fmtErr;
            continue;
          }
        }
      }
      content[key] = str;
      continue;
    }

    if (prop.type === "number" || prop.type === "integer") {
      const str = typeof raw === "string" ? raw.trim() : "";
      if (str.length === 0) {
        if (isRequired) {
          errors[key] = "Required";
        }
        continue;
      }
      const num = Number(str);
      if (!Number.isFinite(num)) {
        errors[key] = "Enter a valid number";
        continue;
      }
      if (prop.type === "integer" && !Number.isInteger(num)) {
        errors[key] = "Enter a whole number";
        continue;
      }
      if (prop.minimum !== undefined && num < prop.minimum) {
        errors[key] = `Must be at least ${prop.minimum}`;
        continue;
      }
      if (prop.maximum !== undefined && num > prop.maximum) {
        errors[key] = `Must be at most ${prop.maximum}`;
        continue;
      }
      content[key] = num;
      continue;
    }

    if (prop.type === "boolean") {
      content[key] = Boolean(raw);
      continue;
    }

    if (prop.type === "array") {
      const selected = Array.isArray(raw) ? raw : [];
      const min = prop.minItems ?? (isRequired ? 1 : 0);
      if (selected.length < min) {
        errors[key] = min === 1 ? "Select at least one option" : `Select at least ${min} options`;
        continue;
      }
      if (prop.maxItems !== undefined && selected.length > prop.maxItems) {
        errors[key] = `Select at most ${prop.maxItems} options`;
        continue;
      }
      if (selected.length > 0 || isRequired) {
        content[key] = selected;
      }
    }
  }

  if (Object.keys(errors).length > 0) {
    return { ok: false, errors };
  }
  return { ok: true, content };
}
