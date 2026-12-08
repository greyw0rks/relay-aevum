# Relay

[Live Vercel site](https://relay-aevum.vercel.app/) · [Browser sandbox](https://greyw0rks.github.io/relay-aevum/) · [Project description](SUBMISSION.md)

GitHub Pages runs its sandbox ledger in the browser. The Vercel site connects wallet workspaces to Convex Node actions and scheduled reconciliation. The Docker image also supports standalone deployments.

Relay keeps agents running when a data provider fails. It picks an eligible replacement, buys access within an operator’s spending policy, verifies delivery, and runs the original task against the replacement. The console records health probes, decisions, orders, provider leases, receipts, and task-level expenses.

## Run the sandbox

Requires Node.js 22 or later.

```sh
npm ci
npm start
```

Open http://localhost:4173 for the landing page, /app for the console, /onboarding for the setup guide, or /demo for the isolated guided demo. The demo starts with one research agent, 20 sandbox tUSD8, a 2 tUSD8 payment cap, a 5 tUSD8 daily cap, and a 24-hour spending session. Its reset control restores that demo independently of the main workspace.

To reproduce the flow in your main workspace, use **Chaos Lab** from the console. See DESIGN.md for the design system and UI scope.

1. In **Agents**, run a task through Atlas Index to see the baseline result.
2. Run the recovery demo. Atlas returns HTTP 503, Beacon Search quotes 1.25 tUSD8, and Relay purchases a 24-hour lease. The original query completes on Beacon Search.
3. Open **Incidents**, **Payments**, and **Resources** to inspect the provider transition, elapsed time, sandbox debit, and lease. View the returned records in **Agents**.
4. In **Chaos lab**, simulate a 3 tUSD8 purchase to see the per-payment cap reject it. Revoke the sandbox session and run recovery again to see a purchase blocked.
5. To rehearse human review, remove both fallback providers from the workspace allowlist and run another recovery. Approve or deny the one-time request in **Approvals**.

The three providers are self-hosted demonstration services serving a small research catalog. Their health, HTTP failures, paywall responses, result delivery, and elapsed times come from running endpoints. Sandbox balances and order evidence come from the local workspace ledger.

### Container

```sh
docker build -t relay .
docker run --rm --name relay -p 127.0.0.1:4173:4173 \
  --env-file .env -v relay-data:/app/data relay
```

Set a unique `RELAY_PASSWORD` of at least 16 characters in `.env` for the container. The HTTP username is `relay`. Use an HTTPS reverse proxy when exposing the service remotely. The container health check uses `/healthz`.

## Architecture

```mermaid
flowchart LR
    A[Agent SDK or operations console] --> G[Relay HTTP API]
    G --> P[Primary provider]
    P -->|HTTP 503| R[Recovery engine]
    R --> H[Provider health and quote checks]
    H --> V[Policy evaluation and reservation]
    V -->|Eligible| T{Settlement}
    V -->|Review required| O[Owner approval]
    O --> V
    T --> S[Sandbox ledger]
    T --> C[Aevum treasury]
    S --> D[Verify lease and retry original workload]
    C -->|Verified settlement event| D
    D --> L[Task history and audit log]
```

`src/server.mjs` serves the console, REST API, and three demo provider endpoints. `src/engine.mjs` serializes workspace mutations, persists task and order state, polls for confirmation independently of the browser, and verifies provider delivery. `src/chain.mjs` sends contract transactions through Viem. `contracts/RelayTreasury.sol` exposes a narrow tUSD8 payment instruction to authorized operators. The owner controls deposits, withdrawals, individual recipient allowlists, revocation, and the pause switch.

A reservation is persisted before signing. Relay writes the signed transaction and hash before broadcast and resubmits the same bytes during reconciliation. The contract consumes each request ID at most once. Paid access becomes active after Relay verifies the transaction status and matching request, operator, recipient, and amount in the settlement event. A receipt can stay pending if the RPC or transaction becomes unavailable. Protect and back up the workspace file and run one Relay process per file.

The contract enforces per-payment caps, calendar-day caps in UTC, lifetime session caps, exact recipients, and expiry. A revoked address cannot be reauthorized. Give each new session a fresh operator address. For Aevum, use the owner CLI to revoke the contract session or pause chain settlement. The console controls Relay’s local permission to initiate purchases.

## Connect a wallet in the browser

Use [Connect wallet on the Vercel site](https://relay-aevum.vercel.app/wallet) for the hosted Aevum workflow. Vercel forwards wallet and scoped agent requests to Convex on the same browser origin. Convex stores encrypted workspace snapshots, handles Node-based signing and receipt verification, and checks queued work every minute. Wallet owners sign and fund their own transactions.

For another Convex deployment, set RELAY_WALLET_ORIGIN to the public Vercel origin, RELAY_WALLET_STORAGE_SECRET to a private 32-byte hex key, and RELAY_FALLBACK_PAYEE and RELAY_RESERVE_PAYEE to the testnet payout addresses. Back up the storage key securely. Update the API rewrite destinations in vercel.json to the new Convex HTTP actions URL.


Open **Connect wallet** from the landing page or the workspace toolbar. Select an injected Ethereum-compatible wallet, switch to QDay Aevum, and sign in. Relay creates a separate workspace and a dedicated delegated operator for that wallet. The owner key stays in the wallet.

1. Create the operator and deploy the treasury. If you reload during deployment, use the saved transaction or paste its hash under **Resume an existing deployment**.
2. Approve the desired tUSD8 amount, deposit it into the treasury, and send some tQDAY to the operator for gas. The demonstration fallback currently costs 1.25 tUSD8.
3. Authorize the operator with per-purchase, daily, lifetime, and expiration limits. Allow Beacon Search or Vector Archive to receive payments from the operator.
4. Open the wallet workspace to use agents, workflow schedules, procurement, receipts, and audit logs. Keys created in this workspace use the same agent SDK endpoints.
5. Return to **Manage wallet** to withdraw tUSD8 back to your wallet, pause settlement, revoke the session on-chain, or replace an expired or revoked operator.

Wallet workspaces are enabled on loopback. On a hosted instance, set **RELAY_WALLET_ORIGIN** to its public HTTPS origin and configure **RELAY_FALLBACK_PAYEE** and **RELAY_RESERVE_PAYEE**. Keep **RELAY_WALLET_DATA** on a persistent, private disk volume. It defaults to a directory next to the workspace state file and stores delegated operator keys and workspace records. Keep one Relay process per data directory. Users sign in again after a server restart. Wallet access requires the wallet signature. The server's Basic password applies to the separate server-managed workspace. Set **RELAY_WALLET_ENABLED=false** to disable wallet workspaces. The provisioned provider services are Relay demonstration endpoints.

## Configure Aevum testnet

The official chain ID is **44005**, RPC is `https://rpc-test.qday.info`, and the six-decimal tUSD8 token is `0x456569838f1d43009A91ebA4263147Afd7233483`. Obtain testnet tQDAY for deployment and operator gas, and tUSD8 for funding. Use dedicated testnet accounts. The public tUSD8 faucet requires an Ethereum mainnet asset balance. Verified challenge participants can use the official Discord faucet, which distributes 5 tUSD8 per eligible account. A 5 tUSD8 deposit is enough for the demo purchase. [Network configuration](https://wiki.qday.info/Knowledge/technical/developer-guide/network-configuration) · [Challenge starter kit](https://github.com/qday-io/aevum-starter-kit#get-test-tokens)

Copy `.env.example` to `.env`, fill in the dedicated operator key and two recipient addresses, and supply the funded owner key as an environment variable only to owner commands. The owner key is unnecessary in the application runtime.

```sh
npm run chain -- operator-address
npm run chain -- deploy
# Set RELAY_TREASURY in .env from the deployment output.
npm run chain -- deposit 20
npm run chain -- authorize <operator-address> 2 5 5 24
npm run chain -- allow <operator-address> <beacon-payee>
npm run chain -- allow <operator-address> <vector-payee>
npm run chain -- status <operator-address>
```

1. Set `RELAY_MODE=aevum` and `RELAY_PASSWORD`, then start the application.
2. Select **Run recovery demo**. Relay displays pending confirmation while the background reconciler checks Aevum. Confirm the receipt in **Payments** and follow the explorer link. In **Agents**, confirm that Beacon Search completed the original query.
3. Test a policy rejection and use `npm run chain -- revoke <operator-address>` to demonstrate on-chain revocation. Run another recovery to confirm the revoked operator cannot initiate a purchase.

To verify source, run `npm run compile` and submit `artifacts/verification-input.json` as Solidity Standard JSON on the Aevum Blockscout contract page. Use Solidity 0.8.30, the `RelayTreasury` contract name, and ABI-encoded constructor argument `0x456569838f1d43009A91ebA4263147Afd7233483`. Use the checked-in Foundry profile or encode the argument with `cast abi-encode 'constructor(address)' 0x456569838f1d43009A91ebA4263147Afd7233483`. [Aevum contract verification](https://wiki.qday.info/Knowledge/technical/developer-guide/contract-verification)

| Environment variable | Purpose |
| --- | --- |
| `RELAY_MODE` | `sandbox` by default or `aevum` for testnet settlement |
| `RELAY_HOST` / `RELAY_PORT` | Bind address and port, default `127.0.0.1:4173` |
| `RELAY_PASSWORD` | Workspace password, required for Aevum and non-loopback binding |
| `RELAY_DATA` | Optional state-file path, defaults to `data/<mode>.json` |
| `RELAY_RPC` | Optional Aevum RPC override |
| `RELAY_TREASURY` | Deployed RelayTreasury address |
| `RELAY_OPERATOR_KEY` | Dedicated Aevum operator EOA key with native gas funds |
| `RELAY_FALLBACK_PAYEE` | Beacon Search's treasury-allowlisted payout address |
| `RELAY_RESERVE_PAYEE` | Vector Archive's treasury-allowlisted payout address |
| `RELAY_OWNER_KEY` | Only provided to deployment and owner commands |
| `RELAY_URL` | Base URL used by the optional CLI |

## Developer API

All control-plane writes are JSON POSTs to `/api/actions/<action>` with `X-Relay-Client: operations`. Hosted clients authenticate with HTTP Basic as `relay`. `GET /api/state` reads the current snapshot. The deposit and policy APIs accept decimal tUSD8. State and provider quotes report integer micro-tUSD8. Run and recovery requests accept a caller-generated `requestKey`; keep it stable when retrying a request. An action response may contain a pending incident. Poll state for the final task and receipt.

```javascript
import { connectRelay } from './sdk/relay.mjs';

const relay = connectRelay();
const { result } = await relay.run({
  agent: 'research-agent',
  input: 'Infrastructure reliability',
  requestKey: 'research-01'
});
const task = (await relay.state()).tasks.find(task => task.id === result.task);
console.log(task);
```

```sh
node --env-file-if-exists=.env scripts/relay.mjs run research-agent "RPC availability" rpc-01
node --env-file-if-exists=.env scripts/relay.mjs simulate beacon 3
```

A standard-library Python client lives at `sdk/relay.py`. It supports workspace inspection, agent registration, task execution, and policy simulation.

### Scoped access and workflows

Use **Developers · API keys** to mint a revocable credential limited to one agent's workloads. Pass the credential as a Bearer token to the agent endpoints documented in the OpenAPI schema. The JavaScript client accepts an apiKey option. Each agent can also have a daily allocation below the workspace cap.

Use **Workflows** to create a named task and interval, run it once, or enable its schedule. The server executes due jobs and records results. A due job waits while recovery needs approval or settlement. Missed intervals are coalesced into one run after restart.

The MCP stdio server exposes run-task and get-task tools. Start node scripts/mcp.mjs from an MCP client with RELAY_AGENT_KEY in the process environment. Set RELAY_URL when connecting outside localhost. Reuse the request key on retries. [MCP SDK](https://github.com/modelcontextprotocol/typescript-sdk)

## Verification and rollout

```sh
npm test
npm run compile
RELAY_ANVIL="$(command -v anvil)" npm test
```

The Anvil suite deploys the real RelayTreasury contract and a test ERC-20 fixture to a local EVM with chain ID 44005. It verifies payment and receipt handling across a service restart, invalid recipients, individual and aggregate limits, replay rejection, owner-only withdrawals, pausing, and revocation. Public Aevum deployment and source verification require funded testnet accounts. No deployed address or public transaction is supplied with this package.

The release implements a single-workspace, single-process recovery console using demo providers and an Aevum-configurable custom treasury. Relay's paywall uses HTTP 402 and a confirmed Relay receipt. Official x402 facilitator settlement, ERC-4337 smart accounts, stablecoin paymaster, and ERC-8004 identities are future integrations. The current EOA operator pays native testnet gas. The documented QDay SDK availability is separate from Relay’s own clients. [QDay developer documentation](https://wiki.qday.info/Knowledge/technical/developer-guide/ai-agent-development)

The broader product roadmap includes multi-tenant workspaces and roles, an external provider marketplace, general-purpose gateways and adapters, metering, a visual workflow builder, external alert delivery and webhooks, and distributed worker infrastructure. Escrow, subscriptions, hierarchical delegation, and enterprise operations are further phases. A potential business model combines usage-based procurement fees with paid monitoring and routing for agent operators.
