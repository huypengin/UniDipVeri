# UniDipVeri

[![CI](https://github.com/huypengin/unidipveri/actions/workflows/ci.yaml/badge.svg)](https://github.com/huypengin/unidipveri/actions/workflows/ci.yaml)
[![License: MIT](https://img.shields.io/badge/License-MIT-red.svg)](LICENSE)
[![Built with devenv](https://devenv.sh/assets/devenv-badge.svg)](https://devenv.sh)
[![Built with Nix](https://img.shields.io/static/v1?logo=nixos&logoColor=white&label=&message=Built%20with%20Nix&color=41439a)](https://builtwithnix.org)
[![TypeScript 5.x](https://img.shields.io/badge/TypeScript-5.x-blue?logo=typescript)](https://www.typescriptlang.org/)
[![Runtime: Bun](https://img.shields.io/badge/Runtime-Bun-white?logo=bun)](https://bun.sh/)
[![SD-JWT: RFC 9901](https://img.shields.io/badge/SD--JWT-RFC%209901-green)](https://datatracker.ietf.org/doc/rfc9901/)
[![SD-JWT VC: draft-19](https://img.shields.io/badge/SD--JWT%20VC-draft--19-green)](https://datatracker.ietf.org/doc/draft-ietf-oauth-sd-jwt-vc/)
[![OpenID4VCI: 1.0 Final](https://img.shields.io/badge/OpenID4VCI-1.0%20Final-green)](https://openid.net/specs/openid-4-verifiable-credential-issuance-1_0.html)

**UniDipVeri** is a reference implementation of an SD-JWT Verifiable Credential ecosystem for academic credentials (diplomas, transcripts, course records). It implements **IETF RFC 9901 (Selective Disclosure for JWTs)** and **draft-ietf-oauth-sd-jwt-vc-19**, issues credentials over the **OpenID4VCI Pre-Authorized Code flow (1.0 Final)**, supports revocation with an **IETF Token Status List** (`draft-ietf-oauth-status-list-21`), and demonstrates end-to-end verification through a **Playground showcase** backed by the [walt.id](https://walt.id) verifier.

> **Status: research / reference prototype, not production software.**
> It does not claim conformance with the OpenID4VC High Assurance Interoperability Profile (HAIP) or with any official conformance suite. See [Known Limitations](#known-limitations) before deploying anything.

---

## Key Features

- **Selective disclosure (RFC 9901)**: Each selectively disclosable claim gets a salt from a CSPRNG (≥ 128 bits). Hidden claims are replaced by digests in sorted `_sd` arrays, or by `{"...": "<digest>"}` markers for array elements. Digest algorithms available: SHA-256 (default), SHA-384, SHA-512.
- **SD-JWT VC profile (draft-19)**: Credentials use media type `application/dc+sd-jwt` and header `typ: "dc+sd-jwt"`, with holder binding via `cnf.jwk` and a `vct` resolved from the schema.
- **Schema-agnostic core**: No credential schema is hardcoded. Credential types are declared in YAML and validated with Zod.
- **OpenID4VCI Pre-Authorized Code flow (1.0 Final)**: Credential offers, optional transaction code (`tx_code`), token endpoint, nonce endpoint, and holder proof-of-possession verification. The Authorization Code flow is **not** implemented.
- **Revocation via Token Status List**: An RFC 1950 ZLIB-compressed bitstring served as a signed JWT (`application/statuslist+jwt`).
- **`did:web` issuer identifier**: The issuer publishes a DID document and the core resolves `did:web` identifiers and dereferences verification keys.
- **Batch cohort issuance & ZIP distribution**: Batch CSV ingestion (`parseStudentBatchCsv`) pre-validates records against schemas and generates pre-authorized credential offers packaged into an in-memory ZIP archive (`graduation-batch-<timestamp>.zip`) containing QR codes, manifest, and deep links.
- **Just-In-Time (JIT) revocation allocation**: Revocation indices in the Token Status List are allocated dynamically upon wallet redemption, avoiding orphaned bits for unclaimed offers, and mapped to Student IDs for administrative revocation.
- **Issuer portal**: A schema-driven web portal for single-credential issuance (`/single-issue`), cohort CSV uploads (`/batch-issue`), and revocation (`/revocation`). Requires a schema to be configured via `SCHEMA_PATH`.
- **Playground showcase**: A verifier demonstration portal backed by [walt.id](https://walt.id) that lets holders present credentials from a mobile wallet and displays verified disclosures.
- **API documentation**: Swagger UI and an OpenAPI 3.0 document served by the issuer.
- **Third-party verifier interoperability**: VCs issued by UniDipVeri are verified directly by independent, off-the-shelf third-party verifiers and standard libraries.

---

## Tested Wallets

Wallet compatibility was evaluated by scanning a credential offer and checking whether the wallet successfully received and stored the issued credential. Credential verification was then tested separately using the `walt.id` verifier, as successful receipt does not necessarily imply successful verification.

| Wallet | Version | Credential Receipt | Credential Verification (walt.id) |
| :--- | :--- | :--- | :--- |
| Paradym Wallet | 1.24.0 | Yes | Yes |
| Sphereon Wallet | 0.9.0 | Yes | No (SIOPv2 `response_uri` / `client_id` mismatch) |
| Lissi ID-Wallet | 3.3.0 | Yes | No (QR code not recognized) |

Other wallets were either not tested or failed to receive the credential. Wallets that require flows this issuer does not implement (for example the Authorization Code flow) are expected to fail.

---

## Known Limitations

- **In-memory state by default.** Authorization sessions and nonces are ephemeral and lost on restart. The revocation status list is also in-memory by default (causing revoked credentials to appear valid again after reboot) unless persisted to disk via `STATUS_LIST_PATH`.
- **The default demo signing key is ephemeral.** When the development issuer or hosted demo starts without `ISSUER_PRIVATE_KEY_JWK`, a new key is generated. The DID document changes, and credentials issued before the restart will no longer verify against it.
- **No authentication on sensitive endpoints.** The issuer portal, `/credential-offer`, and `/admin/*` (including revocation) are open. Anyone who can reach the service can create offers with schema-valid claims, inspect registry entries, or revoke credentials. Use only fictional records on the public demo.
- **Pre-Authorized Code flow only.** The Authorization Code flow is not implemented. Wallets requiring Authorization Code flow or HAIP profile features (for example PAR/PKCE, DPoP and wallet attestation) are not supported.
- **Limited privacy.** SD-JWT hides undisclosed claims but does not provide unlinkability: the issuer signature, `cnf.jwk`, and the digests are the same in every presentation of a credential, so verifiers can correlate them. It also offers no predicate proofs (for example "over 18" without the birth date).
- **DCQL query expressiveness.** DCQL queries rely on static path arrays and cannot perform relational/SQL-style filtering inside arrays of objects (for example, expressing `SELECT grade FROM courses WHERE code = "CS101"`), nor do they support regex pattern matching or substring filtering (such as matching `"Database"` against `"Database Systems"` in value constraints). To evaluate individual array elements or complex patterns, the containing array or element must be disclosed and filtered post-hoc by relying party application policy logic.
- **Standards are moving.** The draft references (SD-JWT VC draft-19, Token Status List draft-21) are the revisions implemented here and may have been superseded.

---

## Architecture Overview

```mermaid
flowchart TD
    subgraph Client ["Holder (Wallet)"]
        W[Mobile / Web Wallet]
    end

    subgraph Apps ["Applications"]
        IssuerApp["@unidipveri/issuer<br/>(OID4VCI issuer, status list, issuer portal)"]
        PlaygroundApp["@unidipveri/playground<br/>(Verifier demonstration showcase)"]
    end

    subgraph External ["External Verifier"]
        WaltID["walt.id verifier-api<br/>(off-the-shelf OID4VP verifier)"]
    end

    subgraph CoreEngine ["@unidipveri/core"]
        SchemaMod["Schema loader & validator<br/>(YAML / Zod)"]
        SDMod["SD-JWT primitives (RFC 9901)<br/>(salting, disclosures, masking)"]
        SignMod["JOSE signing<br/>(ES256 / EdDSA / ES384)"]
        DIDMod["did:web resolver"]
    end

    subgraph ConfigArtifacts ["Configuration"]
        Schemas["Credential schemas<br/>(YAML)"]
    end

    W <-->|OID4VCI Pre-Authorized Code flow| IssuerApp
    IssuerApp --> CoreEngine
    CoreEngine --> Schemas
    W -.->|Presents SD-JWT VC via OID4VP| WaltID
    WaltID -.->|Resolves DID / Status List| IssuerApp
    PlaygroundApp -->|Proxies verification sessions| WaltID
```

---

## Technical Standards

| Component | Standard | Status | Scope in this project |
| :--- | :--- | :--- | :--- |
| SD-JWT | [RFC 9901](https://datatracker.ietf.org/doc/rfc9901/) | Published | Salted disclosures, nested object and array masking, reconstruction |
| SD-JWT VC | [draft-ietf-oauth-sd-jwt-vc-19](https://datatracker.ietf.org/doc/draft-ietf-oauth-sd-jwt-vc/) | Draft | `dc+sd-jwt` media type, `vct`, type metadata, `cnf` |
| Issuance | [OpenID4VCI 1.0 Final](https://openid.net/specs/openid-4-verifiable-credential-issuance-1_0.html) | Final | Pre-Authorized Code flow |
| Revocation | [draft-ietf-oauth-status-list-21](https://datatracker.ietf.org/doc/draft-ietf-oauth-status-list/) | Draft | `application/statuslist+jwt` |
| Identifiers | [W3C DID Core](https://www.w3.org/TR/did-core/) with `did:web` | Recommendation | Publication and resolution over HTTPS |
| JOSE | RFC 7515, 7517, 7518 | IETF Standards | `ES256`, `EdDSA`, `ES384` |

Not implemented: OpenID4VP (presentation protocol — delegated to walt.id), Authorization Code flow, DPoP, wallet/key attestation.

---

## Monorepo Structure

```
unidipveri/
├── apps/
│   ├── issuer/          # OID4VCI issuer, status list, issuer portal (@unidipveri/issuer)
│   │   ├── src/
│   │   │   ├── config.ts      # Zod environment configuration
│   │   │   ├── services/      # KeyManager, SessionManager, StudentRecords, StatusList, BatchIssuer, ZipArchive
│   │   │   ├── routes/        # Discovery, DID doc, VCT metadata, Offer, Token, Credential, Batch, Portal, Docs
│   │   │   ├── app.ts         # HTTP request dispatcher and CORS
│   │   │   └── server.ts      # Bun.serve entrypoint
│   │   └── tests/
│   └── playground/      # Verifier demonstration showcase backed by walt.id (@unidipveri/playground)
│       ├── src/
│       └── tests/
├── packages/
│   └── core/            # Schema-agnostic SD-JWT VC engine (@unidipveri/core)
│       ├── src/         # schema/ (YAML, Zod, CSV parser), sd-jwt/, signing/, did/, config/
│       └── tests/
├── docs/                # Architecture specifications, ADRs, and documentation index
│   ├── README.md        # Documentation index & paper reference tables
│   ├── architecture/    # Threat model, standards profiles, system dataflow, schema model, governance
│   └── adr/             # Architecture Decision Records (MADR format, 0001-0008)
├── schemas/             # YAML credential schemas (graduation-record.v1.yaml is the default)
├── scripts/             # Benchmark runner (benchmark.ts), key generator (generate-key.ts), and third-party interop suite
├── Caddyfile            # Single-hostname reverse proxy gateway configuration
├── Dockerfile.issuer    # Standalone Bun container for OID4VCI Issuer
├── Dockerfile.playground # Standalone Bun container for Verifier Playground
├── Dockerfile.tunnel    # Pinned Cloudflare Quick Tunnel container
├── devenv.nix           # Nix-based dev environment (provisions all services)
├── docker-compose.yml   # Full containerized demonstration stack
├── package.json         # Bun workspaces: ["packages/*", "apps/*"]
└── tsconfig.json        # Shared: ESNext, Bundler resolution, strict
```

---

## Packages & Applications

### `@unidipveri/core`
The cryptographic and data-model engine. It keeps no global state and takes schemas, keys and configuration as arguments. Its only I/O is loading a schema file and `did:web` resolution over HTTP.
- **Salting**: ≥ 128-bit CSPRNG salts via Web Crypto.
- **Claim masking**: Turns nested JSON claims into masked payloads with sorted `_sd` arrays and `...` element markers, and reconstructs claims from presented disclosures.
- **CSV batch parsing**: Parses student graduation spreadsheets, expands dot-notation properties, and validates rows against credential schemas.
- **Signing**: Signs the outer JWS (`typ: "dc+sd-jwt"`) and verifies signatures.
- **Resolver**: `did:web` resolution and verification-key dereferencing.

[Core documentation](packages/core/README.md)

### `@unidipveri/issuer`
The issuance service:
- **Discovery**: `/.well-known/openid-credential-issuer`, `/.well-known/oauth-authorization-server`, `/.well-known/did.json`, `/.well-known/jwt-vc-issuer`.
- **OID4VCI issuance**: Pre-authorized code, optional `tx_code`, proof-of-possession verification, key binding into `cnf.jwk`, and batch ZIP package generation.
- **Revocation**: Token Status List endpoint (`draft-ietf-oauth-status-list-21`) with JIT allocation upon wallet redemption and administrative revocation by bit index or Student ID.
- **Issuer portal**: Schema-driven interactive single issuance (`/single-issue`), cohort CSV batch upload (`/batch-issue`), and disclosure policy badges.
- **Docs**: Swagger UI at `/docs`.

[Issuer documentation](apps/issuer/README.md)

### `@unidipveri/playground`
A verifier demonstration showcase that proxies [walt.id](https://walt.id)'s off-the-shelf OID4VP verifier:
- Generates OpenID4VP authorization requests as scannable QR codes for mobile wallet presentation.
- Constructs dynamic DCQL queries from schema-discovered leaf claims (`/api/discovery`) or verification scenario presets (Diploma, Transcript & GPA, Student Identity, Full Academic Record).
- Polls verification session status and displays disclosed claims, policy results, and audit trails.
- Persists verification evidence (JSON logs) for offline review.

[Playground documentation](apps/playground/README.md)

---

## Getting Started

### Prerequisites

| Dependency | Required for | Install |
| :--- | :--- | :--- |
| **[devenv](https://devenv.sh/) / Nix** | Recommended path — provisions Bun, Caddy, Cloudflare tunnel, and services | [devenv.sh/getting-started](https://devenv.sh/getting-started/) |
| **Docker or Podman** | Container path — running the complete stack via Docker Compose (no Nix needed) | [docker.com](https://docs.docker.com/get-docker/) or [podman.io](https://podman.io/getting-started/installation) |
| **[Bun](https://bun.sh/)** (≥ 1.1) | Manual path — running the issuer and playground directly on host | [bun.sh](https://bun.sh/) |

## Live Demo

> [!NOTE]
> The hosted demo uses a free tier and may experience cold-start delays, brief restarts, or temporary unavailability if usage limits are hit. For infrastructure details, check the [deployment README](./deploy/README.md).

- [Issuer Portal](https://unidipveri-demo.onrender.com/issuer/)
- [Verifier Playground](https://unidipveri-demo.onrender.com/playground/)

### Option A: `devenv up` (Nix-based Local Development)

One command provisions everything: Caddy reverse proxy, the issuer, the playground showcase, the walt.id verifier container, and a single public Cloudflare tunnel. Mobile wallets can reach the issuer over HTTPS immediately.

```bash
devenv up
```

`devenv up` starts coordinated services managed behind an internal Caddy gateway:

| Service | Local address | Path / Description |
| :--- | :--- | :--- |
| **Gateway** | `http://localhost:8080` | Caddy reverse proxy (redirects `/` to `/playground/`) |
| **Public Gateway Tunnel** | `https://<random>.trycloudflare.com` | Single public HTTPS domain for mobile wallet testing |
| **Issuer Portal** | `http://localhost:8080/issuer/` | OID4VCI issuer, student portal, Swagger UI (`/issuer/docs`) |
| **Playground Showcase** | `http://localhost:8080/playground/` | Verifier demonstration showcase UI |
| **walt.id verifier** | `http://localhost:7004` | Off-the-shelf OID4VP verifier (containerized) |

Environment variables (`ISSUER_BASE_URL`, `ISSUER_DID`, `VCT_BASE_URL`, `VERIFIER_PUBLIC_URL`) are automatically resolved from the published tunnel URL.

**Quick workflow after `devenv up`:**

1. Open the **Issuer Portal** at `http://localhost:8080/issuer/` (or via public tunnel) — generate a credential offer QR code.
2. Scan the QR code with a compatible wallet (Paradym, Sphereon, or Lissi) to receive the SD-JWT VC.
3. Open the **Playground Showcase** at `http://localhost:8080/playground/` and scan the verification QR with a wallet that supports the presentation flow. Paradym passed both steps in the [wallet tests](#tested-wallets).
4. View the verified claims, policy evaluation, and audit trail in the Playground UI.

---

### Option B: Docker Compose (No Nix or Local Bun Required)

If you prefer not to install Nix or local development runtimes, run the entire UniDipVeri demonstration stack inside containers with Docker or Podman:

#### 1. Boot the Complete Stack

```bash
docker compose --profile containers up --build
```

*(Or detached mode: `docker compose --profile containers up -d --build`)*

This builds and launches:
- **`caddy`**: Reverse proxy gateway listening on port `8080`.
- **`tunnel`**: Pinned Cloudflare Quick Tunnel container syncing public HTTPS to the gateway.
- **`issuer`**: UniDipVeri OID4VCI Issuer container (port `3000`).
- **`playground`**: Verifier demonstration showcase container (port `3001`).
- **`waltid-verifier`**: Off-the-shelf Walt.id Verifier 2 container (port `7004`).

#### 2. Discover the Public Tunnel URL

To test with mobile wallets on your phone, inspect the tunnel logs to retrieve the assigned public URL:

```bash
docker compose logs -f tunnel
```

Look for the published line:
```
[Tunnel] Public URL established and validated: https://<assigned-hostname>.trycloudflare.com
```

The issuer and Playground read the published URL from the shared volume at startup.

#### 3. Access Services

- **Showcase UI**: `http://localhost:8080/` or `https://<assigned-hostname>.trycloudflare.com/` (redirects to `/playground/`)
- **Issuer Portal**: `http://localhost:8080/issuer/` or `https://<assigned-hostname>.trycloudflare.com/issuer/`
- **Swagger API Explorer**: `http://localhost:8080/issuer/docs`
- **Walt.id Direct API**: `http://localhost:7004`

#### 4. Stop and Clean Up

```bash
docker compose --profile containers down -v
```

---

### Option C: Manual Native Bun Processes

Use this if you want to run Bun processes directly on your host without Nix or full containerization. From the repository root, install dependencies first:

```bash
bun install --frozen-lockfile
```

#### 1. Start the Issuer

```bash
export SCHEMA_PATH="$(pwd)/schemas/graduation-record.v1.yaml"
export ISSUER_BASE_URL="http://localhost:3000"
export ISSUER_DID="did:web:localhost%3A3000"
eval $(bun run keygen --env)   # Optional: reuse this key while the environment is retained

bun run dev:issuer
```

> **Note:** Plain HTTP on localhost is sufficient for local development and testing. Mobile wallets generally require a public HTTPS URL — use a reverse proxy or tunnel (e.g. `cloudflared tunnel --url http://localhost:3000`) to expose the issuer.

#### 2. Start the walt.id Verifier

```bash
docker compose --profile verifier up waltid-verifier   # or: podman-compose --profile verifier up waltid-verifier
```

This starts only the walt.id verifier API container on `http://localhost:7004` using the `verifier` profile in [`docker-compose.yml`](docker-compose.yml) without launching the other containerized services.

#### 3. Start the Playground

```bash
export WALTID_BASE="http://localhost:7004"
export ISSUER_BASE_URL="http://localhost:3000"    # or your tunnel URL
export VERIFIER_PUBLIC_URL="http://localhost:7004" # or your tunnel URL

bun run dev:playground
```

The playground UI is available at `http://localhost:3001`.

> **Important:** For cross-device wallet presentation (scanning QR codes from a phone), both the issuer and the verifier need public HTTPS URLs. Set `ISSUER_BASE_URL` and `VERIFIER_PUBLIC_URL` to your tunnel hostnames.

---

## Running Tests

The test suites verify behavioral correctness across schema validation, cryptographic primitives (salting, disclosures, digests), claim masking and reconstruction, signature generation and verification for all supported algorithms (`ES256`, `EdDSA`, `ES384`), OID4VCI protocol flows (credential offers, token exchange, nonce management, proof-of-possession), revocation via Token Status List, `did:web` resolution, issuer discovery endpoints, and security edge cases.

> **Note:** The issuer test suite includes a smoke check against `@sd-jwt/sd-jwt-vc` (pinned in `devDependencies`). This is strictly a development regression check for wire serialization; it is **not** counted as independent third-party interoperability evidence. 

```bash
bun run test        # all workspaces
bun run typecheck   # strict TypeScript checks
bun run test:graduation-playground   # cross-workspace disclosure regression

# Per-package
(cd packages/core && bun test)
(cd apps/issuer && bun test)
(cd apps/playground && bun test)
```

---

## Synthetic Cohort Data

To generate repeatable fictional CSV data for `/batch-issue`, run from the repository root with Python and PyYAML installed:

```bash
python3 scripts/generate_batch_csv.py --count 100 --courses-per-student 47 \
  --fixed-course-count --seed 42 --output synthetic-47-courses.csv
```

The generator defaults to the v1 graduation schema. Pass `--schema` to match a different issuer schema. See the [graduation disclosure comparison](apps/playground/graduation-disclosure-comparison.md) for the opt-in diploma-selective profile and its test and wallet evidence.

---

## Empirical Benchmarks

To evaluate cryptographic performance, selective disclosure wire efficiency, and preimage resistance under brute-force attacks, execute the benchmark runner:

```bash
bun run benchmark
```

> [!NOTE]
> **Synthetic Micro-Benchmark Notice:** This reproduction script is a synthetic micro-benchmark designed for relative comparison, empirical verification, and research paper tables. It is **not** a real-world production load test or official standard conformance test suite.

### 1. Preimage Resistance (Security Proof)

| Target Attribute | Naive Unsalted Baseline | UniDipVeri (RFC 9901 CSPRNG) | Domain Search Space |
| :--- | :--- | :--- | :--- |
| **Cumulative GPA** | Cracked in < 1 ms (386 iterations) | Infeasible (> 10²³ years) | 401 candidate values |
| **Letter Grade** | Cracked in < 0.01 ms (1–2 iterations) | Infeasible (> 10²³ years) | 11 candidate values |

> **Context note on selective disclosure granularity:** Legacy credential systems (such as IU-VC) anchor whole PDF documents or certificate papers into a Merkle tree root, permitting only coarse document-level disclosure (all-or-nothing per document). When transitioning to fine-grained attribute-level selective disclosure, committing claims naively without random salts creates fatal dictionary vulnerabilities on low-entropy attributes. UniDipVeri enforces RFC 9901 CSPRNG salting (≥ 128 bits) to guarantee cryptographic confidentiality.

### 2. Cryptographic Latency & Selective Disclosure Wire Efficiency

| Dimension | ES256 (NIST P-256) | EdDSA (Ed25519) | ES384 (NIST P-384) | Notes |
| :--- | :--- | :--- | :--- | :--- |
| **Issuance Latency** | ~0.22 ms | ~0.14 ms | ~1.03 ms | Claim transform + JWS signing |
| **Plain Payload** | 584 B | 584 B | 584 B | Unmasked JSON (no selective disclosure) |
| **Full Presentation** | 2,494 B | 2,494 B | 2,494 B | All claims revealed |
| **Selective (Degree Only)** | 1,129 B (55% reduction) | 1,129 B (55% reduction) | 1,129 B (55% reduction) | Redacts GPA, birthdate, transcript |
| **Selective (GPA Only)** | 1,029 B (59% reduction) | 1,029 B (59% reduction) | 1,029 B (59% reduction) | Redacts diploma honors, coursework |

For full empirical evaluation methodology, raw benchmark metrics, Architecture Decision Records (ADRs), and architecture specifications, see [**`docs/README.md`**](docs/README.md).

---

## Configuration Reference

Environment variables, validated with Zod at startup:

| Variable | Description | Default | Required |
| :--- | :--- | :--- | :--- |
| `SCHEMA_PATH` | Path to the credential schema YAML | none | **Yes** |
| `SIGNING_ALGORITHM` | `ES256`, `EdDSA`, or `ES384` | `ES256` | No |
| `KEY_ID` | Key identifier in the DID document and JWKS | `key-1` | No |
| `ISSUER_IDENTIFIER_MODE` | Issuer identifier format: `did` (Variant A, `did:web`) or `https` (Variant B, HTTPS URL with `/.well-known/jwt-vc-issuer`) | `did` | No |
| `ISSUER_DID` | Issuer DID (must start with `did:`) | `did:web:localhost%3A3000` | No |
| `ISSUER_BASE_URL` | Public base URL of the issuer (use HTTPS outside local development) | `http://localhost:3000` | No |
| `VCT_BASE_URL` | Base URL used to resolve a relative `vctPath` | `ISSUER_BASE_URL` | No |
| `PORT` | HTTP listener port | `3000` | No |
| `BIND_HOST` | Bind address | `127.0.0.1` | No |
| `ISSUER_PRIVATE_KEY_JWK` | Private signing key as a JWK JSON string | Ephemeral key in development if omitted | In production |
| `STATUS_LIST_PATH` | File path for revocation state | In-memory status list | No |
| `STATUS_LIST_TTL_SECONDS` | Status-list cache duration in seconds; `0` disables caching | `300` | No |

> **Warning:** Without a reused signing key, restarting the issuer changes its verification key. Persisting the key does not preserve revocation state; that requires `STATUS_LIST_PATH` on storage that survives the restart.
>
> Generate a persistent private key using `bun run keygen`:
> ```bash
> bun run keygen                     # Generate ES256 keypair with shell export snippet
> bun run keygen EdDSA               # Generate EdDSA (Ed25519) keypair
> eval $(bun run keygen --env)       # Export SIGNING_ALGORITHM, KEY_ID, and ISSUER_PRIVATE_KEY_JWK into shell
> bun run keygen --json > key.json   # Export compact private JWK to file
> ```

---

## Credential Schema Definition

Schemas are YAML files validated against strict structural rules:

```yaml
vctPath: "/types/graduation-record/v1"
name: "Graduation Academic Record"
description: "Official university graduation record and transcript."

claims:
  studentId:
    type: string
    required: true
    sd: always_disclosed
    description: "Internal university student identifier"

  dateOfBirth:
    type: string
    format: date
    required: false
    sd: selectively_disclosable
    description: "Date of birth (YYYY-MM-DD)"

  papers:
    type: object
    required: true
    sd: always_disclosed
    properties:
      diploma:
        type: object
        required: true
        sd: selectively_disclosable
        properties:
          degreeName:
            type: string
            required: true
            sd: always_disclosed
          graduationDate:
            type: string
            format: date
            required: true
            sd: always_disclosed
```

### Selective Disclosure Rules
- `always_disclosed`: the claim is placed directly in the signed JWT payload.
- `selectively_disclosable`: the claim is paired with a ≥ 128-bit salt, encoded as a Base64URL disclosure (`[salt, claimName, claimValue]`), hashed (default `sha-256`), and replaced by its digest in the `_sd` array.
- **Nesting**: `always_disclosed` applies *within* its parent. In the example, `degreeName` and `graduationDate` are always disclosed relative to `diploma`, but they are only visible to a verifier when `diploma` itself is disclosed, because the whole `diploma` object sits behind a digest.
- **Arrays**: selectively disclosable array elements are replaced by `{"...": "<digest>"}` markers.

---

## Deployment Notes

UniDipVeri is a reference implementation. Before any real deployment:

- **State persistence**: Sessions and nonces are in memory. Revocation state can persist in a local file via `STATUS_LIST_PATH`. A multi-instance deployment needs a shared store and a storage design that keeps status allocation consistent.
- **Key management**: Load keys from a KMS/HSM (AWS KMS, GCP Cloud KMS, Azure Key Vault, HashiCorp Vault) rather than environment variables or ephemeral memory.
- **Access control**: Protect the portal, `/credential-offer` and `/admin/*` with institutional SSO (SAML 2.0 / OIDC) and RBAC.
- **Traffic protection**: Add rate limiting and a WAF, and serve status lists (`/status/:id`) behind a CDN with sensible cache invalidation.
- **Interoperability profile**: If HAIP conformance is a requirement, additional work is needed (see [Known Limitations](#known-limitations)).

---

## License

This project is licensed under the MIT License - see the [LICENSE](LICENSE) file for details.
