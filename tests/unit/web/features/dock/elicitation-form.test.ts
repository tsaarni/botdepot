/** Unit tests for pure ACP elicitation form state, option extraction, and validation helpers. */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { ElicitationSchema } from "../../../../../src/protocol/ws-ui.ts";
import {
  initialFormValues,
  isSafeUrl,
  multiSelectOptions,
  singleChoice,
  singleSelectOptions,
  stringInputType,
  validateAndBuildContent,
} from "../../../../../src/web/features/dock/elicitation-form.ts";

const sampleSchema: ElicitationSchema = {
  title: "Deploy",
  properties: {
    name: { type: "string", minLength: 2, maxLength: 10, pattern: "^[a-z-]+$" },
    email: { type: "string", format: "email" },
    env: {
      type: "string",
      oneOf: [
        { const: "dev", title: "Development", description: "Local cluster" },
        { const: "prod", title: "Production" },
      ],
      default: "dev",
    },
    replicas: { type: "integer", minimum: 1, maximum: 5, default: 2 },
    ratio: { type: "number", minimum: 0, maximum: 1 },
    dryRun: { type: "boolean", default: true },
    tags: {
      type: "array",
      minItems: 1,
      maxItems: 2,
      items: { enum: ["canary", "edge", "debug"] },
      default: ["canary"],
    },
  },
  required: ["name", "env", "replicas"],
};

describe("elicitation-form", () => {
  it("initializes defaults for every property type", () => {
    assert.deepEqual(initialFormValues(sampleSchema), {
      name: "",
      email: "",
      env: "dev",
      replicas: "2",
      ratio: "",
      dryRun: true,
      tags: ["canary"],
    });
  });

  it("extracts single-select and multi-select choices", () => {
    const envProp = sampleSchema.properties.env;
    assert.equal(envProp.type, "string");
    assert.deepEqual(singleSelectOptions(envProp), [
      { value: "dev", label: "Development", description: "Local cluster" },
      { value: "prod", label: "Production" },
    ]);

    const nameProp = sampleSchema.properties.name;
    assert.equal(nameProp.type, "string");
    assert.equal(singleSelectOptions(nameProp), undefined);

    const tagsProp = sampleSchema.properties.tags;
    assert.equal(tagsProp.type, "array");
    assert.deepEqual(multiSelectOptions(tagsProp), [
      { value: "canary", label: "canary" },
      { value: "edge", label: "edge" },
      { value: "debug", label: "debug" },
    ]);
  });

  it("maps string formats to HTML input types", () => {
    assert.equal(stringInputType("email"), "email");
    assert.equal(stringInputType("uri"), "url");
    assert.equal(stringInputType("date"), "date");
    assert.equal(stringInputType("date-time"), "datetime-local");
    assert.equal(stringInputType(undefined), "text");
  });

  it("allows only http and https URLs", () => {
    assert.equal(isSafeUrl("https://example.com/auth"), true);
    assert.equal(isSafeUrl("http://127.0.0.1:8080/cb"), true);
    assert.equal(isSafeUrl("javascript:alert(1)"), false);
    assert.equal(isSafeUrl("data:text/html,hi"), false);
    assert.equal(isSafeUrl("not a url"), false);
  });

  it("validates required fields, constraints, and coerces numbers", () => {
    const invalid = validateAndBuildContent(sampleSchema, {
      name: "",
      email: "bad-email",
      env: "dev",
      replicas: "2.5",
      ratio: "1.5",
      dryRun: false,
      tags: ["canary", "edge", "debug"],
    });
    assert.equal(invalid.ok, false);
    if (!invalid.ok) {
      assert.equal(invalid.errors.name, "Required");
      assert.match(invalid.errors.email, /email/i);
      assert.match(invalid.errors.replicas, /whole number/i);
      assert.match(invalid.errors.ratio, /at most 1/i);
      assert.match(invalid.errors.tags, /at most 2/i);
    }

    const valid = validateAndBuildContent(sampleSchema, {
      name: "api",
      email: "",
      env: "prod",
      replicas: "3",
      ratio: "0.25",
      dryRun: false,
      tags: ["canary", "edge"],
    });
    assert.deepEqual(valid, {
      ok: true,
      content: {
        name: "api",
        env: "prod",
        replicas: 3,
        ratio: 0.25,
        dryRun: false,
        tags: ["canary", "edge"],
      },
    });
  });
});

describe("singleChoice", () => {
  it("returns the choices of a lone single-select field, starting at its default", () => {
    const choice = singleChoice({
      properties: { color: { type: "string", enum: ["red", "green", "blue"], default: "green" } },
    });
    assert.equal(choice?.key, "color");
    assert.deepEqual(
      choice?.choices.map((c) => c.value),
      ["red", "green", "blue"],
    );
    assert.equal(choice?.initial, "green");
  });

  it("starts at the first choice without a valid default", () => {
    const choice = singleChoice({
      properties: { color: { type: "string", enum: ["red", "blue"], default: "pink" } },
    });
    assert.equal(choice?.initial, "red");
  });

  it("is undefined for free text, several fields, or no fields", () => {
    assert.equal(singleChoice({ properties: { name: { type: "string" } } }), undefined);
    assert.equal(singleChoice(sampleSchema), undefined);
    assert.equal(singleChoice({ properties: {} }), undefined);
  });
});
