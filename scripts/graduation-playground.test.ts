import { expect, it } from "bun:test";
import { exportJWK, generateKeyPair, importJWK, jwtVerify, SignJWT } from "../apps/issuer/node_modules/jose";
import { loadSchemaFromFile } from "../packages/core/src/index.js";
import record from "../packages/core/tests/fixtures/graduation-comparison-record.json";
import {
  DIPLOMA_COMPARISON_FIELDS,
  GRADUATION_PROFILES,
  GRADUATION_REQUESTS,
} from "../packages/core/tests/fixtures/graduation-comparison.js";
import { buildDcqlQuery, createPlaygroundApp } from "../apps/playground/src/server.js";
import type { PlaygroundDiscoveryResult } from "../apps/playground/src/discovery.js";
import { createApp } from "../apps/issuer/src/app.js";
import { loadIssuerConfig } from "../apps/issuer/src/config.js";
import type { CredentialOfferResponse } from "../apps/issuer/src/routes/offer.js";
import type { Oid4vciIssuerMetadata, SdJwtVcTypeMetadata } from "../apps/issuer/src/services/claims-metadata.js";
import { initializeKeyManager } from "../apps/issuer/src/services/key-manager.js";
import { SessionManager } from "../apps/issuer/src/services/session-manager.js";
import { StatusListService } from "../apps/issuer/src/services/status-list.js";
import { StudentRecordService } from "../apps/issuer/src/services/student-records.js";

const PRE_AUTHORIZED_GRANT = "urn:ietf:params:oauth:grant-type:pre-authorized_code";

function jsonPost(body: unknown): RequestInit {
  return { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) };
}

async function readJson<T>(response: Response): Promise<T> {
  expect(response.status, new URL(response.url || "http://localhost").pathname).toBe(200);
  return (await response.json()) as T;
}

async function redeemSyntheticOffer(
  app: ReturnType<typeof createApp>, base: string, configId: string
): Promise<string> {
  function request(path: string, init: RequestInit) {
    return app(new Request(`${base}${path}`, init));
  }
  const { credential_offer: offer } = await readJson<CredentialOfferResponse>(
    await request("/credential-offer", jsonPost({
      studentId: record.studentId,
      claims: record,
      credential_configuration_id: configId,
    }))
  );
  expect(offer.credential_configuration_ids).toEqual([configId]);

  const { access_token, c_nonce } = await readJson<{ access_token: string; c_nonce: string }>(
    await request("/token", {
      method: "POST",
      body: new URLSearchParams({
        grant_type: PRE_AUTHORIZED_GRANT,
        "pre-authorized_code": offer.grants[PRE_AUTHORIZED_GRANT]["pre-authorized_code"],
      }),
    })
  );
  const holder = await generateKeyPair("ES256", { extractable: true });
  const proof = await new SignJWT({ aud: base, nonce: c_nonce })
    .setIssuedAt()
    .setProtectedHeader({
      alg: "ES256", typ: "openid-credential-proof+jwt", jwk: await exportJWK(holder.publicKey),
    })
    .sign(holder.privateKey);
  const credentialRequest = jsonPost({
    credential_configuration_id: configId,
    proofs: { jwt: [proof] },
  });
  credentialRequest.headers = { ...credentialRequest.headers, Authorization: `Bearer ${access_token}` };
  const { credentials } = await readJson<{ credentials: Array<{ credential: string }> }>(
    await request("/credential", credentialRequest)
  );
  return credentials[0].credential;
}

