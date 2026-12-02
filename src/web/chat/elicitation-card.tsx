/** The card that asks the user to answer an agent's ACP elicitation request (form or URL). */
import * as stylex from "@stylexjs/stylex";
import { type FormEvent, memo, useId, useRef, useState } from "react";
import type {
  ElicitationPropertySchema,
  ElicitationRequest,
  ElicitationResponse,
} from "../../protocol/ws-ui.ts";
import { AppIcon } from "../controls/app-icon.tsx";
import { Button } from "../controls/button.tsx";
import { Checkbox } from "../controls/checkbox.tsx";
import { Radio } from "../controls/radio.tsx";
import { Toggle } from "../controls/toggle.tsx";
import {
  type FormFieldValue,
  initialFormValues,
  isSafeUrl,
  multiSelectOptions,
  singleSelectOptions,
  stringInputType,
  validateAndBuildContent,
} from "../elicitation-form.ts";
import { Breakout } from "../prose/breakout.tsx";
import { focus } from "../style/focus.ts";
import { styled } from "../style/styled.ts";
import {
  duration,
  fontSize,
  fontWeight,
  lineHeight,
  radius,
  sizes,
  space,
  theme,
} from "../style/theme.stylex.ts";

export interface ElicitationCardProps {
  request: ElicitationRequest;
  /** Position among the open elicitation requests, shown when there is more than one. */
  index: number;
  count: number;
  onRespond: (requestId: string, response: ElicitationResponse) => void;
}

/** One elicitation request: either a structured schema form or a URL to open. */
export const ElicitationCard = memo(function ElicitationCard({
  request,
  index,
  count,
  onRespond,
}: ElicitationCardProps) {
  if (request.mode === "url") {
    return (
      <UrlElicitationCard request={request} index={index} count={count} onRespond={onRespond} />
    );
  }
  return (
    <FormElicitationCard request={request} index={index} count={count} onRespond={onRespond} />
  );
});

function UrlElicitationCard({
  request,
  index,
  count,
  onRespond,
}: {
  request: Extract<ElicitationRequest, { mode: "url" }>;
  index: number;
  count: number;
  onRespond: (requestId: string, response: ElicitationResponse) => void;
}) {
  const safe = isSafeUrl(request.url);
  return (
    <Breakout className="elicitation-breakout">
      <section aria-label="Input requested" {...styled("elicitation-card", styles.card)}>
        <div {...stylex.props(styles.head)}>
          <span aria-hidden="true" {...stylex.props(styles.icon)}>
            <AppIcon name="external" size={16} />
          </span>
          <div {...stylex.props(styles.headText)}>
            <div {...stylex.props(styles.title)}>
              Action required{count > 1 ? ` (${index + 1} of ${count})` : ""}
            </div>
          </div>
        </div>

        <p {...stylex.props(styles.message)}>{request.message}</p>

        {safe ? (
          <a
            href={request.url}
            target="_blank"
            rel="noopener noreferrer"
            {...stylex.props(styles.urlLink)}
          >
            <span {...stylex.props(styles.urlText)}>{request.url}</span>
            <AppIcon name="external" size={14} />
          </a>
        ) : (
          <div {...stylex.props(styles.urlUnsafe)}>
            <code {...stylex.props(styles.urlText)}>{request.url}</code>
            <span {...stylex.props(styles.fieldError)}>
              Only http and https links can be opened.
            </span>
          </div>
        )}

        <div {...stylex.props(styles.actions)}>
          <Button
            size="small"
            variant="primary"
            onClick={() => onRespond(request.requestId, { action: "accept" })}
          >
            Continue
          </Button>
          <Button size="small" onClick={() => onRespond(request.requestId, { action: "decline" })}>
            Decline
          </Button>
          <Button
            size="small"
            variant="ghost"
            onClick={() => onRespond(request.requestId, { action: "cancel" })}
          >
            Cancel
          </Button>
        </div>
      </section>
    </Breakout>
  );
}

