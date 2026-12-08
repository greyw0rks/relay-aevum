import { escapeHtml as esc, glyph } from './topology.js'

const hour = 3600000
export const timelineRanges = { live: 15 * 60000, day: 24 * hour, week: 168 * hour }
const stages = [
  ['queued', 'Queued', 'inbox', 'Waiting for a request'],
  ['procuring', 'Procuring', 'search', 'No quotes under review'],
  ['settling', 'Settling', 'wallet', 'No pending payments'],
  ['done', 'Completed', 'circle-check', 'No finished purchases']
]
const terminal = new Set(['Completed', 'Failed', 'Blocked'])
const dateTime = new Intl.DateTimeFormat(undefined, {
  month: 'short',
  day: 'numeric',
  hour: 'numeric',
  minute: '2-digit'
})
const shortTime = new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit' })
const amount = (value) =>
  (Number(value || 0) / 1e6).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 6 })
const ms = (stamp) => (typeof stamp === 'number' ? stamp : Date.parse(stamp))
const markTone = (label) => {
  if (/fail|blocked/i.test(label)) return 'failed'
  if (/payment confirmed|budget reserved/i.test(label)) return 'settling'
  if (/selected|approval requested/i.test(label)) return 'procurement'
  if (/resumed|completed/i.test(label)) return 'success'
  return 'recovery'
}
const duration = (elapsed) =>
  elapsed < 1000
    ? elapsed + ' ms'
    : elapsed < 60000
      ? (elapsed / 1000).toFixed(1) + ' s'
      : (elapsed / 60000).toFixed(1) + ' min'
const initials = (name) =>
  esc(
    name
      .trim()
      .split(/\s+/)
      .slice(0, 2)
      .map((word) => word[0])
      .join('')
      .toUpperCase()
  )
const tones = ['execution', 'procurement', 'consumption', 'recovery']

export function workflowEntries(state) {
  const related = new Set()
  const entries = state.incidents.map((incident) => {
    const order = state.orders.find((item) => item.incident === incident.id)
    if (order) related.add(order.id)
    const stage = ['Recovered', 'Failed', 'Blocked'].includes(incident.status)
      ? 'done'
      : incident.status === 'Settling' || order?.status === 'Pending'
        ? 'settling'
        : ['Detected', 'Approval required'].includes(incident.status)
          ? 'procuring'
          : 'queued'
    return {
      id: incident.id,
      agent: incident.agent,
      provider: order?.provider || incident.to,
      at: incident.at,
      title: incident.status === 'Recovered' ? 'Provider recovery' : 'Infrastructure recovery',
      stage,
      status: incident.status,
      amount: order?.amount,
      hash: order?.hash,
      explorer: order?.explorer
    }
  })
  for (const order of state.orders.filter((item) => !related.has(item.id))) {
    entries.push({
      ...order,
      title: 'Provider purchase',
      stage: order.status === 'Pending' ? 'settling' : 'done'
    })
  }
  for (const item of (state.workflows || []).filter((item) => item.enabled && item.nextAt)) {
    entries.push({
      ...item,
      at: item.nextAt,
      title: item.name,
      status: 'Scheduled',
      stage: 'queued',
      scheduled: true
    })
  }
  return entries
}

export function playbackTimes(state, agent) {
  const tasks = state.tasks.filter((item) => !agent || item.agent === agent)
  const steps = state.incidents.filter((item) => !agent || item.agent === agent).flatMap((item) => item.steps)
  const stamps = [...tasks.flatMap((item) => [item.at, item.finishedAt]), ...steps.map((item) => item.at)]
  return [...new Set(stamps.map(ms).filter(Number.isFinite))].sort((a, b) => a - b).slice(-60)
}

