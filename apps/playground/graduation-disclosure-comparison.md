# Graduation record disclosure comparison

The automated comparison uses the same [synthetic record](../../packages/core/tests/fixtures/graduation-comparison-record.json) and requested paths under two issuer policies. The saved wallet sessions are reported separately below. `degreeName` and `graduationDate` are required at issuance in both profiles. The diploma object remains selectively disclosable in both. The comparison profile is opt-in; it does not replace v1 or v2.

| `SCHEMA_PATH` (relative to app repository root) | OID4VCI configuration ID | VCT path |
| --- | --- | --- |
| `schemas/graduation-record.v1.yaml` | `graduation_record_sd_jwt_vc` | `/types/graduation-record/v1` |
| `schemas/graduation-record.diploma-selective.yaml` | `graduation_record_diploma_selective_sd_jwt_vc` | `/types/graduation-record-diploma-selective/v1` |

The offer uses the **configuration ID**. DCQL uses the **absolute VCT** advertised in issuer discovery and found in the signed credential, not the configuration ID.

## Reproduce the automated checks

From the writable application checkout, use Bun from `devenv shell` if it is not on your PATH:

```sh
bun install --frozen-lockfile
(cd packages/core && bun test tests/schema.test.ts tests/graduation-disclosure.test.ts)
(cd apps/issuer && bun test tests/discovery.test.ts)
bun run test:graduation-playground
(cd apps/playground && bun test tests/dcql.test.ts tests/discovery.test.ts)
bun run typecheck
bun run test
```

The cross-workspace test loads one profile at a time through the issuer's `SCHEMA_PATH` configuration and uses fresh issuer state. It redeems an offer with a generated ES256 holder proof, checks the issued signature and `vct`, checks type metadata and the required HTML inputs, and checks the Playground discovery response and the rendered policy badges. It submits each query to the Playground's custom session endpoint and checks the outgoing query at a loopback verifier stub. Run it locally with `bun run test:graduation-playground`. Regular CI runs it as a separate step; the Walt.id interoperability workflow uses the real verifier instead.

## Automated outcomes

Application baseline: `02c1469f4b38d3a66e070944f13eecc15ae582df`. The local comparison implementation is tracked at `c452b9ef44b57c2748a8aabccdac0b2ce55bf39e`; this does not establish the revision deployed during the wallet sessions. The v1 schema blob is byte-identical to the one at `66904646f7e5c65ebb52ca26bc15c10de3617bef`. Bun `1.4.2` with the tracked `bun.lock`. The baseline passed 462 tests; the comparison passed 491 workspace tests plus the cross-workspace test. Workspace typecheck passed.

| Evidence | Request | v1 | Diploma-selective |
| --- | --- | --- | --- |
| Automated: verified payload | `papers.diploma.major` | Major, degree title, and graduation date readable | Major readable; title and date absent |
| Automated: verified payload | `papers.diploma.major`, `papers.diploma.degreeName`, `papers.diploma.graduationDate` | All three readable | All three readable |
| Automated: verified payload | `papers.transcript.cumulativeGPA` | GPA and transcript ID readable; empty `courses` array, no course grades or diploma fields | Same as v1 |
| Automated: issuer and Playground | Same three path sets | `degreeName` and `graduationDate` required; Playground marks them **Always** (within the disclosed diploma); query uses v1 VCT | Both required; Playground marks them **Selective**; query uses comparison VCT |

In every automated verified payload, `fullName` and `studentId` were readable directly. An empty `courses` array is not evidence of any readable course details: the library drops unopened array element markers. The profile does not hide all personal data.

**Automated verifier:** `@sd-jwt/core` `0.23.0` selected disclosures by presentation frame, including ancestors. It verified the SD-JWT with a `jose` signature callback pinned to the fresh test issuer key and expected issuer, algorithm and `typ`. Both profiles passed with ES256, EdDSA, and ES384. No wallet, key-binding JWT, or status checking was used in these paired presentations. Separately, the Playground emitted cross-device session requests with the standard signature and IETF status-list (value `0`) policies to a stub that captured the query but did not verify a presentation.

## Saved wallet sessions — Paradym 1.24.0

