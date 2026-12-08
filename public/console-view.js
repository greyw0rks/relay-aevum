import { executionTimeline, procurementBoard, intelligencePanel } from './execution.js'
import { codePanel, topology } from './topology.js'

export function consoleViews(ui) {
  const {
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
  } = ui
  const sandbox = state.mode === 'sandbox'
  const providerIcons = ['database', 'radio-tower', 'layers']
  const dailyCap = state.policy.dailyLimit
  const agents = state.agents
  const A = (label, href, variant = '', glyph = '') =>
    `<a class="button ${variant}" href="${href}">${glyph ? icon(glyph) : ''}${label}</a>`
  const titleLink = (name, href) => `<a class="table-link" href="${href}">${esc(name)}</a>`
  const requestTime = (t) => (t ? stamp(t) : '—')
  const balance = () => money(Math.max(0, state.balance - state.reserved))
  function activeAgent() {
    return agents.find((a) => a.id === options.agent) || agents[0]
  }
  function statusForAgent(a) {
    if (!a) return 'Unavailable'
    if (a.suspended) return 'Paused'
    const task = state.tasks.find((t) => t.agent === a.id)
    if (task?.status === 'Running') return 'Running'
    const service = state.providers.find((p) => p.id === a.route)
    return service && health(service) === 'Unavailable'
      ? 'Degraded'
      : task?.status === 'Completed'
        ? 'Operational'
        : 'Idle'
  }
  function diagram({ fixedAgent, preview = false, zoom = 1 } = {}) {
    const selected = fixedAgent || activeAgent()
    const latest = state.incidents.find((i) => i.agent === selected?.id)
    const pending = latest?.status === 'Settling' && latest.to
    const route = pending || selected?.route
    const nodes = state.providers.map((p, i) => {
      const availability = health(p)
      const bad = availability === 'Unavailable'
      return {
        id: p.id,
        name: p.name,
        role: p.role + ' data API',
        icon: providerIcons[i],
        tone: bad ? 'critical' : route === p.id ? 'online' : 'plain',
        label: bad ? 'Unavailable' : route === p.id ? (pending ? 'Recovering' : 'Routing') : availability,
        note:
          availability +
          ' · ' +
          (p.samples.at(-1)?.latency ?? '—') +
          ' ms · ' +
          (p.price ? money(p.price) + ' tUSD8' : 'Free')
      }
    })
    return topology({
      providers: nodes,
      route,
      agent: selected?.name || 'Agent required',
      zoom,
      details: !preview,
      agentHref: !preview && selected ? '/app/agents/' + selected.id : '',
      phaseText: latest?.steps.at(-1)?.label || 'Active provider route'
    })
  }
  function overview() {
    const panelOpen = !options.intelligenceCollapsed
    return `<div class="operations-layout ${panelOpen ? '' : 'is-wide'}">
      <div class="operations-main">
        <header class="operations-title">
          <div><h1>Agent Operations</h1><p>Monitor autonomous infrastructure and procurement.</p></div>
          <div class="row-actions">
            ${btn('', 'intelligence-toggle', 'panel-right', 'icononly', `aria-label="${panelOpen ? 'Hide' : 'Show'} workspace intelligence" aria-expanded="${panelOpen}"`)}
            ${agents.length ? btn('Run task', 'open-run', 'play', 'primary', dataId(agents[0].id)) : A('Create agent', '/app/agents/new', 'primary', 'plus')}
          </div>
        </header>
        ${executionTimeline(state, options)}
        ${procurementBoard(state, options)}
        <div class="operations-foot">${A('Create agent', '/app/agents/new', '', 'plus')}${A('Open guided demo', '/demo', '', 'play')}</div>
      </div>
      ${panelOpen ? intelligencePanel(state) : ''}
    </div>`
  }

  function agentTasks(list) {
    return table(
      ['Query', 'State', 'Started', 'Result'],
      list.map((t) => [
        esc(t.input),
        status(t.status),
        requestTime(t.at),
        t.result ? btn('View result', 'task', '', 'clean', dataId(t.id)) : '—'
      ]),
      'Run a task to see its result.'
    )
  }
  function agentsView() {
    const current = agents.filter(
      (a) =>
        (!options.agentQuery || a.name.toLowerCase().includes(options.agentQuery.toLowerCase())) &&
        (!options.agentStatus || statusForAgent(a) === options.agentStatus)
    )
    const tabs = `<div class="console-toolbar"><input data-option="agentQuery" aria-label="Search agents" placeholder="Search agents" value="${esc(options.agentQuery || '')}"><select data-option="agentStatus" aria-label="Filter agents by status"><option value="">All statuses</option>${['Operational', 'Idle', 'Running', 'Degraded', 'Paused'].map((s) => `<option ${options.agentStatus === s ? 'selected' : ''}>${s}</option>`).join('')}</select><button class="tab" data-action="option" data-key="agentLayout" data-value="table" aria-pressed="${options.agentLayout !== 'cards'}">Table</button><button class="tab" data-action="option" data-key="agentLayout" data-value="cards" aria-pressed="${options.agentLayout === 'cards'}">Cards</button></div>`
    const cards = `<div class="agent-cards">${current.map((a) => card(esc(a.name), provider(a.route), `${status(statusForAgent(a))}<p>${esc(a.description || 'Registered agent')}</p>${A('Open agent', '/app/agents/' + a.id)}`)).join('')}</div>`
    return (
      header(
        'Agents',
        'Register agents, manage operating budgets, and inspect workload results.',
        A('Create agent', '/app/agents/new', 'primary', 'plus')
      ) +
      tabs +
      (options.agentLayout === 'cards'
        ? current.length
          ? cards
          : card('Agent fleet', '', '<p class="empty">No matching agents.</p>')
        : card(
            'Agent fleet',
            '',
            table(
              ['Agent', 'Status', 'Current route', 'Daily budget', 'Last active', 'Actions'],
              current.map((a) => {
                const last = state.tasks.find((t) => t.agent === a.id)
                return [
                  titleLink(a.name, '/app/agents/' + a.id),
                  status(statusForAgent(a)),
                  provider(a.route),
                  a.dailyLimit == null ? 'Workspace cap' : money(a.dailyLimit) + ' tUSD8',
                  requestTime(last?.at),
                  btn('Run task', 'open-run', 'play', '', dataId(a.id))
                ]
              }),
              'No matching agents.'
            )
          )) +
      card(
        'Recent workloads',
        'Run through a healthy route to inspect the result.',
        agentTasks(state.tasks.slice(0, 8))
      )
    )
  }
  function agentDetails(id) {
    if (id === 'new')
      return (
        header(
          'Create agent',
          'Add an operating identity to the workspace.',
          link('Back to agents', 'agents')
        ) +
        card(
          'Agent identity',
          'Enter a name and purpose to register the agent.',
          `<form data-inline-form="register"><label class="field">Agent name<input name="name" required maxlength="50" autofocus></label><label class="field">Purpose<input name="description" maxlength="120" placeholder="Infrastructure research"></label><p class="form-error" role="alert"></p><div class="row-actions"><button class="button primary" type="submit">Register agent</button></div></form>`
        )
      )
    const a = agents.find((item) => item.id === id)
    if (!a) return missing('Agent', 'agents')
    const tabs = ['Overview', 'Resources', 'Tasks', 'Budget', 'Policies', 'Sessions', 'Audit']
    const current = tabs.includes(options.detailTab) ? options.detailTab : 'Overview'
    const myTasks = state.tasks.filter((t) => t.agent === id)
    const myOrders = state.orders.filter((o) => o.agent === id)
    const spend = myOrders.filter((o) => o.status === 'Confirmed').reduce((total, o) => total + o.amount, 0)
    const budgetInfo =
      kv('Daily allocation', money(a.dailyLimit ?? dailyCap) + ' tUSD8') +
      kv('Total confirmed purchases', money(spend) + ' tUSD8')
    const panels = {
      Overview: stack(
        diagram({ fixedAgent: a }),
        split(
          card(
            'Operating allocation',
            '',
            budgetInfo,
            btn('Edit budget', 'agent-budget', '', '', dataId(a.id))
          ),
          card('Recent workloads', '', agentTasks(myTasks.slice(0, 3)))
        )
      ),
      Resources: card('Provider leases', '', orders(myOrders.filter((o) => o.leaseExpiresAt))),
      Tasks: card('Workloads', '', agentTasks(myTasks)),
      Budget: card(
        'Daily allocation and history',
        '',
        budgetInfo,
        btn('Edit budget', 'agent-budget', '', '', dataId(a.id))
      ),
      Policies: card(
        'Workspace spending policy',
        '',
        kv('Per-payment limit', money(state.policy.maxPayment) + ' tUSD8') +
          kv('Approved providers', state.policy.allow.map(provider).join(', ') || 'None'),
        link('Policies', 'policies')
      ),
      Sessions: card(
        'Delegated treasury access',
        '',
        kv('Current authorization', status(state.sessionActive ? 'Active' : 'Unavailable')),
        link('Session keys', 'sessions')
      ),
      Audit: card(
        'Agent activity',
        '',
        activity(state.events.filter((e) => e.ref === id || myTasks.some((t) => t.id === e.ref)).slice(0, 15))
      )
    }
    return (
      header(
        esc(a.name),
        esc(a.description || a.id),
        `<div class="row-actions">${status(statusForAgent(a))}${btn(a.suspended ? 'Resume agent' : 'Pause agent', 'agent-status', a.suspended ? 'play' : 'pause', a.suspended ? '' : 'danger', dataId(a.id))}${!a.suspended ? btn('Run task', 'open-run', 'play', 'primary', dataId(a.id)) : ''}</div>`
      ) +
      `<nav class="tabs detail-tabs" aria-label="Agent details">${tabs.map((t) => `<a class="tab" href="?tab=${encodeURIComponent(t)}" aria-current="${t === current ? 'page' : 'false'}">${t}</a>`).join('')}</nav>${panels[current]}`
    )
  }
  function agentSelect() {
    return `<label>Agent <select class="filter-select" data-option="agent" aria-label="Filter topology by agent">${agents.map((a) => `<option value="${esc(a.id)}" ${a.id === activeAgent()?.id ? 'selected' : ''}>${esc(a.name)}</option>`).join('')}</select></label>`
  }
  function infrastructure() {
    const view = options.networkLayout || 'topology'
    const selectedProviders = state.providers.filter(
      (p) =>
        (!options.providerQuery || p.name.toLowerCase().includes(options.providerQuery.toLowerCase())) &&
        (!options.providerStatus || health(p) === options.providerStatus)
    )
    const tools = `<div class="console-toolbar"><button class="tab" data-action="option" data-key="networkLayout" data-value="topology" aria-pressed="${view === 'topology'}">Topology</button><button class="tab" data-action="option" data-key="networkLayout" data-value="providers" aria-pressed="${view === 'providers'}">Providers</button>${A('Compare providers', '/app/infrastructure/compare', '', 'columns-2')}</div>`
    const cards = `<div class="provider-cards">${selectedProviders.map((p, i) => card(esc(p.name), p.role + ' · Demonstration data API', kv('Status', status(health(p))) + kv('Quote', p.price ? money(p.price) + ' tUSD8' : 'Free') + kv('Measured uptime', p.uptime === null ? 'Awaiting checks' : p.uptime.toFixed(1) + '%') + A('View provider', '/app/infrastructure/' + p.id, '', providerIcons[i]), icon('database'))).join('')}</div>`
    return (
      header(
        'Infrastructure',
        'Inspect runtime dependencies and compare eligible provider routes.',
        btn('Probe now', 'probe', 'refresh-cw', 'primary')
      ) +
      tools +
      (view === 'topology'
        ? stack(
            `<div class="topo-tools">${agentSelect()}<label>Zoom <select class="filter-select" data-option="zoom" aria-label="Topology zoom">${[1, 1.25, 1.5].map((z) => `<option value="${z}" ${Number(options.zoom || 1) === z ? 'selected' : ''}>${z * 100}%</option>`).join('')}</select></label></div>`,
            diagram({ zoom: Number(options.zoom || 1) }),
            card('Provider health', 'Measured from real HTTP probes.', providers(true))
          )
        : `<div class="console-toolbar"><input data-option="providerQuery" aria-label="Search providers" placeholder="Search providers" value="${esc(options.providerQuery || '')}"><select aria-label="Provider availability" data-option="providerStatus"><option value="">All availability</option>${['Healthy', 'Unavailable'].map((i) => `<option ${i === options.providerStatus ? 'selected' : ''}>${i}</option>`).join('')}</select></div>${selectedProviders.length ? cards : '<p class="empty">No providers match your filters.</p>'}`)
    )
  }
  function providerDetails(id) {
    if (id === 'compare') {
      const registry = state.providers
      return (
        header(
          'Compare providers',
          'Use actual prices, measured latency, and policy eligibility.',
          link('Back to infrastructure', 'infrastructure')
        ) +
        card(
          'Provider comparison',
          'Compatible demonstration data APIs.',
          table(
            ['Metric', ...registry.map((p) => esc(p.name))],
            [
              ['Quote', ...registry.map((p) => (p.price ? money(p.price) + ' tUSD8' : 'Free'))],
              [
                'Latency',
                ...registry.map((p) => (p.samples.length ? p.samples.at(-1).latency + ' ms' : '—'))
              ],
              [
                'Measured uptime',
                ...registry.map((p) => (p.uptime === null ? '—' : p.uptime.toFixed(1) + '%'))
              ],
              [
                'Workspace allowlist',
                ...registry.map((p) =>
                  p.price
                    ? state.policy.allow.includes(p.id)
                      ? 'Approved'
                      : 'Requires review'
                    : 'Free primary route'
                )
              ]
            ],
            'No providers.'
          )
        )
      )
    }
    const p = state.providers.find((p) => p.id === id)
    if (!p) return missing('Provider', 'infrastructure')
    return (
      header(esc(p.name), p.role + ' · Demonstration data API', status(health(p))) +
      split(
        card(
          'Operational health',
          '',
          kv('Latest latency', p.samples.length ? p.samples.at(-1).latency + ' ms' : '—') +
            kv('Observed uptime', p.uptime === null ? '—' : p.uptime.toFixed(2) + '%') +
            kv('Endpoint', `<a href="/service/${p.id}/health">Health JSON</a>`),
          btn('Probe now', 'probe', 'refresh-cw')
        ),
        card(
          'Commercial terms',
          '',
          kv('Access price', p.price ? money(p.price) + ' tUSD8' : 'Free') +
            kv('Settlement', sandbox ? 'Sandbox' : 'QDay Aevum testnet') +
            kv(
              'Workspace policy',
              p.price
                ? state.policy.allow.includes(p.id)
                  ? 'Approved'
                  : 'Requires approval'
                : 'Free primary route'
            ),
          p.price
            ? btn(
                state.policy.allow.includes(p.id) ? 'Remove approval' : 'Approve provider',
                'provider-approval',
                'shield-check',
                '',
                dataId(p.id)
              )
            : ''
        )
      )
    )
  }
  function missing(subject, page) {
    return header(
      subject + ' unavailable',
      'This record may have been removed or belongs to another workspace.',
      link('Go back', page)
    )
  }

  function budgets() {
    const rows = agents.map((a) => {
      const orders = state.orders.filter((o) => o.agent === a.id)
      const used = orders
        .filter((o) => o.status === 'Confirmed' && o.day === new Date().toISOString().slice(0, 10))
        .reduce((total, o) => total + o.amount, 0)
      const reserved = orders.filter((o) => o.status === 'Pending').reduce((total, o) => total + o.amount, 0)
      return [
        titleLink(a.name, '/app/agents/' + a.id),
        money(a.dailyLimit ?? dailyCap),
        money(used),
        money(reserved),
        money(Math.max(0, (a.dailyLimit ?? dailyCap) - used - reserved)),
        btn('Edit allocation', 'agent-budget', '', '', dataId(a.id))
      ]
    })
    return (
      header(
        'Budgets',
        'Track how workspace spending limits are allocated to agents.',
        link('Edit workspace policy', 'policies', 'shield-check')
      ) +
      card(
        'Daily agent allocations',
        'Amounts are in tUSD8. Usage resets at midnight UTC.',
        table(
          ['Agent', 'Limit', 'Used today', 'Reserved', 'Remaining', 'Action'],
          rows,
          'Register an agent to allocate a budget.'
        )
      )
    )
  }
  function orderDetails(id, purchase = false) {
    const o = state.orders.find((o) => o.id === id)
    if (!o) return missing(purchase ? 'Purchase' : 'Payment', purchase ? 'procurement' : 'payments')
    const i = state.incidents.find((i) => i.id === o.incident)
    const summary =
      kv('Order ID', `<span class="address">${esc(o.id)}</span>`) +
      kv('Provider', provider(o.provider)) +
      kv('Agent', titleLink(agent(o.agent), '/app/agents/' + o.agent)) +
      kv('Amount', money(o.amount) + ' tUSD8') +
      kv('Network', o.mode === 'sandbox' ? 'Sandbox ledger' : 'Aevum testnet') +
      kv('Transaction', evidence(o)) +
      (o.block ? kv('Block', esc(o.block)) : '') +
      (o.payee ? kv('Recipient', `<span class="address">${esc(o.payee)}</span>`) : '') +
      (o.message ? kv('Confirmation', esc(o.message)) : '')
    const comparisons = i?.choices || []
    return (
      header(purchase ? 'Purchase details' : 'Payment details', esc(o.id), status(o.status)) +
      stack(
        split(
          card(
            'Settlement evidence',
            requestTime(o.at),
            summary,
            btn('Open receipt', 'receipt', 'receipt-text', '', dataId(o.id))
          ),
          card(
            'Recovery timeline',
            'Observed events in order.',
            i?.steps.length ? timeline(i.steps) : '<p class="empty">No linked recovery.</p>',
            i ? A('View incident', '/app/incidents/' + i.id) : ''
          )
        ),
        purchase
          ? card(
              'Provider selection',
              'Actual quotes and evaluation results.',
              table(
                ['Provider', 'Quote', 'Decision'],
                comparisons.map((p) => [
                  esc(p.name),
                  money(p.amount) + ' tUSD8',
                  esc(p.reason || (p.id === o.provider ? 'Selected' : 'Eligible'))
                ]),
                'No alternatives were recorded.'
              )
            )
          : ''
      )
    )
  }
  function incidentDetails(id) {
    const i = state.incidents.find((i) => i.id === id)
    if (!i) return missing('Incident', 'incidents')
    const order = state.orders.find((o) => o.incident === i.id)
    return (
      header(
        provider(i.from) + ' became unavailable',
        esc(i.id),
        `<div class="row-actions">${status(i.status)}${i.acknowledgedAt ? tag('Acknowledged', 'teal') : btn('Acknowledge', 'ack-incident', 'check', '', dataId(i.id))}${btn('Export incident', 'export-incident', 'download', '', dataId(i.id))}</div>`
      ) +
      stack(
        split(
          card(
            'Incident summary',
            requestTime(i.at),
            kv('Affected agent', titleLink(agent(i.agent), '/app/agents/' + i.agent)) +
              kv('Affected service', 'Data API') +
              kv('Replacement', provider(i.to)) +
              kv('Measured recovery', i.duration == null ? '—' : i.duration + ' ms') +
              kv('Task', `<span class="address">${esc(i.task)}</span>`) +
              (order ? kv('Settlement', titleLink(order.status, '/app/payments/' + order.id)) : '')
          ),
          card('Recovery timeline', 'Actual workflow events.', timeline(i.steps))
        ),
        diagram({ fixedAgent: agents.find((a) => a.id === i.agent) })
      )
    )
  }
  const scenarios = [
    ['outage', 'Provider outage', 'Replace Atlas Index after a real HTTP 503.', 'unplug'],
    ['reserve', 'Unavailable fallback', 'Disable Beacon Search and exercise the reserve route.', 'route'],
    [
      'unauthorized',
      'Unauthorized purchase',
      'Ask the active policy to evaluate an over-cap payment.',
      'shield-alert'
    ],
    [
      'duplicates',
      'Duplicate request',
      'Submit the same recovery request twice and inspect the recorded order.',
      'copy'
    ],
    [
      'revoked',
      'Revoked session',
      'Revoke delegated spending and retry a recovery in the isolated demo.',
      'key-round'
    ]
  ]
  function scenario(demo) {
    const current = scenarios.find(([id]) => id === options.scenario) || scenarios[0]
    const choices = (demo ? scenarios : scenarios.filter(([id]) => id !== 'revoked'))
      .map(
        ([id, name, desc, ic]) =>
          `<button type="button" class="scenario-option" data-action="option" data-key="scenario" data-value="${id}" aria-pressed="${current[0] === id}"><span><strong>${name}</strong><small>${desc}</small></span>${icon(ic)}</button>`
      )
      .join('')
    const recent = state.incidents[0],
      order = recent && state.orders.find((o) => o.incident === recent.id)
    const outcome = options.scenarioMessage
    return (
      header(
        demo ? 'Guided recovery demo' : 'Chaos Lab',
        demo
          ? 'Run a real recovery in an isolated sandbox workspace.'
          : 'Exercise the recovery engine against controlled provider failures.',
        demo ? A('Open console', '/app') : ''
      ) +
      (demo
        ? `<div class="notice">${icon('flask-conical')} Sandbox ledger · Resetting this demo leaves your workspace data intact.</div>`
        : !sandbox
          ? '<div class="notice">Successful recovery purchases spend configured Aevum testnet funds.</div>'
          : '') +
      `<div class="scenario-layout">
    ${card('Failure scenarios', 'Pick a scenario and target agent.', `<div class="scenario-options">${choices}</div><div class="scenario-controls-app">${agentSelect()}<div class="row-actions">${btn('Run scenario', 'run-scenario', 'play', 'primary')}${demo ? btn('Reset demo', 'reset-demo', 'rotate-ccw') : btn('Restore endpoints', 'restore', 'refresh-cw')}</div></div>`)}
    <div class="scenario-operations">
      ${outcome ? `<p class="scenario-result" role="status">${esc(outcome)}</p>` : ''}
      ${executionTimeline(state, options)}${procurementBoard(state, options)}
    </div>
   </div>
   <div class="scenario-detail">
     ${stack(diagram({ preview: demo }), card('Recovery events', recent ? provider(recent.from) + (recent.to ? ' to ' + provider(recent.to) : '') : 'Waiting for a scenario.', recent ? timeline(recent.steps) : `<p class="empty-graphic">${icon('activity')} Run a scenario to see each recovery event.</p>`, recent ? status(recent.status) : ''), order ? card('Settlement evidence', sandbox ? 'Sandbox ledger' : 'Aevum testnet', kv('Provider', provider(order.provider)) + kv('Amount', money(order.amount) + ' tUSD8') + kv('Status', status(order.status)) + kv('Receipt', evidence(order))) : '')}
   </div>`
    )
  }
  const stepNames = ['Workspace', 'Account', 'Treasury', 'Agent', 'Policy', 'Connection', 'First task']
  function onboarding() {
    const index = Number(options.step) || 1,
      a = agents.find((a) => a.id === options.setupAgent) || agents[0]
    const step = stepNames[index - 1] || stepNames[0]
    const next = `<a class="button primary" href="${index < 7 ? '/onboarding?step=' + (index + 1) : '/app'}">${index < 7 ? 'Continue' : 'Open workspace'}</a>`
    const p = state.policy
    const page = [
      card(
        'Create your workspace',
        'Name the workspace and describe the work it will run.',
        `<form data-inline-form="workspace"><label class="field">Workspace name<input name="name" value="${esc(state.workspace)}" required maxlength="60"></label><label class="field">Workspace type<select name="type"><option ${state.workspaceType === 'Personal' ? 'selected' : ''}>Personal</option><option ${state.workspaceType === 'Business' ? 'selected' : ''}>Business</option></select></label><label class="field">Intended workload<input name="workload" value="${esc(state.workload || '')}" maxlength="120" placeholder="Research and data workflows"></label><p class="form-error" role="alert"></p><div><button type="submit" class="button primary">Save and continue</button></div></form>`
      ),
      card(
        'Confirm your financial account',
        'Check the environment before funding.',
        kv('Network', sandbox ? 'Local sandbox' : 'QDay Aevum testnet') +
          kv('Stablecoin', 'tUSD8') +
          kv(
            'Treasury',
            state.treasury ? `<span class="address">${esc(state.treasury)}</span>` : 'Local operating ledger'
          ) +
          (options.walletWorkspace ? '<p>Manage your treasury with the connected owner wallet.</p>' : sandbox ? '' : '<p>Use the owner CLI to deploy and configure an Aevum treasury.</p>') +
          next
      ),
      card(
        'Fund the treasury',
        'Available funds for new purchases.',
        kv('Available', balance() + ' tUSD8') +
          `<div class="row-actions">${sandbox ? btn('Deposit sandbox funds', 'deposit', 'plus') : options.walletWorkspace ? A('Manage wallet', '/wallet') : A('Funding instructions', '/docs')}${next}</div>`
      ),
      card(
        'Register an agent',
        'Give the agent an operating identity.',
        `<form data-inline-form="setup-agent"><label class="field">Agent name<input name="name" required maxlength="50" placeholder="Research Agent 02"></label><label class="field">Purpose<input name="description" maxlength="120" placeholder="Research infrastructure availability"></label><p class="form-error" role="alert"></p><div class="row-actions"><button type="submit" class="button primary">Register and continue</button>${a ? A('Use ' + esc(a.name), '/onboarding?step=5') : ''}</div></form>`
      ),
      card(
        'Configure spending limits',
        'Review caps and provider permissions.',
        kv('Daily cap', money(p.dailyLimit) + ' tUSD8') +
          kv('Maximum purchase', money(p.maxPayment) + ' tUSD8') +
          kv('Approved providers', p.allow.map(provider).join(', ') || 'None') +
          `<div class="row-actions">${btn('Edit policy', 'policy', 'shield-check')}${next}</div>`
      ),
      card(
        'Connect your agent',
        'Generate a scoped credential for the agent client.',
        kv('Agent', esc(a?.name || 'Create an agent first')) +
          codePanel() +
          `<div class="row-actions">${a ? btn('Generate agent key', 'setup-key', 'key-round', '', dataId(a.id)) : ''}${next}</div>`
      ),
      card(
        'Run an infrastructure request',
        'Run the first workload and inspect what the provider returns.',
        kv('Agent', esc(a?.name || 'Create an agent first')) +
          `<div class="row-actions">${a ? btn('Run first task', 'setup-run', 'play', 'primary', dataId(a.id)) : ''}${next}</div>` +
          (options.setupResult ? `<p role="status" class="success">${esc(options.setupResult)}</p>` : '')
      )
    ][index - 1]
    return `<div class="guide">${header('Set up Relay', 'Step ' + index + ' of 7 · ' + step, A('Open workspace', '/app'))}
   <ol class="steps" aria-label="Onboarding steps">${stepNames.map((name, i) => `<li><a href="/onboarding?step=${i + 1}" ${index === i + 1 ? 'aria-current="step"' : ''}>${i + 1} ${name}</a></li>`).join('')}</ol>
   <div class="step-content">${page}</div></div>`
  }
  function developers() {
    const t = state.tasks.find((t) => t.id === options.playgroundTask)
    return (
      header(
        'Developers',
        'Connect agents with scoped credentials and run a real request.',
        link('Manage API keys', 'api-keys', 'key-round')
      ) +
      stack(
        card(
          'Integration examples',
          'Use these SDK, API, CLI, and MCP recipes.',
          codePanel(),
          A('Open API reference', '/openapi.yaml')
        ),
        split(
          card(
            'Integration playground',
            'Submit a data query using the active workspace policy.',
            `<form data-inline-form="playground"><label class="field">Agent <select name="agent">${agents.map((a) => `<option value="${a.id}">${esc(a.name)}</option>`).join('')}</select></label><label class="field">Data query<input name="input" required value="Infrastructure reliability" maxlength="300"></label><p class="form-error" role="alert"></p><div><button class="button primary" type="submit">Execute request</button></div></form>`
          ),
          card(
            'Response',
            'Actual result from the latest request.',
            t
              ? `<div class="result-panel">${status(t.status)}<pre>${esc(JSON.stringify(t.result || { status: t.status, id: t.id }, null, 2))}</pre></div>`
              : '<p class="empty">Execute a request to view its response.</p>'
          )
        )
      )
    )
  }
  function workspaceSettings() {
    const theme = localStorage.getItem('relay-theme') || 'light'
    return (
      header('Settings', 'Manage the console appearance and workspace configuration.') +
      split(
        card(
          'Appearance',
          'Saved for this browser.',
          `<div class="tabs">${['dark', 'light', 'system'].map((t) => `<button class="tab" data-action="set-theme" data-value="${t}" aria-pressed="${t === theme}">${t[0].toUpperCase() + t.slice(1)}</button>`).join('')}</div>`
        ),
        card(
          'Workspace',
          'Operating environment and setup.',
          kv('Name', esc(state.workspace)) +
            kv('Type', esc(state.workspaceType || 'Personal')) +
            kv('Network', sandbox ? 'Sandbox' : 'Aevum testnet'),
          A('Open onboarding', '/onboarding')
        )
      )
    )
  }
  function system() {
    return (
      header(
        'System status',
        'Latest health checks for the connected Relay workspace.',
        btn('Probe now', 'probe', 'refresh-cw', 'primary')
      ) + card('Demonstration providers', 'Measured from HTTP requests.', providers(true))
    )
  }
  function resourceDetails(id) {
    const o = state.orders.find((o) => o.id === id && o.leaseExpiresAt)
    if (!o) return missing('Resource', 'resources')
    return (
      header(provider(o.provider) + ' lease', esc(o.id), status(o.leaseActive ? 'Active' : 'Expired')) +
      card(
        'Purchased access',
        '',
        kv('Agent', titleLink(agent(o.agent), '/app/agents/' + o.agent)) +
          kv('Expires', stamp(o.leaseExpiresAt)) +
          kv('Service', 'Data API') +
          kv('Amount', money(o.amount) + ' tUSD8'),
        A('Open payment', '/app/payments/' + o.id)
      )
    )
  }
  return {
    overview,
    agents: agentsView,
    agentDetails,
    infrastructure,
    providerDetails,
    diagram,
    budgets,
    orderDetails,
    incidentDetails,
    chaos: () => scenario(false),
    demo: () => scenario(true),
    onboarding,
    developers,
    settings: workspaceSettings,
    status: system,
    resourceDetails
  }
}
