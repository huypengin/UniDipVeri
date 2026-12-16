import { describe, expect, it } from "bun:test";
import { parseSchemaYaml } from "../src/schema/loader.js";
import { validateTypedRecord } from "../src/schema/record-validator.js";

const schema = parseSchemaYaml(`
name: Completion record
vctPath: /types/completion/v1
description: Synthetic validation fixture
claims:
  active:
    type: boolean
    required: true
    sd: always_disclosed
  entries:
    type: array
    required: true
    sd: selectively_disclosable
    items:
      type: object
      properties:
        credits:
          type: number
          required: true
          sd: always_disclosed
        completed:
          type: string
          format: date
          sd: always_disclosed
`);

describe("Typed record validation", () => {
  it("preserves typed data and omitted optional fields in a detached snapshot", () => {
    const input = { active: false, entries: [{ credits: 0 }] };
    const result = validateTypedRecord(input, schema);
    expect(result).toEqual({ valid: true, value: input });
    input.entries[0].credits = 5;
    expect(result).toEqual({ valid: true, value: { active: false, entries: [{ credits: 0 }] } });
  });

  it.each([
    [{ active: false, entries: "[]" }, 'Field "entries" must be an array'],
    [{ active: false, entries: [null] }, 'Field "entries[0]" must be an object'],
    [{ active: false, entries: [{}] }, 'Missing required field "entries[0].credits"'],
    [{ active: false, entries: [{ credits: Infinity }] }, 'Field "entries[0].credits" must be a finite number'],
    [{ active: false, entries: [{ credits: 3, completed: null }] }, 'Field "entries[0].completed" must be a string'],
  ])("rejects malformed fields without coercing values", (input, error) => {
    expect(validateTypedRecord(input, schema)).toEqual({ valid: false, error });
  });

  it("rejects undeclared submitted keys without exposing them, but projects repository data", () => {
    const input = { active: false, entries: [{ credits: 0, privateRecord: "confidential" }] };
    expect(validateTypedRecord(input, schema)).toEqual({
      valid: false, error: 'Field "entries[0]" contains an undeclared or reserved property',
    });
    expect(validateTypedRecord(input, schema, { allowExtraFields: true })).toEqual({
      valid: true, value: { active: false, entries: [{ credits: 0 }] },
    });
  });
});
