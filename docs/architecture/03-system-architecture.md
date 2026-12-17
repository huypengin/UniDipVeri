# System Architecture: End-to-End Dataflow, Key Management, and Security Boundaries

## 1. System Overview

UniDipVeri implements a full-lifecycle verifiable credential architecture consisting of three operational roles:
1. **Issuer Application (`apps/issuer`):** An OpenID4VCI 1.0 Final server providing an interactive issuer portal, pre-authorized code session management, direct REST offer issuance (`POST /credential-offer`), cryptographic credential issuance (`typ: "dc+sd-jwt"`), W3C `did:web` publishing, and Token Status List revocation. Inbound SIS webhook integration adapters are deliberately decoupled from this reference prototype, operating as a future enterprise ingestion boundary.
2. **Core SD-JWT VC Engine (`packages/core`):** A schema-agnostic TypeScript library providing RFC 9901 salting and recursive claim masking, JWS signing, and W3C `did:web` identifier resolution.
3. **External Relying Party / Verifier (`walt.id` Verifier) & Playground Showcase (`apps/playground`):** Credential verification is not performed by a university-operated verifier backend; it is delegated to independent, off-the-shelf relying party verifiers (specifically, the `walt.id` verifier container) using OpenID4VP 1.0 Final and DCQL. A verifier demonstration showcase (`apps/playground`) provides a human-readable web UI that initiates verification sessions against the `walt.id` verifier, presents scannable QR codes to mobile wallets, and displays verified claim disclosures and audit results.

```mermaid
flowchart TD
    IssuerAdmin["Issuer Portal /<br/>Student Records API"]
    Issuer["Issuance Server (apps/issuer)<br/>- KeyManager<br/>- StatusList Manager"]
    Wallet["Digital Mobile Wallet<br/>(Paradym / Sphereon / Lissi)<br/>- Secure Storage<br/>- Consent Barrier"]
    WebInfra["Public Web Infrastructure<br/>- did:web Document (/.well-known/did.json)<br/>- VCT Metadata (/types/*)<br/>- Status List Endpoint (/status/*)"]
    
    subgraph VerifierEcosystem ["Relying Party / Verifier Ecosystem"]
        Playground["Playground Showcase (apps/playground)<br/>- Web UI & QR Display<br/>- Audit Visualizer"]
        WaltID["walt.id Verifier Container<br/>- Off-the-shelf OID4VP Verifier<br/>- DCQL & Policy Engine"]
        Playground -->|Create session / Poll results| WaltID
    end

    IssuerAdmin --> Issuer
    Issuer -->|OID4VCI 1.0 Final<br/>Credential Offer / Pre-Auth Flow| Wallet
    Issuer -->|Publish Status List<br/>application/statuslist+jwt| WebInfra
    Wallet -->|OID4VP 1.0 Final<br/>DCQL Presentation| WaltID
    WaltID -.->|Resolve DID & Status| WebInfra
```

---

## 2. Issuance Architecture and Dataflow

### 2.1 Single Issuance Protocol (OpenID4VCI 1.0 Final)

Credential issuance follows the Pre-Authorized Code Flow:

```mermaid
sequenceDiagram
    autonumber
    actor IssuerAdmin as Demo Issuer Operator
    participant Issuer as apps/issuer
    actor Holder as Student (Wallet)
    
    IssuerAdmin->>Issuer: 1. Request an offer for a student (POST /credential-offer)
    Issuer->>Issuer: Validate against the active schema and bind the record to a pre-authorized session
    Issuer-->>IssuerAdmin: Return the offer URI for the portal to render as a QR code
    
    Holder->>Issuer: 2. Scan QR & fetch metadata (GET /.well-known/openid-credential-issuer)
    Issuer-->>Holder: Return issuer metadata & supported credentials
    
    Holder->>Issuer: 3. Exchange pre-auth code and PIN if required (POST /token)
    Issuer->>Issuer: Check PIN if required and consume the code atomically
    Issuer-->>Holder: Return access_token and a compatibility c_nonce
    Holder->>Issuer: POST /nonce for a fresh challenge
    Issuer-->>Holder: Return c_nonce
    
    Holder->>Issuer: 4. Request credential with Holder Proof (POST /credential)
    Issuer->>Issuer: Verify proof-of-possession JWT, extract cnf.jwk
    Issuer->>Issuer: Mask claims with 128-bit CSPRNG salts (RFC 9901)
    Issuer->>Issuer: Sign outer JWS (typ: "dc+sd-jwt") with issuer private key
    Issuer-->>Holder: Return SD-JWT credential & disclosures
```