it("matches the active graduation type, required inputs, and forwarded custom DCQL across profiles", async () => {
  let issuerApp: ReturnType<typeof createApp>;
  const issuer = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch: (req) => issuerApp(req) });
  const base = issuer.url.origin;
  const forwarded: unknown[] = [];
  // This verifier stub captures session configuration only; it never verifies a presentation.
  const verifier = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    async fetch(req) {
      if (new URL(req.url).pathname !== "/verification-session/create" || req.method !== "POST") {
        return new Response(null, { status: 404 });
      }
      const { core_flow } = (await req.json()) as { core_flow: { dcql_query: unknown } };
      forwarded.push(core_flow.dcql_query);
      return Response.json({
        sessionId: crypto.randomUUID(),
        fullAuthorizationRequestUrl: "openid4vp://authorize?client_id=test",
      });
    },
  });

  try {
    for (const profile of GRADUATION_PROFILES) {
      const config = loadIssuerConfig({
        NODE_ENV: "test",
        SCHEMA_PATH: profile.schemaPath,
        ISSUER_BASE_URL: base,
        VCT_BASE_URL: base,
        SIGNING_ALGORITHM: "ES256",
        ISSUER_IDENTIFIER_MODE: "did",
        ISSUER_DID: `did:web:127.0.0.1%3A${issuer.port}`,
        ISSUER_PRIVATE_KEY_JWK: undefined,
        STATUS_LIST_PATH: undefined,
        ENABLE_LEGACY_VC_FORMAT: "false",
      });
      const schema = await loadSchemaFromFile(config.schemaPath);
      const keys = await initializeKeyManager(config);
      issuerApp = createApp(config, keys, schema,
        new SessionManager(), new StudentRecordService(), new StatusListService());

      const metadata = await readJson<Oid4vciIssuerMetadata>(
        await fetch(`${base}/.well-known/openid-credential-issuer`)
      );
      const [configId] = Object.keys(metadata.credential_configurations_supported);
      expect(Object.keys(metadata.credential_configurations_supported)).toEqual([profile.configurationId]);
      const { vct } = metadata.credential_configurations_supported[configId];
      const expectedVct = `${base}${profile.vctPath}`;
      expect(vct).toBe(expectedVct);
      expect(configId).not.toBe(vct);

      const typeMetadata = await readJson<SdJwtVcTypeMetadata>(await fetch(expectedVct));
      expect(typeMetadata.vct).toBe(vct);
      const formResponse = await fetch(`${base}/single-issue`);
      expect(formResponse.status).toBe(200);
      const formHtml = await formResponse.text();

      const compact = await redeemSyntheticOffer(issuerApp, base, configId);
      const { payload } = await jwtVerify(compact.split("~")[0], await importJWK(keys.publicKeyJwk, "ES256"), {
        algorithms: ["ES256"], issuer: config.issuerDid, typ: "dc+sd-jwt",
      });
      expect(payload.vct).toBe(vct);
      expect(payload.studentId).toBe(record.studentId);
      expect(payload.fullName).toBe(record.fullName);

      const playground = createPlaygroundApp({
        port: 3001,
        issuerBaseUrl: base,
        vctUrl: `${base}/types/graduation-record/v1`, // Default fallback must not mask discovery.
        waltidBase: verifier.url.origin,
        verifierPublicUrl: verifier.url.origin,
        logsDir: "/tmp", // No status polling or evidence persistence in this test.
      });
      const discovery = await readJson<PlaygroundDiscoveryResult>(
        await playground(new Request("http://localhost/api/discovery"))
      );
      expect(discovery.vct).toBe(vct);
      expect(discovery.credentialName).toBe(typeMetadata.name);
      const portalResponse = await playground(new Request("http://localhost/"));
      expect(portalResponse.status).toBe(200);
      const labels = (await portalResponse.text()).match(/<label class="claim-label">[\s\S]*?<\/label>/g);

      for (const field of DIPLOMA_COMPARISON_FIELDS) {
        const path = ["papers", "diploma", field];
        const pathKey = path.join(".");
        const input = formHtml.match(/<input\b[^>]*>/g)?.find((tag) => tag.includes(`data-claim-path="${pathKey}"`));
        expect(input).toMatch(/\srequired\s/);
        expect(typeMetadata.claims?.find((claim) => claim.path.join(".") === pathKey)).toMatchObject({
          path, mandatory: true, sd: profile.metadataSd,
        });
        expect(discovery.claims.find((claim) => claim.pathKey === pathKey)).toMatchObject({
          path, mandatory: true, sdPolicy: profile.diplomaFieldSd,
        });
        const label = labels?.find((item) => item.includes(`data-path="${pathKey}"`));
        expect(label).toContain(profile.metadataSd === "always" ? "badge-sd" : "badge-always");
      }

      for (const request of GRADUATION_REQUESTS) {
        const paths = request.fields.map((field) => ["papers", request.section, field]);
        const selectedPaths = paths.map((path) =>
          discovery.claims.find((claim) => claim.pathKey === path.join("."))!.path
        );
        const query = buildDcqlQuery(discovery.vct, selectedPaths);
        const count = forwarded.length;
        await readJson(await playground(new Request("http://localhost/api/session", jsonPost({ dcql_query: query }))));
        expect(forwarded).toHaveLength(count + 1);
        expect(forwarded.at(-1)).toEqual({ credentials: [{
          id: expect.any(String),
          format: "dc+sd-jwt",
          meta: { vct_values: [payload.vct] },
          claims: paths.map((path) => ({ path })),
        }] });
      }
    }
  } finally {
    await Promise.all([issuer.stop(true), verifier.stop(true)]);
  }
});
