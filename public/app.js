import { playbackTimes, timelineRanges } from './execution.js'
import { changeTheme, codePanel } from './topology.js'
import { consoleViews } from './console-view.js'
document.body.classList.add('operations-app')
const app = document.querySelector('#app'),
  dialog = document.querySelector('#dialog'),
  toast = document.querySelector('#toast')
const nav = [
  [
    'Workspace',
    [
      ['overview', 'Overview', 'layout-dashboard'],
      ['notifications', 'Notifications', 'bell']
    ]
  ],
  [
    'Operations',
    [
      ['agents', 'Agents', 'bot'],
      ['infrastructure', 'Infrastructure', 'server'],
      ['resources', 'Resources', 'layers'],
      ['procurement', 'Procurement', 'shopping-cart'],
      ['incidents', 'Incidents', 'siren']
    ]
  ],
  [
    'Finance',
    [
      ['treasury', 'Treasury', 'wallet'],
      ['budgets', 'Budgets', 'gauge'],
      ['payments', 'Payments', 'receipt-text']
    ]
  ],
  [
    'Automation',
    [
      ['workflows', 'Workflows', 'workflow'],
      ['chaos', 'Chaos Lab', 'flask-conical']
    ]
  ],
  [
    'Security',
    [
      ['policies', 'Policies', 'shield-check'],
      ['sessions', 'Session keys', 'key-round'],
      ['approvals', 'Approvals', 'clipboard-check'],
      ['audit', 'Audit log', 'list-checks']
    ]
  ],
  [
    'Insights',
    [
      ['analytics', 'Analytics', 'chart-no-axes-combined'],
      ['reports', 'Reports', 'chart-column']
    ]
  ],
  [
    'Developers',
    [
      ['developers', 'Integrations', 'code-2'],
      ['api-keys', 'API keys', 'key-round'],
      ['docs', 'Documentation', 'book-open']
    ]
  ]
]
const links = nav.flatMap(([, items]) => items),
  labels = Object.fromEntries(links.map(([key, label]) => [key, label]))
Object.assign(labels, {
  onboarding: 'Onboarding',
  demo: 'Guided demo',
  settings: 'Settings',
  status: 'System status',
  accounting: 'Accounting',
  reports: 'Reports'
})
const options = { intelligenceCollapsed: localStorage.getItem('relay-intelligence') === 'collapsed' }
const demo = /^\/demo\/?$/.test(location.pathname)
options.demo = demo
const selectedWorkspace = new URLSearchParams(location.search).get('workspace')
if (['wallet', 'sandbox'].includes(selectedWorkspace)) sessionStorage.setItem('relay-workspace', selectedWorkspace)
const walletWorkspace = !demo && sessionStorage.getItem('relay-workspace') === 'wallet'
options.walletWorkspace = walletWorkspace
const apiRoot = demo ? '/api/demo' : walletWorkspace ? '/api/wallet/workspace' : '/api'
const groupClosed = new Set(JSON.parse(localStorage.getItem('relay-nav-groups') || '[]'))
let railCollapsed = localStorage.getItem('relay-rail') === 'collapsed'
let state,
  page,
  menu = false,
  busy = false,
  revision = 0,
  timer,
  playbackTimer,
  autoFollow
const pathAlias = {
  overview: '/app',
  docs: '/docs',
  'api-keys': '/app/developers/keys',
  status: '/status',
  onboarding: '/onboarding',
  demo: '/demo'
}
const linkTo = (key) => pathAlias[key] || '/app/' + key
function locationView() {
  const current = new URL(location.href)
  const parts = current.pathname.split('/').filter(Boolean)
  options.step = Math.min(7, Math.max(1, Number.parseInt(current.searchParams.get('step'), 10) || 1))
  options.detailTab = current.searchParams.get('tab')
  if (parts.length === 0) return { key: current.hash.slice(1) || 'overview' }
  if (parts[0] !== 'app') return { key: parts[0] }
  if (parts[1] === 'developers' && parts[2] === 'keys') return { key: 'api-keys' }
  if (parts[1] === 'routing') return { key: 'infrastructure' }
  if (parts[1] === 'organization') return { key: 'settings' }
  return { key: parts[1] || 'overview', id: parts[2] }
}
function navigate(href, focus = true) {
  history.pushState(null, '', href)
  menu = false
  render()
  if (focus) {
    document.querySelector('#main')?.focus({ preventScroll: true })
    window.scrollTo(0, 0)
  }
}
const esc = (value) =>
  String(value ?? '').replace(
    /[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]
  )
const icon = (name) => `<span class="icon" style="--icon:url('/icon/${name}.svg')" aria-hidden="true"></span>`
const box = (name, tone = '') => `<span class="iconbox ${tone}">${icon(name)}</span>`
const money = (value) =>
  new Intl.NumberFormat('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 6 }).format(
    Number(value || 0) / 1e6
  )
const stamp = (value) =>
  new Date(value).toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })
const clock = (value) =>
  new Date(value).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })
const provider = (id) => state.providers.find((p) => p.id === id)?.name || '—'
const agent = (id) => state.agents.find((a) => a.id === id)?.name || '—'
const btn = (label, action, ico = '', variant = '', extra = '') =>
  `<button type="button" class="button ${variant}" data-action="${action}" ${extra}>${ico ? icon(ico) : ''}${label}</button>`
const link = (label, dest, ico = '') =>
  `<a class="button" href="${linkTo(dest)}">${ico ? icon(ico) : ''}${label}</a>`
const tag = (label, tone = '', dot = false) =>
  `<span class="tag ${tone}">${dot ? '<i class="dot" aria-hidden="true"></i>' : ''}${esc(label)}</span>`
const status = (label) =>
  tag(
    label,
    {
      Healthy: 'green',
      Recovered: 'green',
      Confirmed: 'green',
      Completed: 'green',
      Active: 'green',
      Operational: 'green',
      Degraded: 'amber',
      Approved: 'green',
      Pending: 'violet',
      Settling: 'violet',
      'Approval required': 'amber',
      Running: 'violet',
      Failed: 'red',
      Unavailable: 'red',
      Blocked: 'red',
      Denied: 'red',
      Revoked: 'red',
      Paused: 'amber',
      Expired: 'amber'
    }[label],
    true
  )
const header = (title, description, actions = '') =>
  `<div class="sectionhead plaintitle"><div><h1>${title}</h1><p>${description}</p></div>${actions}</div>`
const card = (title, subtitle, body, action = '') =>
  `<section class="card"><div class="cardhead"><div><h2>${title}</h2>${subtitle ? `<p>${subtitle}</p>` : ''}</div>${action}</div>${body}</section>`
const stat = (label, value, sub, ico, tone, unit = '') =>
  `<div class="stat"><div class="stat-top"><span>${label}</span>${box(ico, tone)}</div><div class="stat-value">${value}${unit ? `<span class="stat-unit">${unit}</span>` : ''}</div><small>${sub}</small></div>`