function FormElicitationCard({
  request,
  index,
  count,
  onRespond,
}: {
  request: Extract<ElicitationRequest, { mode: "form" }>;
  index: number;
  count: number;
  onRespond: (requestId: string, response: ElicitationResponse) => void;
}) {
  const [values, setValues] = useState<Record<string, FormFieldValue>>(() =>
    initialFormValues(request.schema),
  );
  const [errors, setErrors] = useState<Record<string, string>>({});
  const formRef = useRef<HTMLFormElement>(null);
  const formId = useId();
  const required = new Set(request.schema.required ?? []);
  const entries = Object.entries(request.schema.properties);

  function updateField(key: string, value: FormFieldValue) {
    setValues((prev) => ({ ...prev, [key]: value }));
    setErrors((prev) => {
      if (!(key in prev)) return prev;
      const next = { ...prev };
      delete next[key];
      return next;
    });
  }

  function handleSubmit(e: FormEvent) {
    e.preventDefault();
    const result = validateAndBuildContent(request.schema, values);
    if (!result.ok) {
      setErrors(result.errors);
      const firstInvalid = entries.find(([key]) => key in result.errors)?.[0];
      if (firstInvalid && formRef.current) {
        const field = formRef.current.querySelector<HTMLElement>(
          `[data-field="${CSS.escape(firstInvalid)}"]`,
        );
        field?.querySelector<HTMLElement>("input, select, button")?.focus();
      }
      return;
    }
    onRespond(request.requestId, { action: "accept", content: result.content });
  }

  const heading = request.schema.title || "Input requested";

  return (
    <Breakout className="elicitation-breakout">
      <form
        ref={formRef}
        noValidate
        onSubmit={handleSubmit}
        aria-label={heading}
        {...styled("elicitation-card", styles.card)}
      >
        <div {...stylex.props(styles.head)}>
          <span aria-hidden="true" {...stylex.props(styles.icon)}>
            <AppIcon name="input" size={16} />
          </span>
          <div {...stylex.props(styles.headText)}>
            <div {...stylex.props(styles.title)}>
              {heading}
              {count > 1 ? ` (${index + 1} of ${count})` : ""}
            </div>
          </div>
        </div>

        {request.message && <p {...stylex.props(styles.message)}>{request.message}</p>}
        {request.schema.description && request.schema.description !== request.message && (
          <p {...stylex.props(styles.description)}>{request.schema.description}</p>
        )}

        {entries.length > 0 && (
          <div {...stylex.props(styles.fields)}>
            {entries.map(([key, prop]) => (
              <ElicitationField
                key={key}
                fieldKey={key}
                inputId={`${formId}-${key}`}
                prop={prop}
                required={required.has(key)}
                value={values[key]}
                error={errors[key]}
                onChange={(val) => updateField(key, val)}
              />
            ))}
          </div>
        )}

        <div {...stylex.props(styles.actions)}>
          <Button type="submit" size="small" variant="primary">
            Submit
          </Button>
          <Button size="small" onClick={() => onRespond(request.requestId, { action: "decline" })}>
            Decline
          </Button>
          <Button
            size="small"
            variant="ghost"
            onClick={() => onRespond(request.requestId, { action: "cancel" })}
          >
            Cancel
          </Button>
        </div>
      </form>
    </Breakout>
  );
}

interface ElicitationFieldProps {
  fieldKey: string;
  inputId: string;
  prop: ElicitationPropertySchema;
  required: boolean;
  value: FormFieldValue | undefined;
  error?: string;
  onChange: (value: FormFieldValue) => void;
}