function buildLanes(state, options, start, end) {
  const agents = state.agents.filter(
    (agent) => !options.executionAgent || agent.id === options.executionAgent
  )
  return agents.map((agent, index) => {
    const operations = state.tasks
      .filter((task) => task.agent === agent.id)
      .map((task) => {
        const incident = state.incidents.find((item) => item.task === task.id)
        const order = state.orders.find((item) => item.task === task.id)
        const finish = ms(task.finishedAt || incident?.endedAt)
        const opened = ms(task.at)
        const replay = options.executionReplay
        const visibleSteps = (incident?.steps || []).filter((step) => ms(step.at) <= end)
        const last = visibleSteps.at(-1)
        const active = replay ? !Number.isFinite(finish) || finish > end : !terminal.has(task.status)
        const status = replay && active ? last?.label || 'Running' : task.status
        const failure = replay ? /fail|blocked/i.test(status) : ['Failed', 'Blocked'].includes(status)
        const resourceProvider = state.providers.find(
          (item) => item.name === (active && replay ? null : task.result?.provider)
        )
        const tone = failure
          ? 'failed'
          : visibleSteps.length
            ? active
              ? 'recovery'
              : 'success'
            : state.orders.some(
                  (item) =>
                    item.agent === agent.id &&
                    item.provider === resourceProvider?.id &&
                    ms(item.confirmedAt) <= opened &&
                    ms(item.leaseExpiresAt) >= opened
                )
              ? 'consumption'
              : 'execution'
        const events = visibleSteps.map((step) => ({ ...step, tone: markTone(step.label) }))
        if (!visibleSteps.length && !active && status === 'Completed' && Number.isFinite(finish)) {
          events.push({ at: finish, label: 'Workload completed', tone: 'success' })
        }
        return {
          ...task,
          status,
          incident,
          order: !replay || (order && ms(order.at) <= end) ? order : null,
          finish,
          opened,
          active,
          tone,
          events
        }
      })
      .filter(
        (item) =>
          item.opened <= end &&
          (Number.isFinite(item.finish) ? item.finish : item.active ? end : item.opened) >= start
      )
    const schedule = (state.workflows || []).filter(
      (item) => item.enabled && item.agent === agent.id && item.nextAt >= start && item.nextAt <= end
    )
    return { agent, index, operations, schedule }
  })
}

function timelineBar(operation, start, end, state) {
  const span = end - start
  const percent = (value) => Math.max(0, Math.min(100, (100 * (value - start)) / span))
  const stop = operation.active ? end : operation.finish || operation.opened
  const left = Math.min(97, percent(operation.opened))
  const width = Math.max(2.7, percent(stop) - left)
  const provider =
    (!operation.active && operation.result?.provider) ||
    state.providers.find((item) => item.id === (operation.order?.provider || operation.incident?.from))?.name
  const label = [
    operation.input,
    operation.status,
    provider,
    operation.order ? amount(operation.order.amount) + ' tUSD8' : '',
    !operation.active && Number.isFinite(operation.finish)
      ? duration(Math.max(0, operation.finish - operation.opened))
      : ''
  ]
    .filter(Boolean)
    .join(' · ')
  return `<button type="button" class="execution-bar ${operation.tone} ${operation.active ? 'is-active' : ''}" style="--left:${left}%;--width:${width}%" data-action="execution-detail" data-id="${esc(operation.id)}" title="${esc(label)}" aria-label="${esc(label)}"><span>${esc(operation.input)}</span></button>`
}

function markerGroup(lane, start, end) {
  const groups = new Map()
  for (const op of lane.operations) {
    for (const event of op.events) {
      const position = Math.max(
        2,
        Math.min(98, Math.round((100 * (ms(event.at) - start)) / (end - start) / 3) * 3)
      )
      if (ms(event.at) < start || ms(event.at) > end) continue
      const key = position + ':' + event.tone
      const group = groups.get(key) || { id: op.id, events: [], position, tone: event.tone }
      group.events.push(event)
      groups.set(key, group)
    }
  }
  const offsets = { failed: -14, procurement: -7, recovery: 0, settling: 7, success: 14 }
  return [...groups.values()]
    .map(({ position, tone, id, events }) => {
      const label = events.map((event) => event.label).join(' · ')
      const tooltip = events
        .map((event) => event.label + (event.detail ? ' · ' + event.detail : ''))
        .join('\n')
      return `<button class="execution-marker ${tone}" type="button" data-action="execution-detail" data-id="${esc(id)}" style="--left:clamp(7px,calc(${position}% - 14px + ${offsets[tone] || 0}px),100% - 7px)" title="${esc(tooltip)}" aria-label="${esc(label)}"></button>`
    })
    .join('')
}

