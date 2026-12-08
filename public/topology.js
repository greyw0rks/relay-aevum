export const escapeHtml = (value) =>
  String(value ?? '').replace(
    /[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]
  )
export const glyph = (name) => `<img class="icon img-icon" src="/icon/${name}.svg" alt="" aria-hidden="true">`
export function applyTheme(theme = localStorage.getItem('relay-theme') || 'light') {
  const dark = theme === 'dark' || (theme === 'system' && matchMedia('(prefers-color-scheme: dark)').matches)
  document.documentElement.dataset.theme = dark ? 'dark' : 'light'
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', dark ? '#151A25' : '#E7EAF2')
}
export function changeTheme(theme) {
  if (!['dark', 'light', 'system'].includes(theme)) return
  localStorage.setItem('relay-theme', theme)
  applyTheme(theme)
}
matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => applyTheme())

const escape = escapeHtml
const routes = [
  'M455 166H505C547 166 526 61 576 61H624',
  'M455 166H624',
  'M455 166H505C547 166 526 271 576 271H624'
]
const topologyStatus = (label, tone) =>
  `<span class="topology-state ${tone}"><span></span>${escape(label)}</span>`
export const exampleProviders = [
  {
    id: 'atlas',
    name: 'Atlas Index',
    role: 'Primary data API',
    label: 'Unavailable',
    tone: 'critical',
    icon: 'database',
    note: 'HTTP 503'
  },
  {
    id: 'beacon',
    name: 'Beacon Search',
    role: 'Replacement data API',
    label: 'Routing',
    tone: 'online',
    icon: 'radio-tower',
    note: '1.25 tUSD8'
  },
  {
    id: 'vector',
    name: 'Vector Archive',
    role: 'Reserve data API',
    label: 'Standby',
    tone: 'plain',
    icon: 'layers',
    note: '1.75 tUSD8'
  }
]
export function topology({
  agent = 'Research Agent',
  route = 'beacon',
  providers = exampleProviders,
  simulation = false,
  agentHref = '',
  details = false,
  zoom = 1,
  phaseText,
  step
} = {}) {
  const nodes = providers
    .map((p, i) => {
      const inside = `<span class="topo-icon">${glyph(p.icon || 'server')}</span><span class="node-copy"><strong>${escape(p.name)}</strong><small>${escape(p.role)}</small></span>${topologyStatus(p.label, p.tone)}`
      const attrs = `class="topo-node provider-node node-${i} ${p.tone}" title="${escape(p.note || p.label)}"`
      return details
        ? `<a ${attrs} href="/app/infrastructure/${escape(p.id)}">${inside}</a>`
        : `<div ${attrs}>${inside}</div>`
    })
    .join('')
  return `<div class="topology ${simulation ? 'illustrative' : ''}" aria-label="Relay infrastructure topology">
    <div class="topology-header"><strong>${glyph('waypoints')} Infrastructure topology</strong><span class="topology-mode"><i></i>${simulation ? 'Illustrative simulation' : 'Workspace telemetry'}</span></div>
    <div class="topology-viewport">
      <div class="topology-board" style="--zoom:${zoom}">
        <svg class="route-lines" viewBox="0 0 860 332" preserveAspectRatio="none" aria-hidden="true">
          <path class="route-extra" d="M0 166h47m744 0h69M358 0v111m0 110v111M0 61h45m747 210h68"/>
          <path class="route-active" d="M207 166H302"/>
          ${routes.map((d, i) => `<path d="${d}" class="route-wire ${providers[i]?.tone === 'critical' ? 'route-failed' : providers[i]?.id === route ? 'route-active' : ''}"/>`).join('')}
          <path class="route-pulse" d="M207 166H302"/>
          ${routes.map((d, i) => (providers[i]?.id === route && providers[i]?.tone !== 'critical' ? `<path class="route-pulse" d="${d}"/>` : '')).join('')}
          <circle cx="505" cy="166" r="4" class="route-joint"/>
        </svg>
        ${agentHref ? `<a href="${escape(agentHref)}" class="topo-node agent-node">` : '<div class="topo-node agent-node">'}<span class="topo-icon">${glyph('bot')}</span><span class="node-copy"><strong>${escape(agent)}</strong><small>Agent</small></span>${agentHref ? '</a>' : '</div>'}
        <div class="topo-node engine-node"><img src="/relay.svg" alt=""><span class="node-copy"><strong>Relay Engine</strong><small>Policy & routing</small></span></div>
        ${nodes}
      </div>
    </div>
    <div class="topology-bottom"><span>${glyph(simulation ? 'play' : 'activity')} ${escape(phaseText || 'Routing follows the active provider')}</span><span class="topology-unit">${simulation ? (step ? 'Step ' + step + ' of 6' : 'Example route') : 'HTTP probes'}</span></div>
  </div>`
}
export const codeExamples = {
  TypeScript: `import { connectRelay } from './sdk/relay.mjs';

const relay = connectRelay({ apiKey: process.env.RELAY_AGENT_KEY });

const { task } = await relay.run({
  input: "Infrastructure reliability",
  requestKey: "research-01"
});

console.log(await relay.task(task.id));`,
  Python: `import os
from relay import Relay

relay = Relay(api_key=os.environ["RELAY_AGENT_KEY"])
result = relay.run_agent("Infrastructure reliability", "research-01")
print(relay.task(result["task"]["id"]))`,
  REST: `curl http://localhost:4173/api/agent/run \\
  -H "Authorization: Bearer $RELAY_AGENT_KEY" \\
  -H "Content-Type: application/json" \\
  -d '{"input":"Infrastructure reliability",
       "requestKey":"research-01"}'`,
  CLI: `node scripts/relay.mjs run research-agent \\
  "Infrastructure reliability" research-01`,
  MCP: `MCP command
  node scripts/mcp.mjs

Environment
  RELAY_AGENT_KEY=<scoped agent key>
  RELAY_URL=http://localhost:4173

Tools
  relay_run_task
  relay_get_task`
}
let preferredLanguage = 'TypeScript'
export function codePanel(language = preferredLanguage) {
  const code = codeExamples[language] || codeExamples.TypeScript
  return `<div class="code-panel panel" data-code-panel><div class="code-head"><div class="tabs" aria-label="Code examples">${Object.keys(
    codeExamples
  )
    .map(
      (k) =>
        `<button type="button" class="tab" data-language="${k}" aria-pressed="${k === language}">${k}</button>`
    )
    .join(
      ''
    )}</div><button class="button icononly clean" type="button" aria-label="Copy code" data-copy-code>${glyph('copy')}</button></div><pre><code>${escape(code)}</code></pre></div>`
}
document.addEventListener('click', async (event) => {
  const change = event.target.closest('[data-language]')
  if (change) {
    preferredLanguage = change.dataset.language
    const panel = change.closest('[data-code-panel]')
    panel.outerHTML = codePanel(change.dataset.language)
    document.querySelector('[data-language="' + change.dataset.language + '"]')?.focus({ preventScroll: true })
  }
  const copy = event.target.closest('[data-copy-code]')
  if (copy) {
    const code = copy.closest('[data-code-panel]').querySelector('code').textContent
    try {
      await navigator.clipboard.writeText(code)
      copy.setAttribute('aria-label', 'Code copied')
      copy.innerHTML = glyph('check')
    } catch {
      copy.setAttribute('aria-label', 'Copy unavailable. Select the code to copy.')
    }
  }
})