function ElicitationField({
  fieldKey,
  inputId,
  prop,
  required,
  value,
  error,
  onChange,
}: ElicitationFieldProps) {
  const label = prop.title || fieldKey;
  const descId = prop.description ? `${inputId}-desc` : undefined;
  const errId = error ? `${inputId}-err` : undefined;
  const describedBy = [descId, errId].filter(Boolean).join(" ") || undefined;

  if (prop.type === "boolean") {
    const labelId = `${inputId}-label`;
    return (
      <div data-field={fieldKey} {...stylex.props(styles.field)}>
        <div {...stylex.props(styles.toggleRow)}>
          <label id={labelId} htmlFor={inputId} {...stylex.props(styles.choiceBody)}>
            <span {...stylex.props(styles.labelText)}>
              {label}
              {required && <span {...stylex.props(styles.required)}> *</span>}
            </span>
            {prop.description && (
              <span id={descId} {...stylex.props(styles.fieldDesc)}>
                {prop.description}
              </span>
            )}
          </label>
          <Toggle
            id={inputId}
            checked={Boolean(value)}
            labelledBy={labelId}
            describedBy={describedBy}
            onChange={(next) => onChange(next)}
          />
        </div>
        {error && (
          <div id={errId} role="alert" {...stylex.props(styles.fieldError)}>
            {error}
          </div>
        )}
      </div>
    );
  }

  if (prop.type === "string") {
    const choices = singleSelectOptions(prop);
    if (choices) {
      const current = typeof value === "string" ? value : "";
      const useSelect = choices.length > 6 && !choices.some((c) => c.description);
      if (useSelect) {
        return (
          <div data-field={fieldKey} {...stylex.props(styles.field)}>
            <label htmlFor={inputId} {...stylex.props(styles.label)}>
              {label}
              {required && <span {...stylex.props(styles.required)}> *</span>}
            </label>
            {prop.description && (
              <div id={descId} {...stylex.props(styles.fieldDesc)}>
                {prop.description}
              </div>
            )}
            <select
              id={inputId}
              value={current}
              onChange={(e) => onChange(e.target.value)}
              aria-invalid={Boolean(error)}
              aria-describedby={describedBy}
              {...stylex.props(styles.input, Boolean(error) && styles.inputError, focus.ring)}
            >
              <option value="">Select an option…</option>
              {choices.map((c) => (
                <option key={c.value} value={c.value}>
                  {c.label}
                </option>
              ))}
            </select>
            {error && (
              <div id={errId} role="alert" {...stylex.props(styles.fieldError)}>
                {error}
              </div>
            )}
          </div>
        );
      }

      return (
        <fieldset
          data-field={fieldKey}
          aria-describedby={describedBy}
          {...stylex.props(styles.fieldset)}
        >
          <legend {...stylex.props(styles.label)}>
            {label}
            {required && <span {...stylex.props(styles.required)}> *</span>}
          </legend>
          {prop.description && (
            <div id={descId} {...stylex.props(styles.fieldDesc)}>
              {prop.description}
            </div>
          )}
          <div {...stylex.props(styles.choiceList)}>
            {choices.map((c) => {
              const checked = current === c.value;
              const optId = `${inputId}-${c.value}`;
              return (
                <label
                  key={c.value}
                  htmlFor={optId}
                  {...stylex.props(styles.choiceOption, checked && styles.choiceSelected)}
                >
                  <Radio
                    id={optId}
                    name={inputId}
                    value={c.value}
                    checked={checked}
                    onChange={() => onChange(c.value)}
                  />
                  <span {...stylex.props(styles.choiceBody)}>
                    <span {...stylex.props(styles.choiceTitle)}>{c.label}</span>
                    {c.description && (
                      <span {...stylex.props(styles.choiceDesc)}>{c.description}</span>
                    )}
                  </span>
                </label>
              );
            })}
          </div>
          {error && (
            <div id={errId} role="alert" {...stylex.props(styles.fieldError)}>
              {error}
            </div>
          )}
        </fieldset>
      );
    }

    return (
      <div data-field={fieldKey} {...stylex.props(styles.field)}>
        <label htmlFor={inputId} {...stylex.props(styles.label)}>
          {label}
          {required && <span {...stylex.props(styles.required)}> *</span>}
        </label>
        {prop.description && (
          <div id={descId} {...stylex.props(styles.fieldDesc)}>
            {prop.description}
          </div>
        )}
        <input
          id={inputId}
          type={stringInputType(prop.format)}
          value={typeof value === "string" ? value : ""}
          minLength={prop.minLength}
          maxLength={prop.maxLength}
          pattern={prop.pattern}
          onChange={(e) => onChange(e.target.value)}
          aria-invalid={Boolean(error)}
          aria-describedby={describedBy}
          {...stylex.props(styles.input, Boolean(error) && styles.inputError, focus.ring)}
        />
        {error && (
          <div id={errId} role="alert" {...stylex.props(styles.fieldError)}>
            {error}
          </div>
        )}
      </div>
    );
  }

  if (prop.type === "number" || prop.type === "integer") {
    return (
      <div data-field={fieldKey} {...stylex.props(styles.field)}>
        <label htmlFor={inputId} {...stylex.props(styles.label)}>
          {label}
          {required && <span {...stylex.props(styles.required)}> *</span>}
        </label>
        {prop.description && (
          <div id={descId} {...stylex.props(styles.fieldDesc)}>
            {prop.description}
          </div>
        )}
        <input
          id={inputId}
          type="number"
          step={prop.type === "integer" ? "1" : "any"}
          min={prop.minimum}
          max={prop.maximum}
          value={typeof value === "string" ? value : ""}
          onChange={(e) => onChange(e.target.value)}
          aria-invalid={Boolean(error)}
          aria-describedby={describedBy}
          {...stylex.props(styles.input, Boolean(error) && styles.inputError, focus.ring)}
        />
        {error && (
          <div id={errId} role="alert" {...stylex.props(styles.fieldError)}>
            {error}
          </div>
        )}
      </div>
    );
  }

  if (prop.type !== "array") return null;

  // Multi-select array property
  const choices = multiSelectOptions(prop);
  const selected = Array.isArray(value) ? value : [];
  const selectedSet = new Set(selected);

  function toggle(choiceValue: string) {
    const next = selectedSet.has(choiceValue)
      ? selected.filter((v) => v !== choiceValue)
      : [...selected, choiceValue];
    onChange(next);
  }

  return (
    <fieldset
      data-field={fieldKey}
      aria-describedby={describedBy}
      {...stylex.props(styles.fieldset)}
    >
      <legend {...stylex.props(styles.label)}>
        {label}
        {required && <span {...stylex.props(styles.required)}> *</span>}
      </legend>
      {prop.description && (
        <div id={descId} {...stylex.props(styles.fieldDesc)}>
          {prop.description}
        </div>
      )}
      <div {...stylex.props(styles.choiceList)}>
        {choices.map((c) => {
          const checked = selectedSet.has(c.value);
          const optId = `${inputId}-${c.value}`;
          return (
            <label
              key={c.value}
              htmlFor={optId}
              {...stylex.props(styles.choiceOption, checked && styles.choiceSelected)}
            >
              <Checkbox id={optId} checked={checked} onChange={() => toggle(c.value)} />
              <span {...stylex.props(styles.choiceBody)}>
                <span {...stylex.props(styles.choiceTitle)}>{c.label}</span>
                {c.description && <span {...stylex.props(styles.choiceDesc)}>{c.description}</span>}
              </span>
            </label>
          );
        })}
      </div>
      {error && (
        <div id={errId} role="alert" {...stylex.props(styles.fieldError)}>
          {error}
        </div>
      )}
    </fieldset>
  );
}