export function executionTimeline(state, options) {
  const range = options.executionRange || 'week'
  const live = range === 'live'
  const zoom = timelineRanges[range] || timelineRanges.week
  const anchor = options.executionAnchor || Date.now()
  const end = options.executionReplay ? anchor : anchor + Math.min(zoom / 8, 15 * 60000)
  const start = end - zoom
  const lanes = buildLanes(state, options, start, end)
  const ticks = Array.from({ length: 5 }, (_, i) => start + (i * (end - start)) / 4)
  const expanded = options.executionExpanded || []
  const canPlay = playbackTimes(state, options.executionAgent).length > 0
  const hasActivity = lanes.some((lane) => lane.operations.length || lane.schedule.length)
  return `<section class="execution-panel" aria-labelledby="execution-title">
    <div class="operations-section-head">
      <div><h2 id="execution-title">Agent execution</h2><p>Workloads, provider changes, and settlements over time.</p></div>
      <div class="execution-tools">
        <select class="filter-select" data-option="executionAgent" aria-label="Filter agents"><option value="">All agents</option>${state.agents.map((agent) => `<option value="${esc(agent.id)}" ${options.executionAgent === agent.id ? 'selected' : ''}>${esc(agent.name)}</option>`).join('')}</select>
        <select class="filter-select" data-option="executionRange" aria-label="Timeline range">${[
          ['live', '15 minutes'],
          ['day', '24 hours'],
          ['week', '7 days']
        ]
          .map(
            ([key, label]) => `<option value="${key}" ${key === range ? 'selected' : ''}>${label}</option>`
          )
          .join('')}</select>
        <div class="execution-history"><button class="button icononly" type="button" data-action="execution-window" data-value="back" aria-label="Previous time window">${glyph('chevron-left')}</button><button class="button icononly" type="button" data-action="execution-window" data-value="forward" aria-label="Next time window" ${options.executionAnchor ? '' : 'disabled'}>${glyph('chevron-right')}</button><button class="button live-jump" type="button" data-action="execution-window" data-value="live" aria-pressed="${live && !options.executionAnchor}">${glyph('radio')} Live</button><button class="button icononly" type="button" data-action="execution-play" aria-label="${options.executionPlaying ? 'Pause history' : 'Play history'}" ${canPlay ? '' : 'disabled'}>${glyph(options.executionPlaying ? 'pause' : 'play')}</button></div>
      </div>
    </div>
    ${options.executionReplay ? `<p class="execution-playback" role="status">Replay <time datetime="${new Date(anchor).toISOString()}">${new Date(anchor).toLocaleString()}</time></p>` : ''}
    <div class="execution-scroll" data-execution-scroll>
      <div class="execution-chart">
        <div class="execution-axis"><span>Agent</span><div>${ticks.map((tick) => `<time datetime="${new Date(tick).toISOString()}">${range === 'week' ? new Date(tick).toLocaleDateString(undefined, { month: 'short', day: 'numeric' }) : shortTime.format(tick)}</time>`).join('')}</div></div>
        ${lanes
          .map(({ agent, index, operations, schedule }) => {
            const show = expanded.includes(agent.id)
            const count = operations.length + schedule.length
            return `<div class="execution-lane">
            <button class="execution-agent" data-action="execution-agent" data-id="${esc(agent.id)}" aria-expanded="${show}" type="button"><span class="agent-glyph ${tones[index % tones.length]}">${initials(agent.name)}</span><span><strong>${esc(agent.name)}</strong><small>${count ? count + (count === 1 ? ' operation' : ' operations') : agent.suspended ? 'Paused' : 'No activity'}</small></span>${glyph(show ? 'chevron-down' : 'chevron-right')}</button>
            <div class="execution-track"><div class="execution-events">${operations
              .slice(0, 14)
              .map((item) => timelineBar(item, start, end, state))
              .join(
                ''
              )}${markerGroup({ operations: operations.slice(0, 14) }, start, end)}${schedule.map((item) => `<a class="execution-marker scheduled" href="/app/workflows" style="--left:${Math.max(2, Math.min(98, (100 * (item.nextAt - start)) / (end - start)))}%" title="${esc(item.name)} · ${dateTime.format(item.nextAt)}" aria-label="${esc(item.name)} scheduled for ${dateTime.format(item.nextAt)}"></a>`).join('')}</div></div>
          </div>${
            show
              ? `<div class="execution-expanded">${options.demo ? '' : `<a href="/app/agents/${esc(agent.id)}">Open agent</a>`}${
                  operations.length
                    ? operations
                        .slice(0, 12)
                        .map(
                          (item) =>
                            `<button class="execution-record" type="button" data-action="execution-detail" data-id="${esc(item.id)}"><i class="operation-dot ${item.tone}"></i><strong>${esc(item.input)}</strong><small>${esc(item.status)} · ${dateTime.format(item.opened)}</small></button>`
                        )
                        .join('')
                    : '<p>No workloads in this window.</p>'
                }${schedule.map((item) => `<a class="execution-record" href="/app/workflows">${esc(item.name)} · ${dateTime.format(item.nextAt)}</a>`).join('')}</div>`
              : ''
          }`
          })
          .join('')}
      </div>
    </div>
    ${hasActivity ? '' : `<p class="execution-empty">${options.executionAnchor ? 'No activity in this time window.' : 'Run a workload to see it on the timeline.'}</p>`}
    <div class="execution-legend"><span><i class="operation-dot execution"></i>Execution</span><span><i class="operation-dot procurement"></i>Procurement</span><span><i class="operation-dot consumption"></i>Resource use</span><span><i class="operation-dot recovery"></i>Recovery</span><span><i class="operation-dot settling"></i>Payment</span><span><i class="operation-dot success"></i>Completed</span><span><i class="operation-dot failed"></i>Failure</span><span><i class="operation-dot scheduled"></i>Scheduled</span></div>
  </section>`
}

