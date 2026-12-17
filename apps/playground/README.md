# @unidipveri/playground

`@unidipveri/playground` is a **verifier demonstration showcase** that provides a web UI for presenting and verifying SD-JWT VCs issued by the UniDipVeri issuer. It delegates credential verification to the [walt.id](https://walt.id) off-the-shelf OID4VP verifier and displays the results in a human-readable format.

> **Prototype, not production software.** This service is intended for demonstrations and academic evaluation, not real-world relying-party use.

---

## How It Works

```mermaid
sequenceDiagram
    autonumber
    actor Holder as Holder Wallet
    participant Playground as Playground UI
    participant WaltID as walt.id Verifier

    Playground->>Playground: Select scenario preset or custom claims (GET /api/discovery)
    Playground->>WaltID: Create OID4VP session with DCQL query (POST /api/session)
    WaltID-->>Playground: Authorization request URL
    Playground-->>Holder: QR code (openid4vp://authorize?...)
    Holder->>WaltID: Present SD-JWT VC (direct_post)
    WaltID-->>WaltID: Verify signature, disclosures, status
    Playground->>WaltID: Poll session status
    WaltID-->>Playground: Verification result + disclosed claims
    Playground-->>Playground: Display audit trail, policy results, disclosed fields
```

---

## Features

- **QR-based verification**: Generates OpenID4VP authorization requests as scannable QR codes for cross-device wallet presentation.
- **Dynamic DCQL query builder**: Constructs DCQL queries dynamically from schema-discovered leaf claims or custom field selections (operating on static claim paths, as DCQL does not support SQL-style filtering inside array objects or regex value matching).
- **Scenario presets**: Pre-configured verification scenarios (Diploma Verification, Transcript & GPA, Student Identity, Full Academic Record).
- **Real-time status polling**: Monitors the walt.id verification session and updates the UI when the wallet responds.
- **Audit trail**: Displays disclosed claims, policy evaluation results (signature validity, credential status), and raw verification data.
- **Evidence persistence**: Saves complete verification session data (JSON) to disk for offline review and evaluation documentation.
- **Tunnel-aware**: Auto-discovers Cloudflare Quick Tunnel URLs from devenv logs, rewriting internal `localhost` references to public HTTPS URLs in authorization requests.

---

## Configuration

Environment variables:

| Variable | Description | Default |
| :--- | :--- | :--- |
| `PORTAL_PORT` / `PORT` | HTTP listener port (`PORTAL_PORT` takes precedence) | `3001` |
| `BIND_HOST` | Bind address | `127.0.0.1` |
| `WALTID_BASE` | walt.id verifier API base URL | `http://localhost:7004` |
| `VERIFIER_PUBLIC_URL` | Public URL of the verifier (for QR codes) | Auto-discovered from tunnel logs, or `WALTID_BASE` |
| `ISSUER_BASE_URL` | Issuer base URL for discovery | Tunnel log if available; otherwise `http://localhost:3000` |
| `VCT_URL` | Fallback absolute VCT if issuer discovery does not advertise one | `${ISSUER_BASE_URL}/types/${VCT_TYPE}/${VCT_VERSION}` |
| `VCT_TYPE` | Type name used to construct the fallback VCT | `graduation-record` |
| `VCT_VERSION` | Version used to construct the fallback VCT | `v1` |

`devenv up` wires the service URLs through the gateway. The VCT advertised by the active issuer configuration takes precedence over these VCT fallbacks. See the [graduation disclosure comparison](graduation-disclosure-comparison.md) for an example of switching profiles without hardcoding their VCT in the Playground.

---

## Running

### Via devenv (recommended)

The playground starts automatically as part of `devenv up` — see the [root README](../../README.md#getting-started).

### Standalone

Start the issuer using the [manual setup](../../README.md#option-c-manual-native-bun-processes). Then, from the repository root in a separate shell:

```bash
bun install --frozen-lockfile
docker compose --profile verifier up -d waltid-verifier

export WALTID_BASE="http://localhost:7004"
export ISSUER_BASE_URL="http://localhost:3000"
export VERIFIER_PUBLIC_URL="http://localhost:7004"

bun run dev:playground
```

The UI is available at `http://localhost:3001`.

> **Note:** For cross-device presentation (scanning QR codes from a phone), both the issuer and verifier need public HTTPS URLs. See the root README for tunnel setup instructions.

---

## Endpoints

| Method | Path | Description |
| :--- | :--- | :--- |
| `GET` | `/` | Playground UI — renders verification interface, claim selector, and scannable QR code |
| `GET` | `/api/discovery` | Returns schema-discovered leaf claims and scenario presets for dynamic DCQL query construction |
| `POST` | `/api/session` | Creates a new walt.id verification session (JSON API, accepts optional custom `dcql_query`) |
| `GET` | `/api/status?sessionId=...` | Polls session status and returns verification results |
| `GET` | `/health` | Health check with configuration summary |

---

## Testing

The test suite covers configuration loading and environment variable resolution, OID4VP authorization URL rewriting (internal-to-public URL translation for tunnel scenarios), verification session evidence persistence and file I/O, and audit data extraction and formatting.

```bash
bun test
```