const styles = stylex.create({
  card: {
    display: "flex",
    flexDirection: "column",
    gap: space.md,
    paddingBlock: space.md,
    paddingInline: space.lg,
    borderWidth: 1,
    borderStyle: "solid",
    borderColor: theme.accentBorder,
    borderInlineStartWidth: 3,
    borderInlineStartColor: theme.accent,
    borderRadius: radius.lg,
    backgroundColor: theme.surface,
    boxShadow: theme.shadowRaised,
  },
  head: {
    display: "flex",
    alignItems: "center",
    gap: space.sm,
  },
  icon: {
    display: "inline-grid",
    placeItems: "center",
    flexShrink: 0,
    width: space.xl2,
    height: space.xl2,
    borderRadius: radius.md,
    backgroundColor: theme.accentSurface,
    color: theme.accent,
  },
  headText: {
    minWidth: 0,
    contain: "inline-size",
    flex: 1,
  },
  title: {
    color: theme.text,
    fontSize: fontSize.sm,
    fontWeight: fontWeight.semibold,
    lineHeight: lineHeight.snug,
  },
  message: {
    margin: 0,
    color: theme.textBody,
    fontSize: fontSize.sm,
    lineHeight: lineHeight.normal,
    whiteSpace: "pre-wrap",
  },
  description: {
    margin: 0,
    color: theme.textMuted,
    fontSize: fontSize.xs,
    lineHeight: lineHeight.normal,
  },
  fields: {
    display: "flex",
    flexDirection: "column",
    gap: space.md,
  },
  field: {
    display: "flex",
    flexDirection: "column",
    gap: space.xs,
  },
  fieldset: {
    display: "flex",
    flexDirection: "column",
    gap: space.xs,
    margin: 0,
    padding: 0,
    borderWidth: 0,
  },
  label: {
    padding: 0,
    color: theme.text,
    fontSize: fontSize.xs,
    fontWeight: fontWeight.semibold,
    lineHeight: lineHeight.snug,
  },
  labelText: {
    color: theme.text,
    fontSize: fontSize.xs,
    fontWeight: fontWeight.semibold,
    lineHeight: lineHeight.snug,
  },
  required: {
    color: theme.error,
  },
  fieldDesc: {
    color: theme.textMuted,
    fontSize: fontSize.xs,
    lineHeight: lineHeight.normal,
  },
  input: {
    width: "100%",
    boxSizing: "border-box",
    minHeight: sizes.control,
    paddingBlock: space.xs,
    paddingInline: space.md,
    borderWidth: 1,
    borderStyle: "solid",
    borderColor: {
      default: theme.borderControl,
      ":focus": theme.accent,
    },
    borderRadius: radius.md,
    backgroundColor: theme.canvas,
    color: theme.text,
    fontFamily: "inherit",
    fontSize: fontSize.sm,
    lineHeight: lineHeight.normal,
    outline: "none",
    transitionProperty: "border-color",
    transitionDuration: duration.fast,
  },
  inputError: {
    borderColor: theme.error,
  },
  choiceList: {
    display: "flex",
    flexDirection: "column",
    gap: space.xs,
  },
  choiceOption: {
    display: "flex",
    alignItems: "flex-start",
    gap: space.sm,
    paddingBlock: space.sm,
    paddingInline: space.md,
    borderWidth: 1,
    borderStyle: "solid",
    borderColor: {
      default: theme.border,
      ":hover": theme.borderControl,
    },
    borderRadius: radius.md,
    backgroundColor: {
      default: theme.canvas,
      ":hover": theme.surfaceRaised,
    },
    cursor: "pointer",
    transitionProperty: "border-color, background-color",
    transitionDuration: duration.fast,
  },
  choiceSelected: {
    borderColor: theme.accent,
    backgroundColor: theme.accentSurface,
  },
  toggleRow: {
    display: "flex",
    alignItems: "center",
    justifyContent: "space-between",
    gap: space.md,
    paddingBlock: space.xs,
  },
  choiceBody: {
    display: "flex",
    flexDirection: "column",
    gap: 2,
    minWidth: 0,
  },
  choiceTitle: {
    color: theme.text,
    fontSize: fontSize.sm,
    lineHeight: lineHeight.snug,
  },
  choiceDesc: {
    color: theme.textMuted,
    fontSize: fontSize.xs,
    lineHeight: lineHeight.normal,
  },
  fieldError: {
    color: theme.error,
    fontSize: fontSize.xs,
    lineHeight: lineHeight.snug,
  },
  urlLink: {
    display: "inline-flex",
    alignItems: "center",
    gap: space.sm,
    paddingBlock: space.sm,
    paddingInline: space.md,
    borderWidth: 1,
    borderStyle: "solid",
    borderColor: theme.accentBorder,
    borderRadius: radius.md,
    backgroundColor: theme.canvas,
    color: theme.accentStrong,
    fontFamily: theme.mono,
    fontSize: fontSize.xs,
    textDecoration: "none",
    wordBreak: "break-all",
    ":hover": {
      backgroundColor: theme.accentSurface,
    },
  },
  urlUnsafe: {
    display: "flex",
    flexDirection: "column",
    gap: space.xs,
    paddingBlock: space.sm,
    paddingInline: space.md,
    borderWidth: 1,
    borderStyle: "solid",
    borderColor: theme.errorBorder,
    borderRadius: radius.md,
    backgroundColor: theme.errorSurface,
  },
  urlText: {
    fontFamily: theme.mono,
    fontSize: fontSize.xs,
    color: "inherit",
    wordBreak: "break-all",
  },
  actions: {
    display: "flex",
    flexWrap: "wrap",
    gap: space.sm,
  },
});