#### Key Security Invariants

1. **Atomic Code Burning:** Pre-authorized codes are stored with single-use atomic consumption semantics. A second presentation of the same authorization code immediately fails, preventing replay attacks.
2. **Timing-Safe PIN Verification:** The student transaction PIN is checked using constant-time comparison (`crypto.timingSafeEqual`) to prevent timing side-channel attacks.
3. **Holder Key Binding Extraction:** The holder's Proof-of-Possession JWT must be bound to the issuer's issued `c_nonce`. The extracted JWK is sanitized and embedded in the credential's `cnf.jwk` claim.
4. **128-Bit CSPRNG Entropy:** Every selectively disclosable claim receives a uniquely generated salt with a minimum of 16 cryptographically random bytes.
5. **Just-In-Time (JIT) Status List Allocation:** Status list bit positions are never pre-allocated during batch generation or offer creation. An index is assigned dynamically only when the student wallet presents its Proof-of-Possession at `POST /credential`. This prevents orphaned "ghost bits" from unclaimed offers and preserves RFC 1950 ZLIB compression efficiency.

---

### 2.2 Batch Issuance and Cohort Distribution Pipeline

In contrast to legacy systems (such as IU-VC, which constructed browser Merkle trees, deployed `AnchorRegistryBatch` Ethereum smart contracts via MetaMask, and distributed offline pre-signed `vc.json` files), UniDipVeri provides an automated, standards-based batch credential issuance and distribution pipeline without blockchain dependencies:

1. **Tabular Ingestion & Schema Validation:** The operator uploads a CSV file of graduation records to `POST /batch-issue`. The CSV engine (`packages/core/src/schema/csv-parser.ts`) maps flat headers (including dot-notation paths like `papers.diploma.degreeName`) into nested JSON claim trees and validates each row against the active credential schema (v1 in the default demo deployment). Request payloads are bounded by a 10 MiB limit (`MAX_BATCH_REQUEST_SIZE_BYTES`) with streaming protection against memory exhaustion.
2. **Pre-Authorized Offer Orchestration:** The batch issuer (`apps/issuer/src/services/batch-issuer.ts`) generates distinct pre-authorized code authorization sessions for each valid student record, establishing standard `openid-credential-offer://` URIs for direct, friction-free wallet claiming (with `tx_code` transaction PIN protection supported on the interactive `/credential-offer` endpoint).
3. **Zero-Dependency In-Memory ZIP Packaging:** Using standard Node.js DEFLATE compression (`apps/issuer/src/services/zip-archive.ts`), the issuer returns an in-memory ZIP package (`graduation-batch-<timestamp>.zip`) directly, or as `zipBase64` in the JSON response. The archive contains:
   - `manifest.json`: Machine-readable batch metadata, timestamp, error reports, and status list endpoint URL.
   - `offers.csv`: Mail-merge table mapping student IDs and names to offer URIs and pre-authorized codes for university distribution.
   - `qr-codes/<studentId>_offer.png`: Pre-rendered QR code images for physical diplomas or graduation letters.
4. **Wallet Redemption & JIT Index Mapping:** When students scan their individual QR code offers, their mobile wallets execute the standard OpenID4VCI exchange. At the credential endpoint (`POST /credential`), the issuer binds the student's public key (`cnf.jwk`), dynamically allocates the next sequential status list bit index, and records the index against the student ID.
5. **Administrative Revocation:** The `/revocation` console uses `POST /admin/revoke` to revoke one credential by status-list index (`idx`) or all issued credentials for a `studentId`. The prototype does not authenticate operators; use only fictional records in publicly accessible deployments.

