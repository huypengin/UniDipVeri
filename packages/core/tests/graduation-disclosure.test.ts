import { beforeAll, describe, expect, it } from "bun:test";
import { createHash } from "node:crypto";
import { SDJwtInstance } from "@sd-jwt/core";
import { importJWK, jwtVerify } from "jose";
import { generateKeyPair, issueSdJwtVc, loadSchemaFromFile } from "../src/index.js";
import type { SigningAlgorithm } from "../src/index.js";
import record from "./fixtures/graduation-comparison-record.json";
import { GRADUATION_PROFILES, GRADUATION_REQUESTS } from "./fixtures/graduation-comparison.js";

const ALGORITHMS: SigningAlgorithm[] = ["ES256", "EdDSA", "ES384"];
const ISSUER = "https://issuer.example.test";

for (const alg of ALGORITHMS) {
  describe(`Graduation record verified presentations (${alg})`, () => {
    let sdJwt: SDJwtInstance<Record<string, unknown>>;
    const credentials = new Map<string, string>();

    beforeAll(async () => {
      const { publicKeyJwk, privateKeyJwk } = await generateKeyPair(alg);
      const publicKey = await importJWK(publicKeyJwk, alg);
      sdJwt = new SDJwtInstance({
        hasher: (data, algorithm) => createHash(algorithm)
          .update(typeof data === "string" ? data : new Uint8Array(data))
          .digest(),
        verifier: async (data, signature) => {
          await jwtVerify(`${data}.${signature}`, publicKey, {
            algorithms: [alg], issuer: ISSUER, typ: "dc+sd-jwt",
          });
          return true;
        },
      });
      for (const profile of GRADUATION_PROFILES) {
        const schema = await loadSchemaFromFile(profile.schemaPath);
        const issued = await issueSdJwtVc(record, schema, {
          issuer: ISSUER, signingKey: { alg, privateKey: privateKeyJwk },
        });
        credentials.set(profile.name, issued.compact);
      }
    });

    for (const profile of GRADUATION_PROFILES) {
      it(`verifies the complete synthetic record, including the course grade, under ${profile.name}`, async () => {
        const { payload } = await sdJwt.verify(credentials.get(profile.name)!);
        expect(payload.papers).toEqual(record.papers);
      });

      for (const request of GRADUATION_REQUESTS) {
        it(`verifies the readable claims for ${request.name} under ${profile.name}`, async () => {
          const leaves = Object.fromEntries(request.fields.map((field) => [field, true]));
          const frame = { papers: { [request.section]: leaves } };
          // The library includes ancestor disclosures. This is not a real wallet's selection.
          const presentation = await sdJwt.present(credentials.get(profile.name)!, frame);
          const { payload } = await sdJwt.verify(presentation);
          expect(payload.vct).toBe(`${ISSUER}${profile.vctPath}`);
          expect(payload.studentId).toBe(record.studentId);
          expect(payload.fullName).toBe(record.fullName);

          const { diploma, transcript } = record.papers;
          if (request.section === "transcript") {
            // The verifier drops unopened array element markers, leaving an empty container.
            expect(payload.papers).toEqual({
              transcript: {
                transcriptId: transcript.transcriptId,
                cumulativeGPA: transcript.cumulativeGPA,
                courses: [],
              },
            });
          } else {
            const { major, degreeName, graduationDate } = diploma;
            const revealsTitleAndDate = profile.name === "v1" || request.fields.length > 1;
            expect(payload.papers).toEqual({ diploma: revealsTitleAndDate
              ? { major, degreeName, graduationDate }
              : { major } });
          }
        });
      }
    }
  });
}
