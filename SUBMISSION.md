# Relay

**Tagline**
Keep your agents running.

**Project brief**
Relay keeps autonomous agents working when their infrastructure provider fails. It finds an eligible replacement, settles payment within the owner's limits, and retries the original workload with a traceable record of what happened.

## The problem

Autonomous agents rely on APIs and other infrastructure they cannot always count on. When a provider returns an error, runs out of capacity, or requires payment, an agent can stall even if the workload itself is healthy. An operator then has to diagnose the failure, select a replacement, arrange access, and restart the task. Giving the agent an unrestricted wallet exchanges downtime for uncontrolled spending. Relay addresses both failures by making recovery automatic within owner-defined permissions.

## How it works

1. An operator registers an agent and sets its budget and provider policy. In Aevum mode, the owner connects a browser wallet, deploys a Relay treasury, funds it, and authorizes a dedicated operator with payment limits and an expiration.
2. Relay routes the workload to its provider and monitors health. When the provider fails, Relay checks replacement availability, quotes, and policy, then selects the cheapest eligible option.
3. Relay reserves the amount and requests a payment. In Aevum mode it checks for the matching confirmed treasury event before granting the agent access to the replacement service.
4. Relay retries the original request and records the outcome. The timeline, procurement board, receipts, and audit log tie each stage to the same workload.

## Key features

- **Run and schedule agent workloads** through the console and use scoped API keys with the hosted Node backend.
- **Recover automatically from provider failures** and compare provider quotes and decisions.
- **Control delegated spending** with per-purchase, daily, and session limits, provider allowlists, expiry, pause, and revocation.
- **Set up a wallet-managed treasury** on QDay Aevum from the Node deployment, including deposits, withdrawals, and on-chain session management.
- **Inspect the evidence** through the execution timeline, procurement board, incident history, receipts, and audit log.
- **Try the public sandbox** without connecting a wallet or sending funds.

## Tech stack

- **Frontend** · JavaScript ES modules, HTML, CSS, SVG, and Lucide icons.
- **Backend** · Node.js 22, REST API, file-backed state, background reconciliation, scoped agent keys, and JavaScript and Python SDKs.
- **Blockchain** · QDay Aevum testnet, Solidity RelayTreasury contract, Viem, tUSD8 settlement, and browser wallets through EIP-1193 and EIP-6963.
- **Verification and deployment** · Node test runner, Anvil, Docker, GitHub Actions, and GitHub Pages for the browser sandbox.

## Submission links

- **Website** · https://greyw0rks.github.io/relay-aevum/
- **GitHub repository** · https://github.com/greyw0rks/relay-aevum
- **Logo** · assets/Relay-logo.svg

The public website runs the sandbox engine in the browser, with simulated funds and providers. Wallet-managed treasuries, external agent API access, and background recovery outside the browser require the Node deployment documented in the repository.