---

## 3. End-to-End Verification Protocol Flow (OpenID4VP 1.0 Final & DCQL)

Presentation and verification follow the DCQL query lifecycle with the external `walt.id` verifier:

```mermaid
sequenceDiagram
    autonumber
    actor VerifierUser as Employer / HR Admin
    participant Playground as apps/playground
    participant WaltID as walt.id Verifier (Container)
    actor Holder as Student (Wallet)
    participant Issuer as Public Web (apps/issuer)
    
    VerifierUser->>Playground: 1. Select scenario preset or custom claims (GET /api/discovery)
    Playground->>WaltID: 2. Create OID4VP session with dynamic DCQL query (POST /api/session)
    WaltID-->>Playground: Return authorization request URL & session ID
    Playground-->>VerifierUser: Display scannable QR code (openid4vp://authorize?...)
    
    Holder->>WaltID: 3. Scan QR & fetch authorization request
    WaltID-->>Holder: Return DCQL Query & challenge nonce
    
    Holder->>Holder: 4. Wallet filters disclosures matching DCQL query
    Holder->>Holder: Sign Key Binding JWT (kb+jwt) with holder key
    Holder->>WaltID: 5. Submit Presentation (direct_post)
    
    WaltID->>Issuer: 6. Dereference Issuer DID (GET /.well-known/did.json)
    Issuer-->>WaltID: Return W3C DID Document & public key
    WaltID->>WaltID: Verify outer JWS signature against issuer public key
    WaltID->>WaltID: Hash raw Base64URL disclosure strings & match to _sd
    WaltID->>WaltID: Verify Holder Key Binding JWT (aud, nonce, sd_hash)
    
    WaltID->>Issuer: 7. Fetch Token Status List (GET /status/:id)
    Issuer-->>WaltID: Return signed statuslist+jwt
    WaltID->>WaltID: Decompress RFC 1950 ZLIB bitstring & inspect bit at idx
    
    Playground->>WaltID: 8. Poll verification session status
    WaltID-->>Playground: Return verification result & verified disclosures
    Playground-->>VerifierUser: Display verified claims & audit results
```

---

## 4. Key Management and Cryptographic Boundaries

```mermaid
flowchart TD
    subgraph IssuerTier ["Issuer Tier (apps/issuer)"]
        IK["Long-lived asymmetric keypair (ES256 / EdDSA / ES384)"]
        IPub["Published via did:web"]
        ISign["Signs outer JWS (dc+sd-jwt)"]
        IStatus["Signs Token Status List JWT"]
    end

    subgraph HolderTier ["Holder Tier (Wallet)"]
        HK["Ephemeral or device-bound keypair"]
        HProof["Proof-of-possession signing"]
        HKB["Key Binding JWT (kb+jwt) with aud, nonce, sd_hash"]
    end

    subgraph VerifierTier ["Relying Party Tier (External walt.id Verifier)"]
        VAuto["Autonomous resolution: Dereferences issuer key via did:web"]
        VNoPSK["Zero hardcoded pre-shared keys or proprietary webhooks"]
        VNonce["Nonce generation via CSPRNG for replay protection"]
    end
```

1. **Algorithm Agility:** Private keys can be configured as ECDSA with curve P-256 (`ES256`), Ed25519 (`EdDSA`), or ECDSA with curve P-384 (`ES384`). The key generator utility (`scripts/generate-key.ts`, run via `bun run keygen`) creates and formats exportable JWK keypairs matching all supported curves.
2. **DID Web Resolution:** The relying party verifier (`walt.id`) dereferences `did:web:issuer.university.edu` by requesting `https://issuer.university.edu/.well-known/did.json`, parsing the DID Document, and resolving the cryptographic public key from the matching `verificationMethod.publicKeyJwk`.
3. **Revocation Independence:** Revocation verification does not require contacting a live transaction gateway or blockchain node; status is determined from the signed, compressed status list bitstring.
