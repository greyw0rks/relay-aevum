import { illustrativeDashboard } from './execution.js'
import { codePanel, exampleProviders, glyph, topology } from './topology.js'

const app = document.querySelector('#app')
const brand = `<a class="brand nav__logo" href="/" aria-label="Relay home"><img src="/relay.svg" alt=""><span>Relay</span></a>`
const button = (label, href, style = '', icon = '') =>
  `<a class="button ${style}" href="${href}">${icon ? glyph(icon) : ''}${label}</a>`
const phases = [
  { label: 'Primary route active', provider: 'atlas', status: 'Requests delivered through Atlas Index' },
  { label: 'Provider unavailable', provider: null, status: 'Atlas Index returned HTTP 503' },
  {
    label: 'Alternative selected',
    provider: 'beacon',
    status: 'Beacon Search passed availability and policy checks'
  },
  { label: 'Budget authorized', provider: 'beacon', status: '1.25 tUSD8 reserved within the spending cap' },
  {
    label: 'Illustrative settlement',
    provider: 'beacon',
    status: 'A confirmed receipt unlocks the replacement lease'
  },
  { label: 'Workload restored', provider: 'beacon', status: 'Beacon Search completed the original workload' }
]
const samplePolicy = [
  ['Settlement asset', 'tUSD8'],
  ['Daily spending cap', '5.00 tUSD8'],
  ['Maximum purchase', '2.00 tUSD8'],
  ['Approved providers', 'Beacon Search, Vector Archive'],
  ['Minimum observed uptime', '99%'],
  ['Session duration', '24 hours'],
  ['Emergency control', 'Pause or revoke']
]
const resources = [
  ['Data APIs', 'database', 'Available in the sandbox'],
  ['AI inference', 'network', 'Integration roadmap'],
  ['Compute', 'cpu', 'Integration roadmap'],
  ['Blockchain RPC', 'waypoints', 'Integration roadmap'],
  ['Search', 'search', 'Integration roadmap'],
  ['Storage', 'hard-drive', 'Integration roadmap'],
  ['Browser execution', 'panels-top-left', 'Integration roadmap'],
  ['Specialized agents', 'bot', 'Integration roadmap']
]
let telemetry
const money = (value) => (value / 1e6).toFixed(2)
function previewGraph() {
  if (!telemetry) return topology({ simulation: true, phaseText: 'Example provider transition' })
  const providers = exampleProviders.map((p) => {
    const sample = telemetry.providers.find((item) => item.id === p.id)
    return {
      ...p,
      label:
        sample?.available == null
          ? 'Awaiting probe'
          : sample.available
            ? p.id === telemetry.route
              ? 'Routing'
              : 'Healthy'
            : 'Unavailable',
      tone: sample?.available === false ? 'critical' : p.id === telemetry.route ? 'online' : 'plain'
    }
  })
  return topology({ providers, route: telemetry.route, phaseText: 'Current route in the isolated sandbox' })
}
const previews = {
  Overview: () =>
    `<div class="mini-overview"><div><small>Available sandbox funds</small><strong>${telemetry ? money(telemetry.balance) : '—'} <span>tUSD8</span></strong></div><div><small>Providers online</small><strong>${telemetry ? telemetry.providers.filter((p) => p.available).length + ' / ' + telemetry.providers.length : '—'}</strong></div><div><small>Recovered incidents</small><strong>${telemetry?.recoveries ?? '—'}</strong></div></div>${previewGraph()}`,
  Infrastructure: () => previewGraph(),
  Procurement: () =>
    telemetry?.recentOrders.length
      ? sampleRows(
          ['Chosen provider', 'Amount', 'Order state'],
          telemetry.recentOrders.map((order) => [
            exampleProviders.find((p) => p.id === order.provider)?.name,
            money(order.amount) + ' tUSD8',
            order.status
          ])
        )
      : '<p class="empty">Run the guided demo to see which provider Relay selects.</p>',
  Security: () => policyPreview(),
  Incidents: () =>
    telemetry?.latest.length
      ? sampleRows(
          ['Latest recovery event'],
          telemetry.latest.map((label) => [label])
        )
      : '<p class="empty">Run the guided demo to see the recovery events here.</p>',
  Payments: () =>
    telemetry?.recentOrders.length
      ? sampleRows(
          ['Provider', 'Amount', 'Settlement'],
          telemetry.recentOrders.map((order) => [
            exampleProviders.find((p) => p.id === order.provider)?.name,
            money(order.amount) + ' tUSD8',
            order.status
          ])
        )
      : '<p class="empty">Sandbox orders appear here after a recovery.</p>'
}
function sampleRows(columns, rows) {
  return `<div class="tablewrap"><table><thead><tr>${columns.map((c) => `<th scope="col">${c}</th>`).join('')}</tr></thead><tbody>${rows.map((row) => `<tr>${row.map((value) => `<td>${value}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`
}
function policyPreview() {
  return `<div class="policy-example panel"><div class="policy-heading">${glyph('shield-check')} <strong>Agent spending policy</strong><span class="tag green">Sandbox policy</span></div>${samplePolicy.map(([label, value]) => `<div class="kv"><span>${label}</span><strong>${value}</strong></div>`).join('')}</div>`
}
function networkNav() {
  return `<header class="site-nav nav"><div class="site-wrap wrap site-nav-inner">${brand}<button type="button" class="button icononly clean site-menu nav__toggle" aria-label="Toggle navigation" aria-controls="site-links" aria-expanded="false" data-site-menu>${glyph('menu')}</button><nav id="site-links" aria-label="Primary"><a href="/#product">Product</a><a href="/#developers">Developers</a><a href="/#network">Network</a><a href="/#security">Security</a></nav><div class="site-actions nav__actions"><a class="site-docs" href="/docs">Docs</a>${button('Connect wallet', '/wallet')}${button('Launch Relay', '/app', 'primary')}</div></div></header>`
}
function story() {
  const steps = [
    ['Define the workload', 'Register an agent and connect its workload.', 'bot'],
    ['Authorize spending', 'Set the operating budget and approve providers.', 'shield-check'],
    ['Execute the task', 'Route requests and acquire access within policy.', 'activity'],
    ['Recover the route', 'Buy an eligible replacement and retry the original task.', 'route']
  ]
  return `<section class="market-section site-wrap wrap" id="product"><div class="market-intro"><h2>Agents are autonomous.<br>Their infrastructure isn’t.</h2><p>An endpoint goes down. Credits run out. Someone has to find a new provider, pay for access, and reconnect the workload. Relay can do that inside the limits you set.</p></div>
  <div class="problem-strip"><div>${glyph('server-off')}<strong>Providers fail</strong><p>Outages, limited credits, and rate limits interrupt the workload.</p></div><div>${glyph('route')}<strong>Manual switching costs time</strong><p>Someone has to find a replacement, buy access, and reconnect the agent.</p></div><div>${glyph('shield-alert')}<strong>Unlimited budgets create risk</strong><p>Delegated permissions bound what an agent can spend and who it can pay.</p></div></div>
  <ol class="process">${steps.map(([title, copy, iconName]) => `<li><span class="process-icon">${glyph(iconName)}</span><h3>${title}</h3><p>${copy}</p></li>`).join('')}</ol></section>`
}
function showcase() {
  return `<section class="market-band"><div class="market-section site-wrap wrap"><div class="market-intro compact"><h2>Recovery in the console.</h2><p>Inspect the provider decision, the access lease, and the payment that brought an agent back online.</p></div>
  <div class="product-frame frame"><div class="frame-bar"><span>${glyph('layout-dashboard')} Relay workspace</span><span id="preview-mode" class="mono">Console preview</span></div><div class="tabs showcase-tabs" aria-label="Console preview">${Object.keys(
    previews
  )
    .map(
      (k) =>
        `<button type="button" class="tab" data-preview="${k}" aria-pressed="${k === 'Overview'}">${k}</button>`
    )
    .join(
      ''
    )}</div><div class="frame-panel" id="frame-panel">${previews.Overview()}</div></div></div></section>`
}
function recoveryPreview() {
  return `<section class="market-section site-wrap wrap market-split recovery-preview">
    <div><h2>Recover the original workload.</h2><p>Relay finds an eligible replacement, reserves the spend, and verifies payment before retrying the same request.</p>${button('Run the guided demo', '/demo', '', 'play')}</div>
    <div class="recovery-preview-route">
      <div class="recovery-entry failed">${glyph('siren')}<div><strong>Provider unavailable</strong><small>Atlas Index · HTTP 503</small></div></div>
      <div class="recovery-entry procurement">${glyph('route')}<div><strong>Replacement selected</strong><small>Beacon Search · Eligible provider</small></div></div>
      <div class="recovery-entry settling">${glyph('receipt-text')}<div><strong>Payment verified</strong><small>1.25 tUSD8 · Within policy</small></div></div>
      <div class="recovery-entry success">${glyph('circle-check')}<div><strong>Workload resumed</strong><small>Original data request delivered</small></div></div>
    </div>
  </section>`
}

function narrative() {
  return `<section class="market-section site-wrap wrap market-split" id="security"><div><h2>Autonomy within the limits you set.</h2><p>Set purchase caps and provider allowlists. Review exceptions, monitor every deduction, and revoke delegated spending when a session should end.</p>${button('Explore spending policies', '/app/policies', '', 'shield-check')}</div>${policyPreview()}</section>
 <section class="market-band" id="developers"><div class="market-section site-wrap wrap market-split"><div><h2>One integration for multiple providers.</h2><p>Give an agent a scoped API key, submit a workload, and use the same request key on retries. Read the result and trace any recovery in the console.</p>${button('Read documentation', '/docs', '', 'book-open')}</div>${codePanel()}<div class="developer-path"><p><strong>Connect</strong> · Generate an agent-scoped key.</p><p><strong>Execute</strong> · Send a stable request ID with your query.</p><p><strong>Trace</strong> · Inspect the task and any recovery receipt.</p></div></div></section>
 <section class="market-section site-wrap wrap" id="network"><div class="market-intro"><h2>Infrastructure for agent workloads.</h2><p>The sandbox runs three working data endpoints. Support for other infrastructure categories is on the integration roadmap.</p></div>
 <div class="resource-matrix grid">${resources.map(([title, ic, copy], index) => `<div class="${['execution', 'procurement', 'recovery', 'settling', 'consumption', 'success', 'execution', 'procurement'][index]}">${glyph(ic)}<strong>${title}</strong><small>${copy}</small></div>`).join('')}</div></section>
 <section class="market-band"><div class="market-section site-wrap wrap market-split network-section"><div><h2>Programmable payments on Aevum.</h2><p>Relay’s Aevum adapter uses tUSD8 for provider access. A custom treasury enforces the operator’s spending caps, expiry, and recipient allowlist. The sandbox demonstrates the workflow with local balances.</p><a href="https://wiki.qday.info/Knowledge/reference/chains" target="_blank" rel="noopener">Aevum network documentation</a></div>
 <dl class="network-ledger"><div><dt>Settlement network</dt><dd>QDay Aevum testnet</dd></div><div><dt>Chain identifier</dt><dd>44005</dd></div><div><dt>Settlement asset</dt><dd>tUSD8</dd></div><div><dt>Application access</dt><dd>Local sandbox</dd></div></dl><ol class="settlement-route"><li>${glyph('clipboard-check')}<strong>Validate quote</strong><small>Check the amount and recipient.</small></li><li>${glyph('shield-check')}<strong>Authorize spend</strong><small>Enforce session expiry and limits.</small></li><li>${glyph('receipt-text')}<strong>Verify receipt</strong><small>Match the settlement before access.</small></li></ol></div></section>
 <section class="market-section site-wrap wrap market-split"><div><h2>Where Relay fits.</h2><p>Relay is designed for agents with dependencies, operating budgets, and work that needs to finish.</p></div><div class="use-cases">
 <details open><summary>AI research agents</summary><p>Recover from an unavailable research data endpoint and finish the same query.</p></details>
 <details><summary>Agent operations teams</summary><p>Track which scenarios fail, where funds go, and what each workload costs.</p></details>
 <details><summary>Infrastructure providers</summary><p>Use the demo services to understand how paid access and verifiable delivery fit together.</p></details>
 <details><summary>Trading infrastructure</summary><p>On the integration roadmap, Relay’s recovery pattern could carry a workload across compatible RPC endpoints.</p></details>
 <details><summary>Coding agents</summary><p>A future compute adapter could buy a replacement execution environment when the original becomes unavailable.</p></details>
 <details><summary>Enterprise operations</summary><p>Spending histories, incident reports, and approvals give operational teams an auditable record of recovery.</p></details>
 </div><div class="market-access"><h3>Sandbox access and commercial plans</h3><p>Run the sandbox locally. Usage-based procurement fees and paid team operations are planned.</p></div></section>
 <section class="market-close"><div class="site-wrap wrap"><h2>Your agents have work to do.<br>Keep them running.</h2><div class="row-actions">${button('Create your first agent', '/onboarding', 'primary', 'plus')}${button('Explore the demo', '/demo', '', 'play')}</div><div class="close-signal" aria-hidden="true"><svg viewBox="0 0 1080 150" preserveAspectRatio="none"><path d="M0 75h290l78-50h72l129 100h75l75-50h361"/><path d="M0 98h316l54-36h67l128 59h55l55-26h405"/><circle cx="290" cy="75" r="5"/><circle cx="719" cy="75" r="5"/></svg></div></div></section>`
}
function footer() {
  return `<footer class="site-footer closing"><div class="site-wrap wrap"><div class="footer-main"><div>${brand}<p>Policy-controlled infrastructure for autonomous agents.</p></div><div><strong>Product</strong><a href="/app">Dashboard</a><a href="/app/infrastructure">Infrastructure</a><a href="/#security">Security</a></div><div><strong>Developers</strong><a href="/docs">Documentation</a><a href="/openapi.yaml">API reference</a><a href="/demo">Recovery demo</a></div><div><strong>Network</strong><a href="/status">System status</a><a href="https://qday.io/builder-challenge" target="_blank" rel="noopener">Aevum Builder Challenge</a></div></div><div class="footer-base"><span>Relay</span><span>Sandbox and Aevum testnet</span></div></div></footer>`
}
export function startLanding(login) {
  document.body.classList.add('marketing')
  if (login) {
    document.title = 'Workspace access · Relay'
    app.innerHTML =
      networkNav() +
      `<main id="main" class="site-wrap wrap login-page" tabindex="-1"><h1>Open your Relay workspace.</h1><p>The local sandbox is available on this device. If a workspace password is configured, your browser will prompt you to sign in as <code>relay</code>.</p>${button('Connect wallet', '/wallet', 'primary') + button('Open sandbox', '/app?workspace=sandbox')}</main>` +
      footer()
  } else {
    app.innerHTML =
      networkNav() +
      `<main id="main" tabindex="-1">
    <section class="landing-hero hero" data-enter><div class="site-wrap wrap hero-grid">
      <div class="landing-copy hero__text"><h1>Keep your agents running.</h1><p>Autonomous infrastructure procurement, programmable payments, and intelligent recovery. All within the financial boundaries you define.</p>
      <div class="row-actions">${button('Launch Relay', '/app', 'primary')}${button('Watch Demo', '/demo', '', 'play')}</div>
      <div class="hero-promise">${glyph('shield-check')} Policy-controlled payments <span></span> Automatic recovery</div></div>
      <div class="hero-visual hero__media"><div id="hero-network"></div><div class="scenario-controls"><div><small id="phase-note">Requests delivered through Atlas Index</small></div><div><button type="button" class="button icononly" data-phase="pause" aria-label="Pause simulation">${glyph('pause')}</button><button type="button" class="button icononly" data-phase="next" aria-label="Next simulation step">${glyph('skip-forward')}</button></div></div></div>
    </div><div class="site-wrap wrap hero-foundation"><span>Built for Aevum testnet</span></div></section>
    ${story()}${showcase()}${recoveryPreview()}${narrative()}</main>${footer()}`
    let phase = 0,
      paused = matchMedia('(prefers-reduced-motion: reduce)').matches
    function draw() {
      const selected = phases[phase]
      document.querySelector('#hero-network').innerHTML = illustrativeDashboard(phase)
      document.querySelector('#phase-note').textContent = selected.status
      const play = document.querySelector('[data-phase="pause"]')
      play.innerHTML = glyph(paused ? 'play' : 'pause')
      play.setAttribute('aria-label', paused ? 'Play simulation' : 'Pause simulation')
    }
    draw()
    fetch('/api/demo/preview')
      .then((response) => (response.ok ? response.json() : null))
      .then((value) => {
        if (!value) return
        telemetry = value
        document.querySelector('#preview-mode').textContent = 'Sandbox telemetry'
        const current = document.querySelector('[data-preview][aria-pressed="true"]').dataset.preview
        document.querySelector('#frame-panel').innerHTML = previews[current]()
      })
      .catch(() => {})
    const visual = document.querySelector('.hero-visual')
    setInterval(() => {
      if (
        !paused &&
        !visual.matches(':hover') &&
        !visual.contains(document.activeElement) &&
        visual.getBoundingClientRect().bottom > 0
      ) {
        phase = (phase + 1) % phases.length
        draw()
      }
    }, 3200)
    document.addEventListener('click', (event) => {
      const control = event.target.closest('[data-phase]')
      if (control) {
        if (control.dataset.phase === 'pause') paused = !paused
        else {
          paused = true
          phase = (phase + 1) % phases.length
        }
        draw()
      }
      const tab = event.target.closest('[data-preview]')
      if (tab) {
        document
          .querySelectorAll('[data-preview]')
          .forEach((item) => item.setAttribute('aria-pressed', String(item === tab)))
        document.querySelector('#frame-panel').innerHTML = previews[tab.dataset.preview]()
      }
    })
  }
  document.addEventListener('click', (event) => {
    const menu = document.querySelector('[data-site-menu]')
    const nav = document.querySelector('#site-links')
    if (event.target.closest('[data-site-menu]')) {
      const opened = menu.getAttribute('aria-expanded') === 'true'
      menu.setAttribute('aria-expanded', String(!opened))
      nav.classList.toggle('open', !opened)
    } else if (event.target.closest('#site-links a')) {
      menu.setAttribute('aria-expanded', 'false')
      nav.classList.remove('open')
    }
  })
  document.querySelector('.skip').addEventListener('click', (event) => {
    event.preventDefault()
    document.querySelector('#main').focus()
  })
}
