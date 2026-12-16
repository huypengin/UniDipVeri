import { describe, expect, it } from "bun:test";
import { join } from "node:path";
import { parseSchemaYaml, loadSchemaFromFile } from "../src/schema/loader.js";
import { transformClaims } from "../src/sd-jwt/transform.js";
import record from "./fixtures/graduation-comparison-record.json";
import { DIPLOMA_COMPARISON_FIELDS, GRADUATION_PROFILES } from "./fixtures/graduation-comparison.js";

describe("Graduation record profile contract", () => {
  it("uses a distinct credential type and changes only two claim policies", async () => {
    const [v1, comparison] = await Promise.all(
      GRADUATION_PROFILES.map(({ schemaPath }) => loadSchemaFromFile(schemaPath))
    );
    expect(v1.vctPath).toBe(GRADUATION_PROFILES[0].vctPath);
    expect(comparison.vctPath).toBe(GRADUATION_PROFILES[1].vctPath);
    expect(comparison.name).not.toBe(v1.name);
    expect(comparison.description).not.toBe(v1.description);

    const expectedClaims = structuredClone(v1.claims);
    const diploma = expectedClaims.papers.properties!.diploma;
    expect(diploma.sd).toBe("selectively_disclosable");
    for (const field of DIPLOMA_COMPARISON_FIELDS) {
      const claim = diploma.properties![field];
      expect(claim.required).toBe(true);
      expect(claim.sd).toBe("always_disclosed");
      claim.sd = "selectively_disclosable";
    }
    expect(comparison.claims).toEqual(expectedClaims);
  });

  for (const profile of GRADUATION_PROFILES) {
    for (const field of DIPLOMA_COMPARISON_FIELDS) {
      it(`requires ${field} at issuance under ${profile.name}`, async () => {
        const schema = await loadSchemaFromFile(profile.schemaPath);
        const incompleteRecord = structuredClone(record);
        Reflect.deleteProperty(incompleteRecord.papers.diploma, field);
        expect(() => transformClaims(incompleteRecord, schema)).toThrow(
          `Missing required claim: "papers.diploma.${field}"`
        );
      });
    }
  }
});

describe("Schema Loader & Validator", () => {
  it("parses valid YAML string into CredentialTypeConfig", () => {
    const yaml = `
vctPath: "/types/test/v1"
name: "Test"
description: "Test description"
claims:
  testField:
    type: string
    required: true
    sd: always_disclosed
`;
    const config = parseSchemaYaml(yaml);
    expect(config.vctPath).toBe("/types/test/v1");
    expect(config.name).toBe("Test");
    expect(config.claims.testField.type).toBe("string");
    expect(config.claims.testField.sd).toBe("always_disclosed");
  });

  it("throws validation error for invalid vctPath not starting with /", () => {
    const yaml = `
vctPath: "not-a-valid-path"
name: "Test"
description: "Test description"
claims:
  id:
    type: string
    sd: always_disclosed
`;
    expect(() => parseSchemaYaml(yaml)).toThrow(/vctPath must start with '\/'/);
  });

  it("throws validation error for top-level claim missing sd policy", () => {
    const yaml = `
vctPath: "/types/test/v1"
name: "Test"
description: "Test description"
claims:
  id:
    type: string
`;
    expect(() => parseSchemaYaml(yaml)).toThrow(/Top-level claim .*id.* must explicitly define an 'sd' policy/);
  });

  it("throws validation error for nested child claim missing sd policy", () => {
    const yaml = `
vctPath: "/types/test/v1"
name: "Test"
description: "Test description"
claims:
  diploma:
    type: object
    sd: always_disclosed
    properties:
      degreeName:
        type: string
`;
    expect(() => parseSchemaYaml(yaml)).toThrow(/Child claim .*degreeName.* must explicitly define an 'sd' policy/);
  });

  it("throws validation error for object claim missing properties", () => {
    const yaml = `
vctPath: "/types/test/v1"
name: "Test"
description: "Test description"
claims:
  myObj:
    type: object
    sd: always_disclosed
`;
    expect(() => parseSchemaYaml(yaml)).toThrow(/Object claims must define a non-empty 'properties' object/);
  });

  it("throws validation error for array claim missing items", () => {
    const yaml = `
vctPath: "/types/test/v1"
name: "Test"
description: "Test description"
claims:
  myList:
    type: array
    sd: selectively_disclosable
`;
    expect(() => parseSchemaYaml(yaml)).toThrow(/Array claims must define an 'items' schema/);
  });

  it("loads graduation-record schema from explicit file path without cwd dependency", async () => {
    const fixturePath = join(import.meta.dir, "fixtures/graduation-record.yaml");
    const config = await loadSchemaFromFile(fixturePath);

    expect(config.name).toBe("Graduation Academic Record");
    expect(config.vctPath).toBe("/types/graduation-record/v1");

    // Check root claims
    expect(config.claims.studentId.sd).toBe("always_disclosed");
    expect(config.claims.fullName.sd).toBe("always_disclosed");

    // Check nested container
    const papers = config.claims.papers;
    expect(papers.type).toBe("object");
    expect(papers.properties?.diploma.sd).toBe("selectively_disclosable");
    expect(papers.properties?.transcript.sd).toBe("selectively_disclosable");

    // Check deep nested field in diploma
    const diplomaProps = papers.properties?.diploma.properties;
    expect(diplomaProps?.degreeName.sd).toBe("always_disclosed");

    // Check array in transcript
    const transcriptProps = papers.properties?.transcript.properties;
    expect(transcriptProps?.cumulativeGPA.sd).toBe("selectively_disclosable");
    const courses = transcriptProps?.courses;
    expect(courses?.type).toBe("array");
    expect(courses?.items?.properties?.code.sd).toBe("always_disclosed");
    expect(courses?.items?.properties?.grade.sd).toBe("selectively_disclosable");
  });
});