The wallet version was supplied by the experiment operator. These observations come from six saved sessions; nothing was rerun. Run labels are assigned by verifier `creationDate` (UTC), not by directory name.

**Verifier and configuration.** Walt.id Verifier API 2; deployed version unknown. The repository deployment pins `1.2.0`, but the session exports do not establish which build ran. All six exports show the same policy configuration: cross-device OpenID4VP via `request_uri` with `direct_post`, credential signature and IETF status-list check (required value `0`), and SD-JWT presentation checks for audience, key-binding signature, nonce, `sd_hash`, key-binding freshness, expiration, not-before, and transaction-data hashes. The credential signature algorithm was ES256 in all six. The deployed application revision(s) are unknown.

**Fixture and pairing.** The exact wallet fixture and its provenance are unknown. The disclosed name and student ID do not match the repository's automated fixture. The saved outputs do show that the credentials use the same name and student ID across profiles, and that values for academic fields readable in both profiles match. Each profile's three sessions reused one issued credential. The two profiles used different `did:web` issuer identifiers, so these sessions do not establish that only the disclosure policy changed between deployments.

### Session results

All requests specified `dc+sd-jwt`. `V1` stands for the recorded VCT with path `/issuer/types/graduation-record/v1`; `DS` stands for `/issuer/types/graduation-record-diploma-selective/v1`. Origins are omitted here, but the full requested and presented VCT strings were compared and matched in each row. Readable paths below list academic leaves; `fullName` and `studentId` were also readable in **every** row. JWT metadata and digest placeholders are not counted as academic claims.

| Run | Session created (UTC) | Requested / presented VCT | Actual DCQL claim paths (in request order) | Verifier verdict | Readable academic paths | Evidence |
| --- | --- | --- | --- | --- | --- | --- |
| Run 01 | `2026-12-06T23:25:34.225294758Z` | V1 / V1 | `["papers","diploma","major"]` | `SUCCESSFUL` | `papers.diploma.major`, `papers.diploma.degreeName`, `papers.diploma.graduationDate` | Q, V, P; A shows title and date nested under `diploma` |
| Run 02 | `2026-12-06T23:27:25.230096717Z` | V1 / V1 | `["papers","diploma","degreeName"]`, `["papers","diploma","major"]`, `["papers","diploma","graduationDate"]` | `SUCCESSFUL` | `papers.diploma.degreeName`, `papers.diploma.major`, `papers.diploma.graduationDate` | Q, V, P; A shows title and date nested under `diploma`, not as separate disclosures |
| Run 03 | `2026-12-06T23:28:12.117840169Z` | V1 / V1 | `["papers","transcript","cumulativeGPA"]` | `SUCCESSFUL` | `papers.transcript.cumulativeGPA`, `papers.transcript.transcriptId` | Q, V, P; A shows transcript ID and course digest markers nested under `transcript` |
| Run 04 | `2026-12-06T23:32:28.315182878Z` | DS / DS | `["papers","diploma","major"]` | `SUCCESSFUL` | `papers.diploma.major`; title and date absent from the reconstructed payload | Q, V, P; A lists major and the diploma disclosure |
| Run 05 | `2026-12-06T23:33:01.136168429Z` | DS / DS | `["papers","diploma","degreeName"]`, `["papers","diploma","major"]`, `["papers","diploma","graduationDate"]` | `SUCCESSFUL` | `papers.diploma.degreeName`, `papers.diploma.major`, `papers.diploma.graduationDate` | Q, V, P; A lists title and date as separate disclosures |
| Run 06 | `2026-12-06T23:33:38.513644833Z` | DS / DS | `["papers","transcript","cumulativeGPA"]` | `SUCCESSFUL` | `papers.transcript.cumulativeGPA`, `papers.transcript.transcriptId` | Q, V, P; A shows transcript ID and course digest markers nested under `transcript` |