export function procurementBoard(state, options = {}) {
  const entries = workflowEntries(state).flatMap((entry) => {
    if (!options.executionReplay || entry.scheduled) return [entry]
    const at = options.executionAnchor
    if (ms(entry.at) > at) return []
    const incident = state.incidents.find((item) => item.id === entry.id)
    if (!incident) {
      const confirmed = state.orders.find((item) => item.id === entry.id)?.confirmedAt
      return [ms(confirmed) <= at ? entry : { ...entry, stage: 'settling', status: 'Pending' }]
    }
    const steps = incident.steps.filter((step) => ms(step.at) <= at)
    const last = steps.at(-1)
    if (ms(incident.endedAt) <= at) return [entry]
    const stage = steps.some((step) => /budget reserved|payment confirmed/i.test(step.label))
      ? 'settling'
      : 'procuring'
    const selected = steps.some((step) => /selected/i.test(step.label))
    const order = state.orders.find((item) => item.incident === incident.id && ms(item.at) <= at)
    return [
      {
        ...entry,
        stage,
        title: 'Infrastructure recovery',
        status: last?.label || 'Detected',
        provider: selected ? entry.provider : undefined,
        amount: order?.amount,
        hash: undefined
      }
    ]
  })
  return `<section class="procurement-board" aria-labelledby="board-title">
    <div class="operations-section-head"><div><h2 id="board-title">Procurement workflow</h2><p>Requests follow their recorded lifecycle.</p></div>${options.demo ? '' : `<a class="button" href="/app/procurement">View procurement ${glyph('arrow-up-right')}</a>`}</div>
    <div class="board-grid">${stages
      .map(([key, label, icon, empty]) => {
        const cards = entries.filter((entry) => entry.stage === key).sort((a, b) => ms(b.at) - ms(a.at))
        return `<section class="board-column ${key}"><h3>${glyph(icon)}${label}<span>${cards.length}</span></h3>
        ${
          cards.length
            ? cards
                .slice(0, 4)
                .map((item) => {
                  const name = state.agents.find((agent) => agent.id === item.agent)?.name || 'Workspace'
                  const provider = state.providers.find((provider) => provider.id === item.provider)?.name
                  return `<button class="board-item" type="button" data-action="workflow-detail" data-id="${esc(item.id)}"><span class="board-item-title">${esc(item.title)}${glyph('chevron-right')}</span><span class="board-meta">${esc(name)}${provider ? ' · ' + esc(provider) : ''}</span><span class="board-meta">${item.scheduled ? 'Scheduled workload' : 'Data API access'}</span><span class="board-meta">${dateTime.format(ms(item.at))}${item.amount != null ? ' · ' + amount(item.amount) + ' tUSD8' : ''}</span><span class="board-item-status ${['Failed', 'Blocked'].includes(item.status) ? 'failed' : key}"><i></i>${esc(item.status)}</span>${item.hash ? `<span class="board-reference" title="${esc(item.hash)}">${esc(item.hash.slice(0, 10))}…</span>` : ''}</button>`
                })
                .join('')
            : `<p class="board-empty">${empty}</p>`
        }
      </section>`
      })
      .join('')}</div>
  </section>`
}

