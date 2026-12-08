import { makeEngine } from '../src/engine.mjs'
import { providerReply } from '../src/provider-catalog.mjs'

const base = __RELAY_PAGES_BASE__
export function sitePath(path) {
  return base && (path === base || path.startsWith(base + '/')) ? path.slice(base.length) || '/' : path
}
export function siteURL(path) {
  if (!base || !path.startsWith('/') || path.startsWith('//') || path === base || path.startsWith(base + '/')) return path
  return base + path
}

function prefixLinks(element) {
  const links = element.matches?.('a[href^="/"]') ? [element] : element.querySelectorAll?.('a[href^="/"]')
  for (const link of links || []) {
    const href = link.getAttribute('href')
    const next = siteURL(href)
    if (href !== next) link.setAttribute('href', next)
  }
}
new MutationObserver((mutations) => {
  for (const mutation of mutations) {
    for (const node of mutation.addedNodes) if (node.nodeType === 1) prefixLinks(node)
  }
}).observe(document.documentElement, { subtree: true, childList: true })
prefixLinks(document.documentElement)

const nativeFetch = window.fetch.bind(window)
const engines = new Map()
async function engineFor(name) {
  if (!engines.has(name)) {
    let engine
    const pending = makeEngine({
      file: name, env: {}, demo: name === 'guided',
      providerRequest: async (id, op, data = {}) => providerReply(engine, 'sandbox', id, op, data.ref, data.text)
    }).then(async (result) => {
      engine = result
      await engine.tick(true)
      return engine
    })
    engines.set(name, pending)
    pending.catch(() => engines.delete(name))
  }
  return engines.get(name)
}
function json(value, status = 200) {
  return new Response(JSON.stringify(value), { status, headers: { 'Content-Type': 'application/json' } })
}
window.fetch = async (input, options) => {
  const url = new URL(typeof input === 'string' ? input : input.url || input.href, location.href)
  const path = sitePath(url.pathname)
  if (url.origin !== location.origin || !path.startsWith('/api/')) return nativeFetch(input, options)
  if (__RELAY_WALLET_PROXY__ && (path.startsWith('/api/wallet/') || path.startsWith('/api/agent/'))) {
    return nativeFetch(input, options)
  }
  if (path.startsWith('/api/wallet/')) {
    return json({ error: 'Wallet settlement is available in the Node deployment. This public preview is a browser sandbox.' }, 503)
  }
  try {
    const demo = path.startsWith('/api/demo/')
    const engine = await engineFor(demo ? 'guided' : 'workspace')
    if (path === '/api/demo/preview') {
      const state = engine.snapshot()
      return json({
        balance: state.balance, route: state.agents[0]?.route,
        recoveries: state.incidents.filter(({ status }) => status === 'Recovered').length,
        providers: state.providers.map(({ id, name, price, samples }) => ({ id, name, price, available: samples.at(-1)?.ok ?? null })),
        recentOrders: state.orders.slice(0, 5).map(({ provider, amount, status }) => ({ provider, amount, status })),
        latest: state.incidents[0]?.steps.map(({ label }) => label) ?? []
      })
    }
    if (['/api/state', '/api/demo/state'].includes(path)) {
      await engine.tick()
      return json(engine.snapshot())
    }
    const action = path.match(/^\/api\/(?:demo\/)?actions\/([a-z-]+)$/)
    if (options?.method === 'POST' && action) return json(await engine.action(action[1], JSON.parse(options.body)))
    return json({ error: 'This endpoint requires the Node deployment.' }, 404)
  } catch (error) {
    return json({ error: error.message }, 400)
  }
}