- **Q — Request:** `verifier-response.json` → `authorizationRequest.dcql_query`; agrees with `setup.core_flow.dcql_query` in each session.
- **V — Verdict:** `verifier-response.json` → `status` and `policy_results.overallSuccess` (`true` in all six). The credential signature and status policies and the reported presentation validations passed.
- **P — Reconstructed payload:** `verifier-response.json` → `presented_credentials[queryId][0].credentialData`, also present at `presented_presentations[queryId].credential.credentialData`. This is the verifier's reconstructed credential for the successful presentation, not an independent re-verification. The signature policy's `result.verified_data` matches the original signed payload before reconstruction; it is not the source for readable nested paths.
- **A — Display-oriented audit:** `audit-summary.md` → “Disclosed Credential Claims” lists the supplied disclosures and any readable fields nested in them. It is not a screenshot or a complete payload. For example, `fullName` and `studentId` are not listed there but are directly present in the signed and reconstructed payloads. Exact browser rendering was not captured; an omitted display row alone does not prove a field was concealed.

**Coverage and extra disclosures.** All six planned profile/request combinations are present in the inspected logs; no missing cases, requested/presented VCT mismatches, verifier failures, or missing requested claims were found. Run 01 also exposed the unrequested title and graduation date inside the disclosed diploma; Run 04 did not. Both GPA-only runs exposed the unrequested transcript ID. In those two runs, the reconstructed `papers.transcript.courses` array was empty, and no course grades or diploma fields were readable. Course markers in the transcript disclosure are not readable course details. Every run additionally exposed the unrequested name and student ID. The logs do not establish whether other attempts took place or whether the wallet refused any requests that never reached the verifier.

## Repeat with a real wallet

1. Use an isolated demo environment reachable by the wallet and verifier over HTTPS. Record the application revision, wallet name/version, verifier version and policy configuration, issuer identifier, and signing algorithm. Keep these fixed across both runs; use a dedicated test issuer identity and signing key managed outside the repository. Use only the synthetic record: the demo issuer has unauthenticated issuance and admin endpoints.
2. For the first run, set `SCHEMA_PATH="$PWD/schemas/graduation-record.v1.yaml"` from the repo root and start the issuer with `bun run dev:issuer`. Use the same issuer and VCT base URLs for both runs, and configure the Playground (`bun run dev:playground`) with `ISSUER_BASE_URL`, `WALTID_BASE`, and `VERIFIER_PUBLIC_URL` pointing to the demo services. See the [Playground setup](README.md#configuration). Confirm discovery returns the expected VCT before relying on the Playground; its fallback is v1-shaped if it cannot load type metadata.
3. In `/single-issue`, enter the exact synthetic record, including its course and grade. Check that title and date are required. Create a **fresh** offer, redeem it with the wallet, and verify that the signed credential `vct` agrees with issuer discovery. Do not export the credential or offer into the run notes.
4. In the Playground, clear the default selection and select exactly the paths from each row below. Create a fresh verification session for each case. Inspect the actual `dcql_query` sent to the verifier (or its authorization request), not just the checkbox labels or UI preview. Confirm `format` is `dc+sd-jwt`, `meta.vct_values` contains the active absolute VCT, and `claims` contains one `{ "path": [...] }` per path shown. Mark the session ID and query credential ID as ephemeral; neither identifies the credential type.

   | Case | `path` arrays |
   | --- | --- |
   | Major only | `["papers","diploma","major"]` |
   | Major, title, and date | `["papers","diploma","major"]`, `["papers","diploma","degreeName"]`, `["papers","diploma","graduationDate"]` |
   | GPA only | `["papers","transcript","cumulativeGPA"]` |

5. Record the verifier outcome, the UI's displayed fields, and, separately, the readable paths in the **verified reconstructed payload**. Include any extra claims, refusal, or inability to inspect the payload. A filtered UI is not proof that omitted fields were concealed. Do not count digest placeholders as readable data.
6. Restart the issuer with `SCHEMA_PATH="$PWD/schemas/graduation-record.diploma-selective.yaml"` and isolate the second run from prior wallet credentials and sessions. Repeat with the same fixture, verifier and paths. Keep only a sanitized summary. The Playground can persist raw session evidence; set `LOGS_DIR` to a private temporary directory outside the repository and remove the raw evidence after inspection. Do not retain live tokens, reusable offers, or keys in the deliverables.
