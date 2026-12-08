# Relay UI

Relay uses a light operations dashboard with blue-gray canvases, white cards, a compact left navigation rail, and a collapsible workspace intelligence panel. Dark and system themes are available in Settings. The app serves Plus Jakarta Sans and JetBrains Mono locally.

## Agent Operations

The execution timeline reads workloads, recovery stages, scheduled workflows, and payment markers from the current workspace. It offers agent filters, expandable lanes, three time scales, and event playback over recorded history. The widths represent elapsed time, with a minimum clickable mark for short operations. Blue indicates execution, violet procurement, magenta resource use, yellow recovery, cyan payment activity, green completion, and red failure.

The procurement board follows recorded lifecycle stages. Cards open a drawer with the workload, route, policy context, timeline, and settlement evidence where available. The intelligence panel summarizes budgets, scheduled activity, task success, provider usage, recent settlements, and session status.

## Landing and demo

The landing page uses an illustrative dashboard animation with pause and step controls, alongside an interactive console preview backed by isolated sandbox telemetry. The guided demo uses a separate sandbox state file. Run a provider outage, then play the recorded timeline to see the procurement card advance through its stages. Open the card to inspect the provider switch and sandbox receipt. A configured and funded Aevum workspace supplies explorer evidence when a payment confirms on-chain.

The app uses native JavaScript, CSS, and SVG for charting, animation, and topology. See the README for sandbox and Aevum setup.