function ring(label, text, value, tone) {
  return `<div class="ops-ring-stat"><div class="ops-ring ${tone}" style="--value:${Math.max(0, Math.min(value ?? 0, 100))}%"><strong>${text}</strong></div><small>${label}</small></div>`
}

export function intelligencePanel(state) {
  const taskCount = state.tasks.filter((task) => terminal.has(task.status)).length
  const completed = state.tasks.filter((task) => task.status === 'Completed')
  const success = taskCount ? Math.round((100 * completed.length) / taskCount) : null
  const cap = state.policy.dailyLimit
  const used = cap ? Math.round((100 * state.spent) / cap) : null
  const scheduled = (state.workflows || [])
    .filter((entry) => entry.enabled && entry.nextAt)
    .sort((a, b) => a.nextAt - b.nextAt)
  const providers = state.providers.map((provider) => ({
    name: provider.name,
    health: provider.samples.at(-1)?.ok,
    requests: completed.filter((task) => task.result?.provider === provider.name).length
  }))
  const blocked = state.incidents.filter((item) => item.status === 'Blocked').length
  const confirmed = state.orders.filter((item) => item.status === 'Confirmed')
  const max = Math.max(1, ...providers.map((provider) => provider.requests))
  const mode = state.mode === 'sandbox' ? 'Sandbox workspace' : 'Aevum testnet'
  return `<aside class="operations-intelligence" id="operations-intelligence" aria-label="Workspace intelligence">
    <div class="intel-identity"><img src="/relay.svg" alt=""><div><strong>${esc(state.workspace)}</strong><span>${mode}</span></div></div>
    <section class="intel-treasury"><div class="intel-title"><h2>Treasury</h2>${glyph('wallet')}</div><strong>${amount(Math.max(0, state.balance - state.reserved))} <small>tUSD8</small></strong><p>Available balance</p><div class="budget-track" title="${amount(state.spent)} of ${amount(cap)} tUSD8 spent"><span style="width:${Math.min(used ?? 0, 100)}%"></span></div><div class="intel-budget"><span>Daily spend</span><span>${amount(state.spent)} / ${amount(cap)}</span></div></section>
    <section class="intel-section"><div class="intel-title"><h2>Scheduled operations</h2><a href="/app/workflows" aria-label="Open workflows">${glyph('calendar-clock')}</a></div>
      ${
        scheduled.length
          ? scheduled
              .slice(0, 3)
              .map(
                (item) =>
                  `<a class="intel-schedule" href="/app/workflows"><strong>${esc(item.name)}</strong><time datetime="${new Date(item.nextAt).toISOString()}">${dateTime.format(item.nextAt)}</time></a>`
              )
              .join('')
          : '<p>No upcoming runs.</p>'
      }
    </section>
    <section class="intel-section"><div class="intel-title"><h2>Performance</h2><a href="/app/analytics" aria-label="Open analytics">${glyph('chart-no-axes-combined')}</a></div><div class="intel-rings">
       ${ring('Task success', success == null ? '—' : success + '%', success, 'execution')}
       ${ring('Budget used', used == null ? '—' : used + '%', used, 'procurement')}
    </div></section>
    <section class="intel-section"><div class="intel-title"><h2>Resource usage</h2><a href="/app/infrastructure" aria-label="View infrastructure status">${glyph('server')}</a></div><p>Completed requests by provider</p>
      <div class="intel-usage">${providers.map((provider, index) => `<div title="${esc(provider.name)} · ${provider.health == null ? 'Awaiting probe' : provider.health ? 'Healthy' : 'Unavailable'}"><span>${esc(provider.name)}</span><small>${provider.requests}</small><div class="usage-meter ${tones[index % tones.length]}"><span style="width:${(100 * provider.requests) / max}%"></span></div></div>`).join('')}</div>
    </section>
    <section class="intel-section"><div class="intel-title"><h2>Recent settlements</h2><a href="/app/payments" aria-label="View all payments">${glyph('receipt-text')}</a></div>
      ${
        confirmed
          .slice(0, 3)
          .map(
            (item) =>
              `<a class="intel-settlement" href="/app/payments/${esc(item.id)}"><span>${esc(state.providers.find((provider) => provider.id === item.provider)?.name || 'Provider')}</span><strong>${amount(item.amount)} <small>tUSD8</small></strong></a>`
          )
          .join('') || '<p>No confirmed settlements.</p>'
      }
    </section>
    <section class="intel-section"><div class="intel-title"><h2>Security</h2><a href="/app/sessions" aria-label="View session keys">${glyph('shield-check')}</a></div><div class="intel-security"><span><i class="operation-dot ${state.sessionActive ? 'success' : 'failed'}"></i>${state.sessionActive ? 'Delegated session active' : 'Delegated session inactive'}</span><strong>${blocked} blocked</strong></div></section>
  </aside>`
}

