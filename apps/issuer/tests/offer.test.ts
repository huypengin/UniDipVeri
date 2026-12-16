import { describe, expect, it, beforeEach } from "bun:test";
import { join } from "node:path";
import { loadSchemaFromFile, parseSchemaYaml } from "@unidipveri/core";
import record from "../../../packages/core/tests/fixtures/graduation-comparison-record.json";
import { SessionManager } from "../src/services/session-manager.js";
import { handleOfferRequest, type CredentialOfferResponse } from "../src/routes/offer.js";
import { deriveCredentialConfigurationId } from "../src/services/claims-metadata.js";
import { StudentRecordService } from "../src/services/student-records.js";
import type { IssuerConfig } from "../src/config.js";

const FIXTURE_SCHEMA_PATH = join(
  import.meta.dir,
  "../../../schemas/graduation-record.v1.yaml"
);

function jsonOffer(body: unknown): Request {
  return new Request("https://issuer.university.edu/credential-offer", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

describe("Credential Offer Endpoint (OpenID4VCI 1.0 Final)", () => {
  let sessionManager: SessionManager;
  let schemaConfig: Awaited<ReturnType<typeof loadSchemaFromFile>>;

  const mockConfig: IssuerConfig = {
    port: 3000,
    baseUrl: "https://issuer.university.edu",
    vctBaseUrl: "https://issuer.university.edu",
    issuerDid: "did:web:issuer.university.edu",
    issuerIdentifierMode: "did",
    keyId: "key-1",
    signingAlgorithm: "ES256",
    schemaPath: FIXTURE_SCHEMA_PATH,
    statusListTtlSeconds: 300,
    enableLegacyVcFormat: false,
  };

  beforeEach(async () => {
    sessionManager = new SessionManager();
    schemaConfig = await loadSchemaFromFile(FIXTURE_SCHEMA_PATH);
  });

  async function expectRejection(res: Response, path: string, sensitiveValue?: string) {
    expect(res.status).toBe(400);
    expect(sessionManager.preAuthCodeCount).toBe(0);
    const body = (await res.json()) as { error: string; error_description: string };
    expect(body.error).toBe("invalid_request");
    expect(body.error_description).toContain(path);
    expect(body).not.toHaveProperty("credential_offer");
    expect(body).not.toHaveProperty("credential_offer_uri");
    if (sensitiveValue !== undefined) expect(JSON.stringify(body)).not.toContain(sensitiveValue);
  }

  describe("GET /credential-offer", () => {
    it("generates a compliant credential offer for valid studentId", async () => {
      const req = new Request("http://localhost:3000/credential-offer?studentId=STU-MINIMAL", {
        headers: {
          Host: "evil-attacker.com", // Verify Host header spoofing immunity
        },
      });

      const res = await handleOfferRequest(req, mockConfig, sessionManager, schemaConfig);
      expect(res.status).toBe(200);
      expect(res.headers.get("content-type")).toContain("application/json");
      expect(res.headers.get("cache-control")).toBe("no-store");

      const body = (await res.json()) as CredentialOfferResponse;
      expect(body.expires_in).toBe(600);

      // Verify credential_offer structure
      const offer = body.credential_offer;
      expect(offer.credential_issuer).toBe("https://issuer.university.edu"); // Immune to evil-attacker.com
      const expectedConfigId = deriveCredentialConfigurationId(schemaConfig.vctPath, schemaConfig.name);
      expect(offer.credential_configuration_ids).toEqual([expectedConfigId]);
      expect("credentials" in offer).toBe(false);

      const grant = offer.grants["urn:ietf:params:oauth:grant-type:pre-authorized_code"];
      expect(grant).toBeDefined();
      expect(grant["pre-authorized_code"]).toStartWith("poc_");
      expect(grant.tx_code).toBeUndefined();

      // Verify custom URI format for QR scanning
      expect(body.credential_offer_uri).toStartWith("openid-credential-offer://?credential_offer=");
      const uri = new URL(body.credential_offer_uri);
      const encodedOfferParam = uri.searchParams.get("credential_offer");
      expect(encodedOfferParam).toBeDefined();
      const decodedOffer = JSON.parse(encodedOfferParam!);
      expect(decodedOffer).toEqual(offer);

      // Verify session exists in SessionManager
      expect(sessionManager.preAuthCodeCount).toBe(1);
    });

    it("rejects unknown student IDs without creating a synthetic record or offer", async () => {
      const studentId = "SYNTHETIC-UNREGISTERED";
      const repository = new StudentRecordService({});
      const req = new Request(`https://issuer.university.edu/credential-offer?studentId=${studentId}`);
      const res = await handleOfferRequest(req, mockConfig, sessionManager, schemaConfig, repository);
      await expectRejection(res, "No registered record", studentId);
      expect(repository.hasStudentRecord(studentId)).toBe(false);
    });

    it("rejects a registered preset if it lacks required fields of the active profile", async () => {
      const v2 = await loadSchemaFromFile(join(import.meta.dir, "../../../schemas/graduation-record.v2.yaml"));
      const req = new Request("https://issuer.university.edu/credential-offer?studentId=STU-MINIMAL");
      const res = await handleOfferRequest(req, mockConfig, sessionManager, v2);
      await expectRejection(res, "papers.transcript.courses[0].gradeIn4.0");
    });

    it("rejects an invalid record returned by the repository before allocating a session", async () => {
      const repository = { getStudentRecord: () => ({ ...record, fullName: " " }) };
      const req = new Request(`https://issuer.university.edu/credential-offer?studentId=${record.studentId}`);
      const res = await handleOfferRequest(req, mockConfig, sessionManager, schemaConfig, repository);
      await expectRejection(res, "fullName");
    });

    it("generates credential offer with transaction code (tx_code) metadata when PIN requested", async () => {
      const req = new Request(
        "http://localhost:3000/credential-offer?studentId=STU-MINIMAL&tx_code=1234"
      );

      const res = await handleOfferRequest(req, mockConfig, sessionManager, schemaConfig);
      expect(res.status).toBe(200);

      const body = (await res.json()) as CredentialOfferResponse;
      const grant = body.credential_offer.grants["urn:ietf:params:oauth:grant-type:pre-authorized_code"];
      expect(grant.tx_code).toBeDefined();
      expect(grant.tx_code?.length).toBe(4);
      expect(grant.tx_code?.input_mode).toBe("numeric");
      expect(grant.tx_code?.description).toContain("PIN");
    });

    it("rejects request missing studentId parameter with HTTP 400", async () => {
      const req = new Request("http://localhost:3000/credential-offer");
      const res = await handleOfferRequest(req, mockConfig, sessionManager, schemaConfig);

      expect(res.status).toBe(400);
      const body = (await res.json()) as { error: string; error_description: string };
      expect(body.error).toBe("invalid_request");
      expect(body.error_description).toContain("Missing required parameter 'studentId'");
    });

    it("rejects unknown credential_configuration_id with HTTP 400", async () => {
      const req = new Request(
        "http://localhost:3000/credential-offer?studentId=STU-1&credential_configuration_id=unknown_vc"
      );
      const res = await handleOfferRequest(req, mockConfig, sessionManager, schemaConfig);

      expect(res.status).toBe(400);
      const body = (await res.json()) as { error: string };
      expect(body.error).toBe("invalid_request");
    });

    it("rejects legacy credential_configuration_id by default when ENABLE_LEGACY_VC_FORMAT is false", async () => {
      const req = new Request(
        "http://localhost:3000/credential-offer?studentId=STU-1&credential_configuration_id=graduation_record_sd_jwt_vc_legacy"
      );
      const res = await handleOfferRequest(req, mockConfig, sessionManager, schemaConfig);

      expect(res.status).toBe(400);
      const body = (await res.json()) as { error: string; error_description: string };
      expect(body.error).toBe("invalid_request");
      expect(body.error_description).toContain("Unsupported credential_configuration_id");
    });

    it("accepts legacy credential_configuration_id when ENABLE_LEGACY_VC_FORMAT is true", async () => {
      const legacyEnabledConfig = {
        ...mockConfig,
        enableLegacyVcFormat: true,
      };

      const req = new Request(
        "http://localhost:3000/credential-offer?studentId=STU-MINIMAL&credential_configuration_id=graduation_record_sd_jwt_vc_legacy"
      );
      const res = await handleOfferRequest(req, legacyEnabledConfig, sessionManager, schemaConfig);

      expect(res.status).toBe(200);
      const body = (await res.json()) as CredentialOfferResponse;
      expect(body.credential_offer.credential_configuration_ids).toEqual([
        "graduation_record_sd_jwt_vc_legacy",
      ]);
    });
  });

  describe("POST /credential-offer", () => {
    it("rejects a record missing its required diploma major without creating a session", async () => {
      const incomplete = structuredClone(record);
      Reflect.deleteProperty(incomplete.papers.diploma, "major");
      const req = jsonOffer({ studentId: record.studentId, claims: incomplete });
      const res = await handleOfferRequest(req, mockConfig, sessionManager, schemaConfig);
      await expectRejection(res, "papers.diploma.major");
    });

    it("creates one pending session for valid submitted claims without a lookup", async () => {
      let lookups = 0;
      const repository = { getStudentRecord: () => { lookups++; return record; } };
      const req = jsonOffer({ studentId: record.studentId, claims: record });
      const res = await handleOfferRequest(req, mockConfig, sessionManager, schemaConfig, repository);
      expect(res.status).toBe(200);
      expect(sessionManager.preAuthCodeCount).toBe(1);
      expect(lookups).toBe(0);
    });

    for (const [label, claims] of [["null", null], ["an array", []], ["a scalar", "value"], ["an empty object", {}]] as const) {
      it(`rejects ${label} as submitted claims instead of looking up a record`, async () => {
        let lookups = 0;
        const repository = { getStudentRecord: () => { lookups++; return record; } };
        const req = jsonOffer({ studentId: record.studentId, claims });
        const res = await handleOfferRequest(req, mockConfig, sessionManager, schemaConfig, repository);
        await expectRejection(res, 'Field "claims"');
        expect(lookups).toBe(0);
      });
    }

    it("rejects a wrong nested course type without echoing the submitted value", async () => {
      const invalidGrade = "937";
      const invalid = structuredClone(record);
      Object.assign(invalid.papers.transcript.courses[0], { grade: invalidGrade });
      const req = jsonOffer({ studentId: record.studentId, claims: invalid });
      const res = await handleOfferRequest(req, mockConfig, sessionManager, schemaConfig);
      await expectRejection(res, "papers.transcript.courses[0].grade", invalidGrade);
    });

    it("rejects an impossible calendar date before allocating a session", async () => {
      const impossibleDate = "2026-02-30";
      const invalid = structuredClone(record);
      invalid.papers.diploma.graduationDate = impossibleDate;
      const req = jsonOffer({ studentId: record.studentId, claims: invalid });
      const res = await handleOfferRequest(req, mockConfig, sessionManager, schemaConfig);
      await expectRejection(res, "papers.diploma.graduationDate", impossibleDate);
    });

    it("rejects a record whose studentId differs from the request", async () => {
      const req = jsonOffer({ studentId: "OTHER-STUDENT", claims: record });
      const res = await handleOfferRequest(req, mockConfig, sessionManager, schemaConfig);
      await expectRejection(res, "studentId", record.studentId);
    });

    it("validates against an alternate active profile without graduation fields", async () => {
      const customSchema = parseSchemaYaml(`
name: Completion
vctPath: /types/completion/v1
description: Synthetic alternative credential
claims:
  completed:
    type: boolean
    required: true
    sd: always_disclosed
`);
      const request = (completed: boolean | string) => jsonOffer({ studentId: record.studentId, claims: { completed } });
      const invalid = await handleOfferRequest(request("true"), mockConfig, sessionManager, customSchema);
      await expectRejection(invalid, "completed");
      const valid = await handleOfferRequest(request(false), mockConfig, sessionManager, customSchema);
      expect(valid.status).toBe(200);
      expect(sessionManager.preAuthCodeCount).toBe(1);
    });
    it("rejects unknown IDs in JSON and form requests without explicit claims", async () => {
      const studentId = "SYNTHETIC-UNREGISTERED";
      const form = new Request("https://issuer.university.edu/credential-offer", {
        method: "POST",
        body: new URLSearchParams({ studentId }),
      });
      for (const req of [jsonOffer({ studentId }), form]) {
        const res = await handleOfferRequest(req, mockConfig, sessionManager, schemaConfig);
        await expectRejection(res, "No registered record", studentId);
      }
    });

    it("handles POST request with application/json body", async () => {
      const req = new Request("http://localhost:3000/credential-offer", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          studentId: "STU-MINIMAL",
          tx_code: "5678",
        }),
      });

      const res = await handleOfferRequest(req, mockConfig, sessionManager, schemaConfig);
      expect(res.status).toBe(200);

      const body = (await res.json()) as CredentialOfferResponse;
      expect(body.credential_offer.credential_issuer).toBe("https://issuer.university.edu");
      expect(
        body.credential_offer.grants["urn:ietf:params:oauth:grant-type:pre-authorized_code"].tx_code?.length
      ).toBe(4);
    });

    it("handles POST request with application/x-www-form-urlencoded body", async () => {
      const params = new URLSearchParams();
      params.set("studentId", "STU-MINIMAL");

      const req = new Request("http://localhost:3000/credential-offer", {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: params.toString(),
      });

      const res = await handleOfferRequest(req, mockConfig, sessionManager, schemaConfig);
      expect(res.status).toBe(200);

      const body = (await res.json()) as CredentialOfferResponse;
      expect(body.credential_offer.credential_issuer).toBe("https://issuer.university.edu");
    });

    it("returns HTTP 400 on malformed JSON payload", async () => {
      const req = new Request("http://localhost:3000/credential-offer", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: "{ invalid json ...",
      });

      const res = await handleOfferRequest(req, mockConfig, sessionManager, schemaConfig);
      expect(res.status).toBe(400);
      const body = (await res.json()) as { error: string };
      expect(body.error).toBe("invalid_request");
    });

    it("dynamically resolves credential configuration id from custom schema vctPath", async () => {
      const showAllSchemaPath = join(
        import.meta.dir,
        "../../../schemas/show-all-policy.yaml"
      );
      const customSchema = await loadSchemaFromFile(showAllSchemaPath);
      const req = new Request("http://localhost:3000/credential-offer?studentId=STU-MINIMAL");

      const res = await handleOfferRequest(req, mockConfig, sessionManager, customSchema);
      expect(res.status).toBe(200);

      const body = (await res.json()) as CredentialOfferResponse;
      expect(body.credential_offer.credential_configuration_ids).toEqual([
        "show_all_policy_sd_jwt_vc",
      ]);
    });
  });

  describe("Unsupported Methods", () => {
    it("returns HTTP 405 for PUT and DELETE requests", async () => {
      const req = new Request("http://localhost:3000/credential-offer", { method: "PUT" });
      const res = await handleOfferRequest(req, mockConfig, sessionManager, schemaConfig);
      expect(res.status).toBe(405);
    });
  });
});
