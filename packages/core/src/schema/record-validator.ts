import { z } from "zod";
import type { ClaimDef, CredentialTypeConfig } from "./types.js";

const StringSchema = z.string();
const RequiredStringSchema = StringSchema.refine((value) => value.trim().length > 0);
const NumberSchema = z.number().finite();
const BooleanSchema = z.boolean();
const DateSchema = StringSchema.date();

// SD-JWT claim markers and object meta-properties are not record data.
const RESERVED_PROPERTIES = new Set(["_sd", "_sd_alg", "...", "__proto__", "constructor", "prototype"]);

type ValidationResult<T> = { valid: true; value: T } | { valid: false; error: string };

function invalid(error: string): { valid: false; error: string } {
  return { valid: false, error };
}

function validateObject(
  input: unknown,
  properties: Record<string, ClaimDef>,
  path: string | undefined,
  allowExtraFields: boolean,
): ValidationResult<Record<string, unknown>> {
  const label = path ?? "claims";
  if (input === null || typeof input !== "object" || Array.isArray(input)) {
    return invalid(`Field "${label}" must be an object`);
  }
  const record = input as Record<string, unknown>;
  for (const key of Object.keys(record)) {
    if (RESERVED_PROPERTIES.has(key) || (!allowExtraFields && !Object.hasOwn(properties, key))) {
      // Report only a trusted schema path, not an arbitrary submitted key.
      return invalid(`Field "${label}" contains an undeclared or reserved property`);
    }
  }

  const entries: [string, unknown][] = [];
  for (const [key, definition] of Object.entries(properties)) {
    const fieldPath = path === undefined ? key : `${path}.${key}`;
    if (!Object.hasOwn(record, key)) {
      if (definition.required) return invalid(`Missing required field "${fieldPath}"`);
      continue;
    }
    const result = validateField(record[key], definition, fieldPath, allowExtraFields);
    if (!result.valid) return result;
    entries.push([key, result.value]);
  }
  return { valid: true, value: Object.fromEntries(entries) };
}

function validateField(
  input: unknown,
  definition: ClaimDef,
  path: string,
  allowExtraFields: boolean,
): ValidationResult<unknown> {
  switch (definition.type) {
    case "string": {
      const schema = definition.required ? RequiredStringSchema : StringSchema;
      if (!schema.safeParse(input).success) {
        return invalid(`Field "${path}" must be a ${definition.required ? "non-empty " : ""}string`);
      }
      // The active profiles use date as their only validation format.
      if (definition.format === "date" && !DateSchema.safeParse(input).success) {
        return invalid(`Field "${path}" must be a valid YYYY-MM-DD date`);
      }
      break;
    }
    case "number":
      if (!NumberSchema.safeParse(input).success) return invalid(`Field "${path}" must be a finite number`);
      break;
    case "boolean":
      if (!BooleanSchema.safeParse(input).success) return invalid(`Field "${path}" must be a boolean`);
      break;
    case "object":
      return validateObject(input, definition.properties!, path, allowExtraFields);
    case "array": {
      if (!Array.isArray(input)) return invalid(`Field "${path}" must be an array`);
      const items: unknown[] = [];
      for (const [index, item] of input.entries()) {
        const result = validateField(item, definition.items!, `${path}[${index}]`, allowExtraFields);
        if (!result.valid) return result;
        items.push(result.value);
      }
      return { valid: true, value: items };
    }
  }
  return { valid: true, value: input };
}

/**
 * Validate typed record data without CSV coercion. Return a detached record
 * containing only schema-declared data; lookup callers may project extra fields.
 */
export function validateTypedRecord(
  input: unknown,
  schema: CredentialTypeConfig,
  { allowExtraFields = false }: { allowExtraFields?: boolean } = {},
): ValidationResult<Record<string, unknown>> {
  return validateObject(input, schema.claims, undefined, allowExtraFields);
}