const previewLanes = [
  ['AR', 'Atlas Research', 'Market data analysis', 'execution', 2, 45],
  ['CA', 'Code Agent', 'Compute procurement', 'procurement', 15, 68],
  ['OA', 'Oracle Agent', 'Resource consumption', 'consumption', 10, 54],
  ['SE', 'Sentinel', 'Provider recovery', 'recovery', 33, 63]
]
export function illustrativeDashboard(phase = 0) {
  const steps = [
    'Workload executing',
    'Primary provider failed',
    'Replacement selected',
    'Policy authorized',
    'Sandbox settlement recorded',
    'Workload restored'
  ]
  return `<div class="dashboard-preview" data-recovery-phase="${phase}">
    <div class="preview-header"><span class="preview-brand"><img src="/relay.svg" alt="">Relay</span><span>Agent Operations</span><span class="preview-label"><i></i>Illustrative preview</span></div>
    <div class="preview-body"><div class="preview-main"><div class="preview-timeline">
      <div class="preview-axis"><span>Agent execution</span><div><time>10:42</time><time>10:44</time><time>10:46</time><time>10:48</time></div></div>
      ${previewLanes
        .map(([initial, name, operation, tone, left, width], index) => {
          const selected =
            index === 3 && phase > 0 ? (phase === 1 ? 'failed' : phase === 5 ? 'success' : 'recovery') : tone
          return `<div class="preview-lane"><div><span class="agent-glyph ${tone}">${initial}</span><strong>${name}</strong></div><div class="preview-track"><div class="preview-bar ${selected}" style="--left:${left}%;--width:${width}%">${index === 3 && phase > 0 ? steps[phase] : operation}</div></div></div>`
        })
        .join('')}
      </div><div class="preview-board">${['Queued', 'Procuring', 'Settling', 'Completed'].map((label, index) => `<div><span><i class="operation-dot ${['execution', 'procurement', 'settling', 'success'][index]}"></i>${label}</span><div class="preview-card ${(phase === 0 && index === 0) || (phase >= 1 && phase <= 3 && index === 1) || (phase === 4 && index === 2) || (phase === 5 && index === 3) ? 'active' : ''}"><strong>${['Data refresh', 'Provider recovery', 'Policy payment', 'Task resumed'][index]}</strong><small>${['Oracle Agent', 'Sentinel', 'Atlas Research', 'Code Agent'][index]}</small></div></div>`).join('')}</div></div>
    <aside class="preview-rail"><div><small>Treasury</small><strong>20.00</strong><span>tUSD8</span></div><div><small>Agent activity</small><div class="mini-rings"><i></i><i></i></div></div><div><small>Resource usage</small><div class="mini-bars"><i></i><i></i><i></i><i></i></div></div></aside></div>
  </div>`
}