describe("Declarative Schema Extensibility (Thesis Requirement)", () => {
  it("allows defining a completely novel credential type declaratively without modifying core code", () => {
    const novelSchemaYaml = `
vctPath: "/types/enrollment-certificate/v1"
name: "Certificate of Enrollment"
description: "Official attestation of active student enrollment status."
claims:
  studentId:
    type: string
    required: true
    sd: always_disclosed
  academicYear:
    type: string
    required: true
    sd: always_disclosed
  isFullTime:
    type: boolean
    required: true
    sd: selectively_disclosable
  enrolledCredits:
    type: number
    required: true
    sd: selectively_disclosable
  activeSemesters:
    type: array
    required: true
    sd: selectively_disclosable
    items:
      type: string
  advisor:
    type: object
    required: false
    sd: selectively_disclosable
    properties:
      name:
        type: string
        required: true
        sd: always_disclosed
      department:
        type: string
        required: true
        sd: always_disclosed
`;
    const config = parseSchemaYaml(novelSchemaYaml);
    expect(config.vctPath).toBe("/types/enrollment-certificate/v1");
    expect(config.name).toBe("Certificate of Enrollment");
    expect(config.claims.isFullTime.type).toBe("boolean");
    expect(config.claims.activeSemesters.items?.type).toBe("string");
    expect(config.claims.advisor.properties?.name.sd).toBe("always_disclosed");
  });

  it("allows modifying and extending credential fields declaratively without code changes", () => {
    const extendedGraduationYaml = `
vctPath: "/types/graduation-record/v2"
name: "Graduation Academic Record v2"
description: "Extended with co-curricular and scholastic honor distinctions."
claims:
  studentId:
    type: string
    required: true
    sd: always_disclosed
  coCurricularActivities:
    type: array
    required: false
    sd: selectively_disclosable
    items:
      type: object
      properties:
        activityName:
          type: string
          required: true
          sd: always_disclosed
        hoursCompleted:
          type: number
          required: true
          sd: selectively_disclosable
  latinHonors:
    type: string
    required: false
    sd: selectively_disclosable
`;
    const config = parseSchemaYaml(extendedGraduationYaml);
    expect(config.vctPath).toBe("/types/graduation-record/v2");
    expect(config.claims.coCurricularActivities.items?.properties?.hoursCompleted.sd).toBe(
      "selectively_disclosable"
    );
    expect(config.claims.latinHonors.type).toBe("string");
  });
});

describe("Semantic Safety & Engine Boundary Enforcement (Thesis Requirement)", () => {
  it("fails when an unrecognized semantic feature or directive is introduced in a claim", () => {
    const unsupportedFeatureYaml = `
vctPath: "/types/unsupported/v1"
name: "Unsupported Feature Attempt"
description: "Tries to invoke an engine feature that does not exist"
claims:
  grade:
    type: number
    sd: selectively_disclosable
    zkpPredicate: ">= 80" # Engine has no zero-knowledge proof compiler!
`;
    expect(() => parseSchemaYaml(unsupportedFeatureYaml)).toThrow(
      /Unrecognized semantic feature or directive in claim definition/
    );
  });

  it("fails when an unsupported SD policy is specified", () => {
    const unsupportedSdPolicyYaml = `
vctPath: "/types/unsupported/v1"
name: "Unsupported SD Policy Attempt"
description: "Tries to use a cryptographic policy the engine does not support"
claims:
  gpa:
    type: number
    sd: zero_knowledge_range_proof # Engine only supports 'always_disclosed' | 'selectively_disclosable'
`;
    expect(() => parseSchemaYaml(unsupportedSdPolicyYaml)).toThrow(/invalid_enum_value/);
  });

  it("fails when an unsupported data type outside the engine capability is specified", () => {
    const unsupportedTypeYaml = `
vctPath: "/types/unsupported/v1"
name: "Unsupported Type Attempt"
description: "Tries to declare a type the engine cannot merklize/disclose"
claims:
  customProof:
    type: zk_snark_proof # Not in supported primitives
    sd: selectively_disclosable
`;
    expect(() => parseSchemaYaml(unsupportedTypeYaml)).toThrow(/invalid_enum_value/);
  });

  it("fails when an unknown top-level engine directive is introduced", () => {
    const unknownTopLevelYaml = `
vctPath: "/types/unsupported/v1"
name: "Unknown Directive Attempt"
description: "Tries to set a top-level engine flag"
engineHook: "post_issuance_wasm_pipeline" # Unknown key
claims:
  id:
    type: string
    sd: always_disclosed
`;
    expect(() => parseSchemaYaml(unknownTopLevelYaml)).toThrow(
      /Unrecognized top-level configuration directive/
    );
  });

  it("fails when a top-level claim name uses a reserved protocol name", () => {
    const reservedClaims = [
      "iss",
      "vct",
      "iat",
      "nbf",
      "exp",
      "jti",
      "cnf",
      "status",
      "_sd",
      "_sd_alg",
      "...",
    ];

    for (const reserved of reservedClaims) {
      const maliciousYaml = `
vctPath: "/types/reserved-claim-test/v1"
name: "Reserved Claim Collision Test"
description: "Tries to declare a claim with reserved name"
claims:
  ${reserved}:
    type: string
    sd: selectively_disclosable
`;
      expect(() => parseSchemaYaml(maliciousYaml)).toThrow(
        new RegExp(`Claim definition uses reserved top-level claim name.*${reserved.replace(".", "\\.")}`)
      );
    }
  });
});
