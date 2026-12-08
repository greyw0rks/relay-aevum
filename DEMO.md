# Relay demo script

Run time target: 4 minutes. Open the landing page, use **Watch Demo**, and run the provider outage in the isolated sandbox. Open the console to demonstrate agent, budget, and policy details. Use Aevum mode only after funding the treasury and operator and verifying source in the explorer. If presenting the packaged sandbox, call out sandbox balances and show the local EVM verification separately.

| Time | On screen | Say and do |
| --- | --- | --- |
| 0:00–0:35 | Overview and Agents | “An agent’s infrastructure can go down while its work is still needed. Relay lets the agent acquire a replacement within permission limits.” Run the research task through Atlas Index and open its result. |
| 0:35–1:10 | Treasury and Session keys | Show the funded treasury, 2 tUSD8 payment cap, 5 tUSD8 daily cap, operator expiration and approved provider recipients. |
| 1:10–2:05 | Chaos lab and Incidents | Select **Provider outage** and click **Run scenario**. Use **Play history** to show Atlas Index’s HTTP 503, Beacon Search’s selection, and the payment and recovery stages. Open the completed procurement card. |
| 2:05–2:50 | Payments, Resources, Agents | Open the receipt and show the payment evidence, remaining funds, and lease. Open the completed task and confirm Beacon Search served the original query. In Aevum mode, open the explorer transaction. |
| 2:50–3:40 | Chaos lab and Session keys | Simulate a 3 tUSD8 payment and show the rejection. Revoke the session. For the live testnet demo, use the owner CLI to revoke the on-chain operator. Rerun recovery and show that a new purchase was blocked. |
| 3:40–4:00 | Overview | “Relay reconnects the workload and leaves a record of what failed, why the replacement was chosen, what it cost, and which task finished.” |

## Evidence to attach

- Public code repository, accessible demo or built container image, and relevant setup documentation.
- Verified Aevum treasury source and deployment transaction URLs.
- One successful purchase transaction, a completed task, and the corresponding incident.
- One cap rejection and one post-revocation attempt.
- A short recording or live presentation following the steps above.