const table = (cols, rows, empty) =>
  rows.length
    ? `<div class="tablewrap"><table><thead><tr>${cols.map((c, i) => `<th scope="col">${['Action', 'Actions', 'Details', 'Result'].includes(c) ? c : `<button class="table-sort" type="button" data-action="sort-table" data-index="${i}">${c}${icon('arrow-up-down')}</button>`}</th>`).join('')}</tr></thead><tbody>${rows.map((r) => `<tr>${r.map((c) => `<td>${c}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`
    : `<p class="empty">${empty}</p>`
const timeline = (steps) =>
  `<ol class="timeline">${steps.map((s, i) => `<li>${box(['siren', 'route', 'wallet', 'circle-check'][Math.min(i, 3)], i === steps.length - 1 ? 'green' : '')}<div><strong>${esc(s.label)}</strong><p>${esc(s.detail)}${s.at ? ' · ' + clock(s.at) : ''}</p></div></li>`).join('')}</ol>`
const kv = (key, value) => `<div class="kv"><span class="muted">${key}</span><strong>${value}</strong></div>`
const shortId = (id) => esc(id.slice(0, 12))
const mobile = matchMedia('(max-width: 850px)')
const dataId = (id) => `data-id="${esc(id)}"`
function shell(body) {
  const brand = `<a href="/" class="brand" aria-label="Relay home"><img src="/relay.svg" alt=""><span>Relay</span></a>`
  if (['demo', 'onboarding', 'status'].includes(page))
    return `<div class="guide-page"><header class="standalone-strip">${brand}<div class="row-actions">${tag(page === 'demo' ? 'Sandbox demo' : state.mode === 'sandbox' ? 'Sandbox' : 'Aevum testnet', 'teal', true)}${btn('', 'theme', 'sun', 'icononly', 'aria-label="Toggle theme"')}</div></header><main class="content" id="main" tabindex="-1">${body}</main></div>`
  const navLink = ([key, label, ico]) =>
    `<a class="navlink" href="${linkTo(key)}" ${page === key ? 'aria-current="page"' : ''} aria-label="${label}" title="${label}">${icon(ico)}<span class="label-copy">${label}</span></a>`
  const collapsed = railCollapsed && !mobile.matches
  return `<div class="shell ${collapsed ? 'narrow' : ''}"><aside class="sidebar ${menu ? 'open' : ''}" id="sidebar" ${mobile.matches && !menu ? 'inert' : ''}>
 <div class="rail-brand">${brand}${btn('', 'collapse', 'panel-left', 'icononly clean collapse-control', `aria-label="${collapsed ? 'Expand' : 'Collapse'} sidebar" aria-pressed="${collapsed}"`)}</div>
 <a class="workspace" href="/app/settings" title="Workspace settings" aria-label="Workspace settings">${box('boxes')}<div><strong>${esc(state.workspace)}</strong><small>${esc(state.workspaceType || 'Personal')} workspace</small></div></a>
 <nav aria-label="Workspace">${nav.map(([group, items]) => `<details class="navgroup" data-group="${group}" ${collapsed || !groupClosed.has(group) || items.some(([key]) => key === page) ? 'open' : ''}><summary class="navtitle">${group}${icon('chevron-right')}</summary>${items.map(navLink).join('')}</details>`).join('')}</nav>
 <div class="sidefoot">${navLink(['settings', 'Settings', 'settings'])}<a class="System" href="/status" title="System status"><i class="dot"></i><span>System status</span></a></div></aside>
 <button type="button" class="menu-shade ${menu ? 'open' : ''}" data-action="menu" aria-label="Close navigation"></button>
 <div class="stage"><header class="topbar"><div class="crumb">${btn('', 'menu', 'menu', 'icononly clean mobile-toggle', `aria-label="Toggle navigation" aria-controls="sidebar" aria-expanded="${menu}"`)}
 <span class="muted hide-mobile">Workspace</span><span class="hide-mobile">${icon('chevron-right')}</span><strong>${labels[page]}</strong></div>
 <div class="topactions">${btn('Search <span class="keys">Ctrl K</span>', 'search', 'search', 'search hide-mobile')}${btn('', 'search', 'search', 'clean icononly mobile-toggle', 'aria-label="Search pages"')}
 <a class="button treasury-link" href="/app/treasury">${icon('wallet')} ${money(Math.max(0, state.balance - state.reserved))} tUSD8</a>
 ${tag(state.mode === 'sandbox' ? 'Sandbox' : 'Aevum testnet', 'teal', true)}
 <a href="/wallet" class="button clean wallet-nav" aria-label="${walletWorkspace ? 'Manage wallet' : 'Connect wallet'}">${icon('wallet')}<span class="hide-mobile">${walletWorkspace ? 'Manage wallet' : 'Connect wallet'}</span></a>
 <a href="/app/notifications" class="button clean icononly" aria-label="Notifications">${icon('bell')}</a>
 ${btn('', 'theme', 'sun', 'clean icononly', 'aria-label="Toggle theme"')}
 <a href="/app/settings" class="button clean icononly hide-mobile" aria-label="Account settings"><span class="avatar">RL</span></a></div></header>
 <main class="content" id="main" tabindex="-1">${body}</main>
 <nav class="mobile-shortcuts" aria-label="Mobile shortcuts">${[
   ['overview', 'Overview', 'layout-dashboard'],
   ['agents', 'Agents', 'bot'],
   ['infrastructure', 'Network', 'waypoints'],
   ['treasury', 'Treasury', 'wallet'],
   ['chaos', 'Chaos Lab', 'flask-conical']
 ]
   .map(
     ([key, label, ico]) =>
       `<a href="${linkTo(key)}" ${page === key ? 'aria-current="page"' : ''}>${icon(ico)}${label}</a>`
   )
   .join('')}</nav></div></div>`
}
function health(p) {
  return p.samples.length ? (p.samples.at(-1).ok ? 'Healthy' : 'Unavailable') : 'Awaiting probe'
}
function bars(p) {
  const items = p.samples.slice(-13)
  const slots = [...Array(13 - items.length).fill(null), ...items]
  return `<span class="probe-strip" role="img" aria-label="${items.filter((x) => x.ok).length} successful of ${items.length} recent checks">${slots.map((x) => `<i class="${x ? (x.ok ? 'good' : 'bad') : ''}"></i>`).join('')}</span>`
}
function providers(full = false) {
  return table(
    full
      ? ['Provider', 'Availability', 'Observed uptime', 'Latency', 'Quote', 'Endpoint']
      : ['Provider', 'Status', 'Recent probes', 'Latency'],
    state.providers.map((p, i) => [
      `<div class="provider-name">${box(['database', 'radio-tower', 'layers'][i], ['violet', 'green', 'blue'][i])}<div><strong>${esc(p.name)}</strong><small>${p.role} · Demo data API</small></div></div>`,
      status(health(p)),
      full ? (p.uptime === null ? '—' : p.uptime.toFixed(1) + '%') : bars(p),
      `<span class="mono">${p.samples.length ? p.samples.at(-1).latency + ' ms' : '—'}</span>`,
      ...(full
        ? [
            p.price ? money(p.price) + ' tUSD8' : 'Free',
            `<a href="/service/${p.id}/health" target="_blank" rel="noopener">Health JSON</a>`
          ]
        : [])
    ]),
    'No providers are registered.'
  )
}
function activity(events = state.events.slice(0, 4)) {
  return `<div class="activity">${events.map((x) => `<div class="activity-row">${box(x.type.includes('Payment') ? 'wallet' : 'activity')}<strong>${esc(x.type)}</strong><span class="detail">${esc(x.detail)}</span><time datetime="${x.at}">${clock(x.at)}</time></div>`).join('')}</div>`
}
const flow = [
  { label: 'Detect an outage', detail: 'The primary data API returns an error.' },
  { label: 'Select an eligible provider', detail: 'Relay checks health, price and your allowlist.' },
  { label: 'Authorize and settle', detail: 'Your session caps each payment and daily spend.' },
  { label: 'Resume the workload', detail: 'The replacement completes the interrupted task.' }
]
function extended() {
  return consoleViews({
    state,
    options,
    esc,
    icon,
    btn,
    link,
    card,
    header,
    stat,
    money,
    table,
    timeline,
    kv,
    tag,
    status,
    stamp,
    clock,
    activity,
    health,
    provider,
    agent,
    providers,
    evidence,
    dataId,
    orders,
    flow,
    stack,
    split,
    linkTo
  })
}
function evidence(o) {
  return o.explorer
    ? `<a class="mono" title="${esc(o.hash)}" href="${esc(o.explorer)}" target="_blank" rel="noopener">${esc(o.hash.slice(0, 10))}…${esc(o.hash.slice(-6))}</a>`
    : o.hash
      ? `<span class="mono">${esc(o.hash.slice(0, 10))}…${esc(o.hash.slice(-6))}</span>`
      : o.mode === 'sandbox'
        ? 'Sandbox ledger'
        : 'Awaiting hash'
}
const orders = (entries = state.orders, purchase = false) =>
  table(
    ['Reference', 'Agent', 'Provider', 'Amount', 'State', 'Evidence', 'Time'],
    entries.map((o) => [
      `<a class="table-link mono" title="${esc(o.id)}" href="/app/${purchase ? 'procurement' : 'payments'}/${esc(o.id)}">${shortId(o.id)}</a>`,
      esc(agent(o.agent)),
      provider(o.provider),
      money(o.amount) + ' tUSD8',
      status(o.status),
      evidence(o),
      stamp(o.at)
    ]),
    'No orders yet. Run a recovery to create one.'
  )
const stack = (...cards) => `<div class="stack">${cards.join('')}</div>`
const split = (...cards) => `<div class="split">${cards.join('')}</div>`

const views = {
  overview: () => extended().overview(),
  notifications: () =>
    header(
      'Notifications',
      'Review provider failures, payments and incidents.',
      btn('Mark all read', 'read-alerts', 'check')
    ) +
    card(
      'Workspace alerts',
      'Newest first.',
      state.alerts.length
        ? table(
            ['Event', 'Details', 'Time', 'Status'],
            state.alerts.map((a) => [
              esc(a.type),
              esc(a.detail),
              stamp(a.at),
              tag(a.read ? 'Read' : 'Unread', a.read ? '' : 'violet')
            ]),
            ''
          )
        : '<p class="empty">No alerts yet.</p>'
    ),
  agents: () => extended().agents(),
  infrastructure: () => extended().infrastructure(),
  resources: () =>
    header('Resources', 'Track verified provider access and lease expiration.') +
    card(
      'Provider leases',
      'Each confirmed purchase enables 24 hours of access for its agent.',
      table(
        ['Provider', 'Agent', 'Lease', 'Expires', 'Evidence'],
        state.orders
          .filter((o) => o.leaseExpiresAt)
          .map((o) => [
            '<a class="table-link" href="/app/resources/' + o.id + '">' + provider(o.provider) + '</a>',
            esc(agent(o.agent)),
            status(o.leaseActive ? 'Active' : 'Expired'),
            stamp(o.leaseExpiresAt),
            btn('Receipt', 'receipt', '', 'clean', dataId(o.id))
          ]),
        'Run recovery to acquire a provider lease.'
      )
    ),
  procurement: () =>
    header('Procurement', 'Review quoted replacements, reservations and purchase decisions.') +
    stack(
      card('Orders', 'Every reservation is attributed to a workload.', orders(state.orders, true)),
      card(
        'Provider decisions',
        'Relay selects the least expensive eligible service.',
        table(
          ['Incident', 'Provider', 'Quote', 'Latency', 'Decision'],
          state.incidents.flatMap((i) =>
            i.choices.map((c) => [
              esc(i.id),
              esc(c.name),
              money(c.amount) + ' tUSD8',
              c.latency + ' ms',
              esc(c.reason || (c.id === i.to ? 'Selected' : 'Eligible'))
            ])
          ),
          'Provider comparisons appear during recovery.'
        )
      )
    ),
  incidents: () =>
    header(
      'Incidents',
      'Follow outages from detection to verified recovery.',
      link('Open chaos lab', 'chaos', 'flask-conical')
    ) +
    (state.incidents.length
      ? stack(
          ...state.incidents.map((i) =>
            card(
              '<a class="table-link" href="/app/incidents/' + i.id + '">' + shortId(i.id) + '</a>',
              esc(agent(i.agent)) + ' · ' + stamp(i.at),
              split(
                '<div>' +
                  kv('Provider transition', provider(i.from) + ' → ' + provider(i.to)) +
                  kv('Recovery time', i.duration == null ? '—' : i.duration + ' ms') +
                  kv('Task', esc(i.task)) +
                  '</div>',
                timeline(i.steps)
              ),
              status(i.status)
            )
          )
        )
      : card(
          'Incident history',
          '',
          '<p class="empty">No incidents yet. Run the recovery demo to exercise an outage.</p>'
        )),
  workflows: () =>
    header(
      'Workflows',
      'Run repeatable research jobs with automatic recovery.',
      btn('Create workflow', 'workflow', 'plus', 'primary')
    ) +
    card(
      'Agent workflows',
      'Schedules run on the Relay server and apply the current spending policy.',
      table(
        ['Workflow', 'Agent', 'Run interval', 'Next run', 'Last run', 'Actions'],
        state.workflows.map((w) => [
          esc(w.name),
          esc(agent(w.agent)),
          w.interval + ' min',
          w.enabled ? stamp(w.nextAt) : 'Paused',
          w.lastAt ? stamp(w.lastAt) : '—',
          '<div class="row-actions">' +
            btn('Run now', 'workflow-run', 'play', '', dataId(w.id)) +
            btn(w.enabled ? 'Pause schedule' : 'Enable schedule', 'schedule', '', 'clean', dataId(w.id)) +
            '</div>'
        ]),
        'No workflows have been created.'
      )
    ),
  treasury: () =>
    header(
      'Treasury',
      'Inspect available funds, reservations and spending limits.',
      state.mode === 'sandbox'
        ? `<div class="row-actions">${btn('Deposit', 'deposit', 'plus', 'primary')}${btn('Withdraw', 'withdraw', 'minus')}</div>`
        : walletWorkspace
          ? '<a class="button primary" href="/wallet">Manage treasury</a>'
          : btn('Fund treasury', 'aevum-funding', 'wallet', 'primary')
    ) +
    `<div class="stats">${stat('Available treasury', money(Math.max(0, state.balance - state.reserved)), 'Total holdings ' + money(state.balance), 'wallet', '', 'tUSD8')}${stat('Reserved', money(state.reserved), 'Awaiting settlement', 'clock', 'amber', 'tUSD8')}${stat('Spend today', money(state.spent), 'UTC calendar day', 'coins', 'green', 'tUSD8')}${stat('Daily budget', money(state.policy.dailyLimit), 'Workspace policy', 'gauge', 'blue', 'tUSD8')}</div>` +
    stack(
      card(
        'Daily budget usage',
        '',
        `<div class="bar"><span style="width:${Math.min(100, (100 * state.spent) / state.policy.dailyLimit)}%"></span></div><small class="muted">${money(Math.max(0, state.policy.dailyLimit - state.spent - state.reserved))} tUSD8 remaining after reservations</small>`,
        link('Edit policy', 'policies', 'shield-check')
      ),
      state.treasury
        ? card(
            'Aevum contract',
            walletWorkspace ? 'Use your connected owner wallet to deposit or withdraw.' : 'Use the owner CLI to deposit or withdraw.',
            `<a class="address" href="https://explorer-test.qday.info/address/${esc(state.treasury)}" target="_blank" rel="noopener">${esc(state.treasury)}</a>`
          )
        : ''
    ),
  payments: () =>
    header('Payments', 'Inspect settlement attempts, receipts and task-attributed expenses.') +
    stack(
      card(
        'Transaction history',
        state.mode === 'sandbox'
          ? 'Sandbox payments use the local ledger.'
          : 'Aevum payments include explorer evidence.',
        orders()
      ),
      card(
        'Expense ledger',
        '',
        table(
          ['Time', 'Entry', 'Amount', 'Reference', 'Task'],
          state.ledger.map((l) => [
            stamp(l.at),
            esc(l.type),
            (l.amount > 0 ? '+' : '') + money(l.amount) + ' tUSD8',
            esc(l.ref || '—'),
            esc(l.task || '—')
          ]),
          'No ledger entries have been recorded.'
        ),
        btn('Export CSV', 'export', 'download')
      )
    ),
  analytics: () => {
    const recovered = state.incidents.filter((i) => i.status === 'Recovered'),
      orders = state.orders.filter((o) => o.status === 'Confirmed')
    const days = Array.from({ length: 7 }, (_, index) => {
      const date = new Date(Date.now() - (6 - index) * 86400000).toISOString().slice(0, 10)
      return { date, amount: orders.filter((o) => o.day === date).reduce((sum, o) => sum + o.amount, 0) }
    })
    const max = Math.max(1, ...days.map((d) => d.amount))
    const chart =
      '<div class="spend-chart">' +
      days
        .map(
          (d) =>
            '<div class="spend-day"><span class="mono">' +
            money(d.amount) +
            '</span><div class="spend-track"><span style="height:' +
            Math.round((d.amount / max) * 100) +
            '%"></span></div><small>' +
            d.date.slice(5) +
            '</small></div>'
        )
        .join('') +
      '</div>'
    const avg = recovered.length
      ? Math.round(recovered.reduce((sum, i) => sum + i.duration, 0) / recovered.length) + ' ms'
      : '—'
    return (
      header('Analytics', 'Track measured recovery and confirmed expenditure.') +
      `<div class="stats">${stat('Average recovery', avg, recovered.length + ' successful recoveries', 'timer')}${stat('Completed tasks', state.tasks.filter((t) => t.status === 'Completed').length, state.tasks.length + ' total requests', 'list-checks', 'green')}${stat('Settled purchases', orders.length, state.orders.length + ' attempts', 'receipt-text', 'blue')}${stat('Procurement cost', money(orders.reduce((sum, o) => sum + o.amount, 0)), 'Confirmed purchases', 'coins', 'amber', 'tUSD8')}</div>` +
      stack(
        card('Seven-day spend', 'Confirmed procurement per UTC day, in tUSD8.', chart),
        card(
          'Provider reliability',
          'Observed uptime within the most recent 48 checks per endpoint.',
          providers(true)
        )
      )
    )
  },
  policies: () =>
    header(
      'Policies',
      'Control what agents are allowed to buy.',
      btn('Edit policy', 'policy', 'pencil', 'primary')
    ) +
    split(
      card(
        'Spending policy',
        'Amounts are in tUSD8.',
        kv('Per-payment cap', money(state.policy.maxPayment)) +
          kv('Daily cap', money(state.policy.dailyLimit)) +
          kv('Minimum observed uptime', state.policy.minUptime + '%') +
          kv('Approved providers', state.policy.allow.map(provider).join(', ') || 'None') +
          kv('Other providers', 'Owner approval required')
      ),
      card(
        'Emergency controls',
        'Control new Relay authorizations.',
        `<p>Workspace spending is ${state.paused ? 'paused' : 'enabled'}.</p>${walletWorkspace ? '<p class="muted">Manage the on-chain pause from your <a href="/wallet">wallet</a>.</p>' : state.mode === 'aevum' ? '<p class="muted">Use the owner CLI to pause contract transactions on Aevum.</p>' : ''}`,
        btn(
          state.paused ? 'Resume spending' : 'Pause spending',
          'pause',
          'shield-alert',
          state.paused ? '' : 'danger'
        )
      )
    ),
  sessions: () => {
    const external = state.external?.session,
      session = external || state.session
    const label =
      state.session.revoked || session.revoked
        ? 'Revoked'
        : Date.now() >= session.expiresAt
          ? 'Expired'
          : state.paused || state.external?.paused
            ? 'Paused'
            : state.sessionActive
              ? 'Active'
              : 'Unavailable'
    return (
      header(
        'Session keys',
        'Review delegated spending authorization.',
        state.mode === 'sandbox' && ['Revoked', 'Expired'].includes(label)
          ? btn('Issue session', 'issue', 'key-round', 'primary')
          : ''
      ) +
      card(
        state.mode === 'sandbox' ? 'Workspace sandbox session' : 'Aevum operator session',
        state.mode === 'sandbox'
          ? 'New sessions expire after 24 hours.'
          : 'The treasury contract enforces the operator’s caps.',
        kv('Status', status(label)) +
          kv('Expiration', session.expiresAt ? stamp(session.expiresAt) : '—') +
          (state.operator ? kv('Operator', `<span class="address">${esc(state.operator)}</span>`) : '') +
          (external
            ? kv('On-chain per-payment cap', money(external.perPayment)) +
              kv('On-chain total spent', money(external.totalSpent))
            : '') +
          `<div class="row-actions" style="margin-top:12px">${!state.session.revoked ? btn('Revoke Relay session', 'revoke', 'ban', 'danger') : ''}${walletWorkspace ? '<a class="button" href="/wallet">Manage on-chain session</a>' : state.mode === 'aevum' ? link('Owner commands', 'docs', 'book-open') : ''}</div>`
      )
    )
  },
  approvals: () =>
    header('Approvals', 'Review purchases outside the workspace provider allowlist.') +
    card(
      'Purchase requests',
      'Each approval covers one incident and remains subject to spending limits.',
      table(
        ['Incident', 'Provider', 'Amount', 'State', 'Decision'],
        state.approvals.map((a) => [
          esc(a.incident),
          provider(a.provider),
          money(a.amount) + ' tUSD8',
          status(a.status),
          a.status === 'Pending'
            ? `<div class="row-actions">${btn('Approve', 'approve', 'check', 'primary', dataId(a.id))}${btn('Deny', 'deny', 'x', '', dataId(a.id))}</div>`
            : '—'
        ]),
        'No purchases are waiting for approval.'
      )
    ),
  audit: () =>
    header(
      'Audit log',
      'Trace workspace changes, payment decisions and incident events.',
      btn('Export JSON', 'export-audit', 'download')
    ) + card('Workspace activity', 'Newest first.', activity(state.events)),
  chaos: () => extended().chaos(),
  demo: () => extended().demo(),
  onboarding: () => extended().onboarding(),
  budgets: () => extended().budgets(),
  developers: () => extended().developers(),
  settings: () => extended().settings(),
  status: () => extended().status(),
  accounting: () => views.payments(),
  reports: () => views.analytics(),
  'api-keys': () =>
    header(
      'API keys',
      'Issue workload credentials for individual agents.',
      btn('Create API key', 'create-key', 'plus', 'primary')
    ) +
    card(
      'Agent credentials',
      'These keys can run and read workloads for the named agent.',
      table(
        ['Key', 'Agent', 'Created', 'State', 'Action'],
        state.agentKeys.map((k) => [
          esc(k.name),
          esc(agent(k.agent)),
          stamp(k.at),
          status(k.revoked ? 'Revoked' : 'Active'),
          k.revoked ? '—' : btn('Revoke', 'revoke-key', 'ban', 'danger', dataId(k.id))
        ]),
        'No agent keys have been created.'
      )
    ),
  docs: () => `<div class="doc">${header('Documentation', 'Connect an agent and reproduce the Aevum workflow.')}
  ${card(
    'Run a task',
    'REST API',
    `<p>Send a registered agent ID and a stable request key. Repeating the key returns the existing task.</p><pre><code>POST /api/actions/run
Content-Type: application/json
X-Relay-Client: operations

{"agent":"research-agent","input":"Infrastructure reliability","requestKey":"task-01"}</code></pre><p>Use <code>GET /api/state</code> to inspect tasks, incidents and evidence. When a workspace password is set, use HTTP Basic authentication as <code>relay</code> over HTTPS.</p>`
  )}
  ${card('Scoped agent credentials', 'Developer API', `<p>Create a key under <strong>Developers · API keys</strong> and send it as <code>Authorization: Bearer &lt;key&gt;</code> to <code>POST /api/agent/run</code>. The agent ID comes from the key. Read a result at <code>GET /api/agent/tasks/&lt;id&gt;</code>.</p>`)}
  ${card(
    'Set up Aevum',
    'Chain 44005 · tUSD8 with six decimals',
    `<p>A funded owner deploys and funds the treasury and authorizes a dedicated operator.</p><pre><code>npm run chain -- deploy
npm run chain -- deposit 20
npm run chain -- authorize &lt;operator&gt; 2 5 5 24
npm run chain -- allow &lt;operator&gt; &lt;provider-payee&gt;
npm run chain -- revoke &lt;operator&gt;
npm run chain -- pause</code></pre><p>Start with <code>RELAY_MODE=aevum</code>. The README documents environment setup and source verification.</p><a href="https://wiki.qday.info/Knowledge/reference/chains" target="_blank" rel="noopener">Official Aevum chain parameters</a>`
  )}
  ${card('Settlement modes', '', '<p>Sandbox mode persists local balances and receipts. Aevum mode verifies a matching on-chain payment event before delivering access. Demonstration providers use Relay’s HTTP 402 receipt scheme.</p>')}</div>`
}
function render() {
  const { key, id } = locationView()
  page = Object.hasOwn(views, key) ? key : 'overview'
  document.title = labels[page] + ' · Relay'
  if (!['overview', 'demo', 'chaos'].includes(page)) pauseExecution()
  const active = document.activeElement
  const scrollLeft = app.querySelector('[data-execution-scroll]')?.scrollLeft || 0
  const marker = active?.closest('#app') && (active.dataset.action || active.getAttribute('href'))
  const detail = {
    agents: 'agentDetails',
    infrastructure: 'providerDetails',
    payments: 'orderDetails',
    procurement: 'orderDetails',
    incidents: 'incidentDetails',
    resources: 'resourceDetails'
  }[page]
  const output = id && detail ? extended()[detail](id, page === 'procurement') : views[page]()
  app.innerHTML = shell(output)
  const chart = app.querySelector('[data-execution-scroll]')
  if (chart) {
    chart.scrollLeft = scrollLeft
    const operation = chart.querySelector('.execution-bar.is-active')
    const follow = options.executionFollow
    if (follow || (operation && !options.executionAnchor && operation.dataset.id !== autoFollow)) {
      chart.scrollLeft = Math.max(
        0,
        (operation?.getBoundingClientRect().right ?? chart.scrollWidth) -
          chart.getBoundingClientRect().right +
          chart.scrollLeft +
          12
      )
      autoFollow = operation?.dataset.id
    }
    options.executionFollow = false
  }
  if (marker)
    [...app.querySelectorAll('[data-action],a[href]')]
      .find(
        (el) =>
          (el.dataset.action || el.getAttribute('href')) === marker &&
          el.dataset.id === active.dataset.id &&
          el.dataset.value === active.dataset.value
      )
      ?.focus({ preventScroll: true })
}
function announce(message) {
  toast.textContent = message
  clearTimeout(timer)
  timer = setTimeout(() => {
    toast.textContent = ''
  }, 5500)
}
async function refresh() {
  const started = revision
  const response = await fetch(apiRoot + '/state')
  const next = await response.json()
  if (!response.ok) {
    if (walletWorkspace && [401, 409].includes(response.status)) {
      location.replace('/wallet')
      return
    }
    throw Error(next.error || 'Relay could not load the workspace. Check the local server and retry.')
  }
  if (started !== revision || busy) return
  const changed = JSON.stringify(next) !== JSON.stringify(state)
  state = next
  const live =
    ['overview', 'demo', 'chaos'].includes(page) &&
    options.executionRange === 'live' &&
    !options.executionAnchor
  if (
    (changed || live) &&
    !dialog.open &&
    !menu &&
    !document.activeElement?.closest('[data-inline-form],input,select')
  )
    render()
}
async function action(name, data = {}) {
  if (busy) throw Error('An operation is already in progress.')
  busy = true
  revision++
  try {
    const response = await fetch(apiRoot + '/actions/' + name, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Relay-Client': 'operations' },
      body: JSON.stringify(data)
    })
    const value = await response.json()
    if (!response.ok) throw Error(value.error || 'The request could not be completed.')
    state = value.state
    render()
    return value.result
  } finally {
    busy = false
  }
}
function close() {
  if (dialog.open) dialog.close()
}
function open(title, body, drawer = false) {
  dialog.classList.toggle('drawer', drawer)
  dialog.innerHTML = `<div class="dialog-head"><h2 id="dialog-title">${title}</h2>${btn('', 'close', 'x', 'icononly clean', 'aria-label="Close dialog"')}</div>${body}`
  dialog.setAttribute('aria-labelledby', 'dialog-title')
  if (!dialog.open) dialog.showModal()
  ;(dialog.querySelector('input,select') || dialog.querySelector('button'))?.focus()
}
const field = (label, name, value = '', type = 'text', extra = '') =>
  `<label class="field">${label}<input name="${name}" type="${type}" value="${esc(value)}" ${extra}></label>`
const select = (label, name, options, value) =>
  `<label class="field">${label}<select name="${name}">${options.map(([key, text]) => `<option value="${esc(key)}" ${key === value ? 'selected' : ''}>${esc(text)}</option>`).join('')}</select></label>`
function form(title, body, submit, handler) {
  open(
    title,
    `<form>${body}<p class="form-error" role="alert"></p><div class="form-actions">${btn('Cancel', 'close', '', 'clean')}<button type="submit" class="button primary">${submit}</button></div></form>`
  )
  const form = dialog.querySelector('form')
  form.addEventListener('submit', async (event) => {
    event.preventDefault()
    const button = event.submitter,
      error = form.querySelector('.form-error')
    button.disabled = true
    error.textContent = 'Working…'
    try {
      const message = await handler(new FormData(form))
      if (message?.secret) {
        open(
          'Agent API key',
          `<p>Copy this key now. Relay displays it once.</p><label class="field">Credential<input readonly value="${esc(message.secret)}"></label>`
        )
        return
      }
      close()
      if (message) announce(message)
    } catch (failure) {
      error.textContent = failure.message
    } finally {
      button.disabled = false
    }
  })
}
const confirm = (title, copy, label, handler) => form(title, `<p class="muted">${copy}</p>`, label, handler)
function run(outage, id) {
  const requestKey =
    globalThis.crypto.randomUUID?.() || [...crypto.getRandomValues(new Uint32Array(4))].join('-')
  const intro = outage
    ? `<p class="muted">Atlas Index returns HTTP 503. Relay attempts an authorized purchase and retries the data task.${state.mode === 'aevum' ? ' A successful purchase spends testnet tUSD8.' : ''}</p>`
    : ''
  form(
    outage ? 'Run recovery demo' : 'Run agent task',
    intro +
      select(
        'Agent',
        'agent',
        state.agents.map((a) => [a.id, a.name]),
        id
      ) +
      field(
        'Data query',
        'input',
        'Infrastructure pricing and reliability',
        'text',
        'required maxlength="300"'
      ),
    outage ? 'Start recovery' : 'Run workload',
    async (data) => {
      const result = await action(outage ? 'chaos' : 'run', { ...Object.fromEntries(data), requestKey })
      navigate(
        result.incident
          ? '/app/incidents/' + result.incident
          : '/app/agents/' + data.get('agent') + '?tab=Tasks'
      )
      return result.incident ? 'Recovery recorded. Follow the latest incident.' : 'Workload recorded.'
    }
  )
}
function search() {
  open(
    'Find a page',
    `<label class="field">Search pages<input type="search" autocomplete="off" placeholder="Try Treasury"></label><div class="command-list" style="margin-top:10px"></div>`
  )
  const input = dialog.querySelector('input'),
    list = dialog.querySelector('.command-list')
  const filter = () => {
    list.innerHTML =
      links
        .filter(([, name]) => name.toLowerCase().includes(input.value.trim().toLowerCase()))
        .map(([key, name, ico]) => link(name, key, ico))
        .join('') || '<p class="empty">No matching pages.</p>'
  }
  input.addEventListener('input', filter)
  input.addEventListener('keydown', (event) => {
    if (event.key === 'Enter') list.querySelector('a')?.click()
  })
  filter()
}
function download(name, text, type) {
  const url = URL.createObjectURL(new Blob([text], { type })),
    a = document.createElement('a')
  a.href = url
  a.download = name
  a.click()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}
const csv = (value) => '"' + String(value ?? '').replaceAll('"', '""') + '"'
const positive = 'required min="0.000001" step="0.000001"'
function balance(kind) {
  const label = kind === 'deposit' ? 'Deposit' : 'Withdraw'
  form(
    label + ' sandbox funds',
    field('Amount (tUSD8)', 'amount', 10, 'number', positive),
    label,
    async (d) => {
      await action(kind, Object.fromEntries(d))
      return 'Sandbox treasury updated.'
    }
  )
}
function decision(id, allow) {
  confirm(
    allow ? 'Approve this purchase' : 'Deny this purchase',
    allow
      ? 'Relay will reevaluate the provider and active spending limits.'
      : 'The interrupted task will remain blocked.',
    allow ? 'Approve' : 'Deny',
    async () => {
      await action('decision', { id, allow })
      return 'Decision recorded.'
    }
  )
}

function theme(next) {
  changeTheme(next)
  render()
}
const taskKey = () =>
  globalThis.crypto.randomUUID?.() || [...crypto.getRandomValues(new Uint32Array(4))].join('-')
async function runScenario() {
  pauseExecution()
  options.executionReplay = false
  delete options.executionAnchor
  const choice = options.scenario || 'outage'
  const agentId = options.agent || state.agents[0]?.id
  const request = { agent: agentId, input: 'Infrastructure reliability', requestKey: taskKey() }
  options.scenarioMessage = ''
  if (choice === 'unauthorized') {
    const amount = (state.policy.maxPayment + 100000) / 1e6
    const result = await action('simulate', { provider: 'beacon', amount, agent: agentId })
    options.scenarioMessage = result.allowed
      ? 'Policy allowed the test request.'
      : 'Blocked · ' + result.reason
    render()
    return
  }
  if (choice === 'revoked') {
    if (!demo) throw Error('Open the isolated guided demo to exercise revocation.')
    await action('revoke')
  }
  if (choice === 'reserve') await action('provider', { id: 'beacon', disabled: true })
  else if (demo && state.providers.some((p) => p.id === 'beacon' && p.disabled)) {
    await action('provider', { id: 'beacon', disabled: false })
  }
  const result = await action('chaos', request)
  if (choice === 'duplicates') {
    const repeat = await action('chaos', request)
    if (repeat.task !== result.task) throw Error('The repeated request produced a different task.')
    const charge = state.orders.find((order) => order.task === result.task)
    options.scenarioMessage = charge
      ? 'Duplicate submission returned the original task and its existing ' +
        charge.status.toLowerCase() +
        ' order.'
      : 'Duplicate submission returned the original task. The policy or provider state prevented a new order.'
  } else {
    const incident = state.incidents.find((i) => i.id === result.incident)
    options.scenarioMessage =
      incident?.status === 'Recovered'
        ? 'Provider access verified and original task completed.'
        : incident?.steps.at(-1)?.detail || 'Recovery recorded. Follow the execution timeline.'
  }
  render()
}
function pauseExecution() {
  clearInterval(playbackTimer)
  playbackTimer = undefined
  options.executionPlaying = false
}

function executionWindow(value) {
  pauseExecution()
  options.executionReplay = false
  if (value === 'live') {
    delete options.executionAnchor
    options.executionRange = 'live'
    options.executionFollow = true
  } else {
    const now = Date.now()
    const size = timelineRanges[options.executionRange] || timelineRanges.week
    const next = (options.executionAnchor || now) + (value === 'back' ? -size : size)
    options.executionAnchor = next < now ? next : undefined
  }
  render()
}

function playExecution() {
  if (options.executionPlaying) {
    pauseExecution()
    render()
    return
  }
  const times = playbackTimes(state, options.executionAgent)
  if (!times.length) return
  let index = options.executionReplay ? times.findIndex((at) => at > options.executionAnchor) : 0
  if (index < 0) index = 0
  options.executionRange = 'live'
  options.executionReplay = true
  options.executionPlaying = true
  function step() {
    options.executionAnchor = times[index++]
    options.executionFollow = true
    if (index === times.length) pauseExecution()
    render()
  }
  playbackTimer = setInterval(step, 1050)
  step()
}

function openOperation(id) {
  if (options.executionPlaying) {
    pauseExecution()
    render()
  }
  const scheduled = state.workflows.find((item) => item.id === id)
  if (scheduled) {
    open(
      'Scheduled operation',
      kv('Workflow', esc(scheduled.name)) +
        kv('Agent', esc(agent(scheduled.agent))) +
        kv('Request', esc(scheduled.input)) +
        kv('Next run', stamp(scheduled.nextAt)) +
        (demo ? '' : link('Open workflows', 'workflows', 'workflow')),
      true
    )
    return
  }
  const incident = state.incidents.find(
    (item) =>
      item.id === id ||
      item.task === id ||
      state.orders.some((order) => order.id === id && order.incident === item.id)
  )
  const order = state.orders.find(
    (item) => item.id === id || item.task === id || (incident && item.incident === incident.id)
  )
  const task = state.tasks.find((item) => item.id === (incident?.task || order?.task || id))
  const record = task || incident || order
  if (!record) return
  const from = incident ? esc(provider(incident.from)) : ''
  const to = incident?.to ? esc(provider(incident.to)) : ''
  const target = esc(task?.result?.provider || provider(order?.provider))
  const finish = task?.finishedAt || incident?.endedAt
  const elapsed = task && finish ? Math.max(0, Date.parse(finish) - Date.parse(task.at)) : null
  const events = incident?.steps || [
    { label: task ? 'Workload started' : 'Purchase recorded', at: record.at, detail: agent(record.agent) },
    ...(finish ? [{ label: task.status, at: finish, detail: task.result?.provider || '' }] : [])
  ]
  const ledger = order
    ? `<section class="drawer-section"><h3>Settlement evidence</h3>
    ${kv('Amount', money(order.amount) + ' tUSD8')}${kv('Payment status', status(order.status))}
    ${kv('Reference', `<span class="mono">${esc(order.id)}</span>`)}
    ${kv('Receipt', evidence(order))}
    ${order.confirmedAt ? kv('Confirmed', stamp(order.confirmedAt)) : ''}
    ${!demo ? `<a class="button" href="/app/payments/${esc(order.id)}">Open payment record</a>` : ''}
  </section>`
    : ''
  open(
    task?.input ? esc(task.input) : 'Procurement details',
    `<section class="drawer-section">
    ${kv('Agent', esc(agent(record.agent)))}${kv('Status', status(incident?.status || record.status))}
    ${kv('Created', stamp(record.at))}${elapsed !== null ? kv('Duration', elapsed.toLocaleString() + ' ms') : ''}
    ${from ? kv('Provider route', from + (to ? ' → ' + to : '')) : kv('Provider', target)}
    ${
      incident || order
        ? kv('Resource', 'Data API access') +
          kv(
            'Current workspace policy',
            money(state.policy.maxPayment) +
              ' tUSD8 per payment · ' +
              money(state.policy.dailyLimit) +
              ' tUSD8/day'
          )
        : ''
    }
  </section><section class="drawer-section"><h3>Operation lifecycle</h3>${timeline(events)}</section>${ledger}`,
    true
  )
}

const handlers = {
  'intelligence-toggle': () => {
    options.intelligenceCollapsed = !options.intelligenceCollapsed
    localStorage.setItem('relay-intelligence', options.intelligenceCollapsed ? 'collapsed' : 'expanded')
    render()
  },
  'execution-agent': (el) => {
    const expanded = new Set(options.executionExpanded)
    if (expanded.has(el.dataset.id)) expanded.delete(el.dataset.id)
    else expanded.add(el.dataset.id)
    options.executionExpanded = [...expanded]
    render()
  },
  'execution-window': (el) => executionWindow(el.dataset.value),
  'execution-play': playExecution,
  'execution-detail': (el) => openOperation(el.dataset.id),
  'workflow-detail': (el) => openOperation(el.dataset.id),
  menu: () => {
    menu = !menu
    render()
    if (menu) app.querySelector('nav a')?.focus()
  },
  search,
  close,
  collapse: () => {
    railCollapsed = !railCollapsed
    localStorage.setItem('relay-rail', railCollapsed ? 'collapsed' : 'expanded')
    render()
  },
  theme: () => theme(document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark'),
  'set-theme': (el) => theme(el.dataset.value),
  option: (el) => {
    options[el.dataset.key] = el.dataset.value
    render()
  },
  'sort-table': (el) => {
    const index = Number(el.dataset.index)
    const heading = el.closest('th')
    const table = heading.closest('table')
    const body = table.tBodies[0]
    const sign = heading.getAttribute('aria-sort') === 'ascending' ? -1 : 1
    table.querySelectorAll('th[aria-sort]').forEach((cell) => cell.removeAttribute('aria-sort'))
    heading.setAttribute('aria-sort', sign === 1 ? 'ascending' : 'descending')
    const order = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' })
    const rows = [...body.rows].sort(
      (a, b) =>
        sign *
        order.compare(a.cells[index]?.textContent.trim() || '', b.cells[index]?.textContent.trim() || '')
    )
    body.append(...rows)
  },
  'ack-incident': async (el) => {
    await action('ack-incident', { id: el.dataset.id })
    announce('Incident acknowledged.')
  },
  'aevum-funding': () =>
    open(
      'Fund the Aevum treasury',
      kv('Network', 'QDay Aevum testnet') +
        kv('Token', 'tUSD8') +
        kv('Treasury', `<span class="address">${esc(state.treasury)}</span>`) +
        '<p class="muted" style="margin-top:12px">The treasury owner deposits funds through the deployment CLI. The console reflects the confirmed balance.</p>' +
        `<div class="row-actions">${btn('Copy treasury address', 'copy-treasury', 'copy')}${link('Funding instructions', 'docs', 'book-open')}</div>`
    ),
  'copy-treasury': async () => {
    await navigator.clipboard.writeText(state.treasury)
    announce('Treasury address copied.')
  },
  'run-scenario': () =>
    confirm(
      'Run recovery scenario',
      demo
        ? 'This scenario uses the isolated sandbox ledger.'
        : state.mode === 'aevum'
          ? 'Successful recovery can submit a testnet payment within the configured policy.'
          : 'This scenario uses your sandbox workspace.',
      'Run scenario',
      runScenario
    ),
  'reset-demo': () =>
    confirm(
      'Reset the guided demo',
      'Restore the isolated sandbox, including its provider health, operating funds and scenario history.',
      'Reset demo',
      async () => {
        pauseExecution()
        options.executionReplay = false
        delete options.executionAnchor
        options.scenarioMessage = ''
        await action('demo-reset')
        return 'Demo workspace reset.'
      }
    ),
  'provider-approval': async (el) => {
    const id = el.dataset.id,
      p = state.policy,
      approved = p.allow.includes(id)
    confirm(
      approved ? 'Remove provider approval' : 'Approve provider',
      esc(provider(id)) +
        (approved
          ? ' will require review for new purchases.'
          : ' can be selected automatically within the active policy.'),
      approved ? 'Remove approval' : 'Approve',
      async () => {
        await action('policy', {
          maxPayment: p.maxPayment / 1e6,
          dailyLimit: p.dailyLimit / 1e6,
          minUptime: p.minUptime,
          allow: approved ? p.allow.filter((key) => key !== id) : [...p.allow, id]
        })
        return 'Provider policy updated.'
      }
    )
  },
  'export-incident': (el) =>
    download(
      'relay-' + el.dataset.id + '.json',
      JSON.stringify(
        state.incidents.find((i) => i.id === el.dataset.id),
        null,
        2
      ),
      'application/json'
    ),
  'setup-key': (el) =>
    form(
      'Generate agent credential',
      '<p class="muted">The credential is scoped to this agent’s workloads.</p>' +
        field('Key name', 'name', 'Agent integration', 'text', 'required maxlength="60"'),
      'Generate key',
      (d) => action('agent-key', { name: d.get('name'), agent: el.dataset.id })
    ),
  'setup-run': (el) =>
    form(
      'Run the first task',
      field('Data query', 'input', 'Infrastructure reliability', 'text', 'required maxlength="300"'),
      'Run task',
      async (d) => {
        const result = await action('run', {
          agent: el.dataset.id,
          input: d.get('input'),
          requestKey: taskKey()
        })
        const task = state.tasks.find((t) => t.id === result.task)
        options.setupResult = task.result
          ? 'Completed by ' + task.result.provider + '.'
          : 'Task status: ' + task.status + '.'
        render()
        return options.setupResult
      }
    ),
  'open-chaos': () => run(true),
  'open-run': (el) => run(false, el.dataset.id),
  'read-alerts': async () => {
    await action('read-alerts')
    announce('Notifications marked as read.')
  },
  'agent-status': (el) => {
    const current = state.agents.find((agent) => agent.id === el.dataset.id)
    const paused = Boolean(current.suspended)
    confirm(
      paused ? 'Resume agent' : 'Pause agent',
      paused
        ? 'Allow new workloads for this agent.'
        : 'Block new workloads for this agent. Any in-flight settlement can still be reconciled.',
      paused ? 'Resume agent' : 'Pause agent',
      async () => {
        await action('agent-status', { id: current.id, suspended: !paused })
        return paused ? 'Agent resumed.' : 'Agent paused.'
      }
    )
  },
  'agent-budget': (el) => {
    const id = el.dataset.id,
      a = state.agents.find((agent) => agent.id === id)
    form(
      'Edit agent budget',
      '<p class="muted">Leave the amount empty to use the workspace cap.</p>' +
        field(
          'Agent daily cap (tUSD8)',
          'amount',
          a.dailyLimit == null ? '' : a.dailyLimit / 1e6,
          'number',
          'min="0.000001" step="0.000001"'
        ),
      'Save budget',
      async (d) => {
        await action('agent-budget', { id, amount: d.get('amount') })
        return 'Agent budget saved.'
      }
    )
  },
  'create-key': () =>
    form(
      'Create API key',
      field('Key name', 'name', '', 'text', 'required maxlength="60"') +
        select(
          'Agent',
          'agent',
          state.agents.map((a) => [a.id, a.name])
        ),
      'Create key',
      (d) => action('agent-key', Object.fromEntries(d))
    ),
  'revoke-key': (el) =>
    confirm('Revoke API key', 'Workload calls using this key will be denied.', 'Revoke key', async () => {
      await action('revoke-key', { id: el.dataset.id })
      return 'API key revoked.'
    }),
  workflow: () =>
    form(
      'Create workflow',
      field('Workflow name', 'name', '', 'text', 'required maxlength="60"') +
        select(
          'Agent',
          'agent',
          state.agents.map((a) => [a.id, a.name])
        ) +
        field('Data query', 'input', 'Infrastructure reliability', 'text', 'required maxlength="300"') +
        field('Run every (minutes)', 'interval', 15, 'number', 'required min="1" max="1440" step="1"'),
      'Create workflow',
      async (d) => {
        await action('workflow', Object.fromEntries(d))
        return 'Workflow created. Run it now or enable the schedule.'
      }
    ),
  'workflow-run': async (el) => {
    const result = await action('workflow-run', { id: el.dataset.id })
    navigate(result.incident ? '/app/incidents/' + result.incident : '/app/agents')
    announce('Workflow recorded.')
  },
  schedule: (el) => {
    const item = state.workflows.find((w) => w.id === el.dataset.id)
    confirm(
      item.enabled ? 'Pause schedule' : 'Enable schedule',
      item.enabled
        ? 'Stop future scheduled runs.'
        : 'Run this workflow automatically at its configured interval. Recovery purchases use the active spending policy.',
      item.enabled ? 'Pause schedule' : 'Enable schedule',
      async () => {
        await action('schedule', { id: item.id, enabled: !item.enabled })
        return 'Workflow schedule updated.'
      }
    )
  },
  register: () =>
    form(
      'Register agent',
      field('Agent name', 'name', '', 'text', 'required maxlength="50"') +
        field('Purpose', 'description', '', 'text', 'maxlength="120"'),
      'Register',
      async (d) => {
        await action('register', Object.fromEntries(d))
        return 'Agent registered.'
      }
    ),
  probe: async () => {
    await action('probe')
    announce('Provider health updated.')
  },
  restore: async () => {
    await action('restore')
    announce('Endpoints and primary routes restored.')
  },
  provider: async (el) => {
    const p = state.providers.find((p) => p.id === el.dataset.id)
    await action('provider', { id: p.id, disabled: !p.disabled })
    announce('Endpoint state updated.')
  },
  policy: () =>
    form(
      'Edit spending policy',
      field('Per-payment cap (tUSD8)', 'maxPayment', state.policy.maxPayment / 1e6, 'number', positive) +
        field('Daily cap (tUSD8)', 'dailyLimit', state.policy.dailyLimit / 1e6, 'number', positive) +
        field(
          'Minimum observed uptime (%)',
          'minUptime',
          state.policy.minUptime,
          'number',
          'required min="0" max="100" step="0.01"'
        ) +
        ['beacon', 'vector']
          .map(
            (key) =>
              `<label class="check"><input name="allow" type="checkbox" value="${key}" ${state.policy.allow.includes(key) ? 'checked' : ''}> Allow ${provider(key)}</label>`
          )
          .join(''),
      'Save policy',
      async (d) => {
        await action('policy', { ...Object.fromEntries(d), allow: d.getAll('allow') })
        return 'Spending policy saved.'
      }
    ),
  pause: () =>
    confirm(
      state.paused ? 'Resume spending' : 'Pause spending',
      state.paused
        ? 'Allow new purchases within the active policy.'
        : 'Block new purchases initiated by Relay.',
      state.paused ? 'Resume' : 'Pause',
      async () => {
        await action('pause', { value: !state.paused })
        return 'Workspace spending permission updated.'
      }
    ),
  revoke: () =>
    confirm(
      'Revoke Relay session',
      'New purchase attempts through Relay will be blocked.',
      'Revoke',
      async () => {
        await action('revoke')
        return 'Relay session revoked.'
      }
    ),
  issue: async () => {
    await action('issue')
    announce('New 24-hour sandbox session issued.')
  },
  deposit: () => balance('deposit'),
  withdraw: () => balance('withdraw'),
  approve: (el) => decision(el.dataset.id, true),
  deny: (el) => decision(el.dataset.id, false),
  simulate: () =>
    form(
      'Simulate authorization',
      select(
        'Provider',
        'provider',
        state.providers.filter((p) => p.price).map((p) => [p.id, p.name])
      ) + field('Proposed payment (tUSD8)', 'amount', 3, 'number', positive),
      'Evaluate',
      async (d) => {
        const outcome = await action('simulate', Object.fromEntries(d))
        const message = outcome.allowed
          ? 'Approved. The purchase fits the workspace policy.'
          : 'Declined. ' + outcome.reason
        announce(message)
        return message
      }
    ),
  export: () =>
    download(
      'relay-ledger.csv',
      [
        'Time,Entry,Amount (tUSD8),Reference,Task',
        ...state.ledger.map((row) =>
          [row.at, row.type, row.amount / 1e6, row.ref, row.task].map(csv).join(',')
        )
      ].join('\n'),
      'text/csv'
    ),
  'export-audit': () =>
    download('relay-audit.json', JSON.stringify(state.events, null, 2), 'application/json'),
  task: (el) => {
    const t = state.tasks.find((t) => t.id === el.dataset.id)
    open(
      'Verified workload result',
      kv('Provider', esc(t.result.provider)) +
        kv('Dataset', esc(t.result.dataset)) +
        `<p style="margin-top:12px">${esc(t.input)}</p>${t.result.records.map((r) => `<div class="record"><strong>${esc(r.title)}</strong><div class="muted">${esc(r.category)} · ${esc(r.region)} · ${esc(r.metric)}</div></div>`).join('')}`
    )
  },
  receipt: (el) => {
    const o = state.orders.find((o) => o.id === el.dataset.id)
    open(
      'Payment receipt',
      kv('Payment ID', esc(o.id)) +
        kv('Provider', provider(o.provider)) +
        kv('Amount', money(o.amount) + ' tUSD8') +
        kv('Status', status(o.status)) +
        kv('Settlement', evidence(o)) +
        (o.message ? kv('Confirmation', esc(o.message)) : '') +
        (o.hash ? kv('Transaction hash', `<span class="address">${esc(o.hash)}</span>`) : '') +
        kv('Task', esc(o.task)) +
        (o.confirmedAt ? kv('Confirmed', stamp(o.confirmedAt)) : '') +
        (o.block ? kv('Block', esc(o.block)) : '') +
        (o.payee ? kv('Recipient', `<span class="address">${esc(o.payee)}</span>`) : ''),
      true
    )
  }
}
mobile.addEventListener('change', () => {
  if (state) {
    menu = false
    render()
  }
})
document.querySelector('.skip').addEventListener('click', (event) => {
  event.preventDefault()
  document.querySelector('#main')?.focus()
})
document.addEventListener('click', async (event) => {
  const button = event.target.closest('[data-action]')
  const anchor = event.target.closest('a[href]')
  if (
    anchor &&
    state &&
    !event.ctrlKey &&
    !event.metaKey &&
    !event.shiftKey &&
    !event.altKey &&
    anchor.target !== '_blank'
  ) {
    const dest = new URL(anchor.href, location.href)
    const appLike =
      dest.pathname === '/onboarding' ||
      dest.pathname === '/docs' ||
      dest.pathname === '/status' ||
      /^\/app(?:\/|$)/.test(dest.pathname)
    if (dest.origin === location.origin && !demo && appLike) {
      event.preventDefault()
      close()
      navigate(dest.pathname + dest.search + dest.hash)
      return
    }
  }
  if (event.target.closest('dialog a')) close()
  if (!button || !Object.hasOwn(handlers, button.dataset.action)) return
  try {
    await handlers[button.dataset.action](button)
  } catch (error) {
    announce(error.message)
  }
})
function updateOption(input) {
  if (input.dataset.option.startsWith('execution')) {
    pauseExecution()
    options.executionReplay = false
    delete options.executionAnchor
  }
  options[input.dataset.option] = input.value
  const start = input.selectionStart
  const end = input.selectionEnd
  render()
  const replacement = app.querySelector('[data-option="' + input.dataset.option + '"]')
  replacement?.focus({ preventScroll: true })
  if (input instanceof HTMLInputElement && start !== null) replacement?.setSelectionRange(start, end)
}
app.addEventListener('change', (event) => {
  if (event.target.matches('select[data-option]')) updateOption(event.target)
})
app.addEventListener('input', (event) => {
  if (event.target.matches('input[data-option]')) updateOption(event.target)
})
app.addEventListener(
  'toggle',
  (event) => {
    const group = event.target.dataset?.group
    if (!group || railCollapsed) return
    if (event.target.open) groupClosed.delete(group)
    else groupClosed.add(group)
    localStorage.setItem('relay-nav-groups', JSON.stringify([...groupClosed]))
  },
  true
)
app.addEventListener('submit', async (event) => {
  const inline = event.target.closest('[data-inline-form]')
  if (!inline) return
  event.preventDefault()
  const fields = Object.fromEntries(new FormData(inline))
  const error = inline.querySelector('.form-error')
  event.submitter.disabled = true
  try {
    const kind = inline.dataset.inlineForm
    if (kind === 'workspace') {
      await action('workspace', fields)
      navigate('/onboarding?step=2')
      return
    }
    if (kind === 'playground') {
      const result = await action('run', { ...fields, requestKey: taskKey() })
      options.playgroundTask = result.task
      render()
      return
    }
    await action('register', fields)
    const created = state.agents.at(-1)
    if (kind === 'setup-agent') {
      options.setupAgent = created.id
      navigate('/onboarding?step=5')
    } else navigate('/app/agents/' + created.id)
  } catch (failure) {
    error.textContent = failure.message
  } finally {
    event.submitter.disabled = false
  }
})
window.addEventListener('popstate', () => {
  if (state) {
    menu = false
    render()
  }
})
window.addEventListener('hashchange', () => {
  if (state) {
    menu = false
    render()
    document.querySelector('#main').focus({ preventScroll: true })
    window.scrollTo(0, 0)
  }
})
document.addEventListener('keydown', (event) => {
  if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k' && state) {
    event.preventDefault()
    search()
  }
  if (event.key === 'Escape' && menu && !dialog.open) {
    menu = false
    render()
    document.querySelector('.mobile-toggle')?.focus()
  }
})
try {
  await refresh()
  if (state) setInterval(() => refresh().catch(() => {}), 4000)
} catch (error) {
  app.innerHTML = `<main class="loading"><h1>Unable to open Relay</h1><p>${esc(error.message)}</p><a href="${esc(location.pathname + location.search)}">Retry connection</a></main>`
}
