import { escapeHtml as escape, glyph } from './topology.js'

const chainId = '0xabe5'
const explorer = 'https://explorer-test.qday.info'
const network = {
  chainId,
  chainName: 'QDay Aevum Testnet',
  nativeCurrency: { name: 'Test QDAY', symbol: 'tQDAY', decimals: 18 },
  rpcUrls: ['https://rpc-test.qday.info'],
  blockExplorerUrls: [explorer]
}
const root = document.querySelector('#app')
const discovered = new Map()
const drafts = Object.create(null)
let selected
let provider
let signedIn
let account
let connectedChain
let details
let pending
let busy = false
let available = true
let message = ''
let error = ''
let refreshNumber = 0

const short = (address) => address ? address.slice(0, 7) + '…' + address.slice(-5) : '—'
const matchesOwner = () => account && signedIn?.toLowerCase() === account.toLowerCase()
const format = (value, decimals) => {
  const amount = BigInt(value || 0)
  const scale = 10n ** BigInt(decimals)
  const fraction = (amount % scale).toString().padStart(decimals, '0').replace(/0+$/, '')
  return (amount / scale).toLocaleString('en-US') + (fraction ? '.' + fraction : '')
}

async function api(path, data) {
  const response = await fetch('/api/wallet/' + path, data === undefined ? {} : {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Relay-Client': 'operations' },
    body: JSON.stringify(data)
  })
  const value = await response.json()
  if (!response.ok) {
    if (response.status === 401 && !['sign-in', 'challenge'].includes(path)) {
      signedIn = details = null
    }
    throw Error(value.error || 'The wallet request could not be completed.')
  }
  return value
}

function injected() {
  if (discovered.size) return [...discovered.values()]
  const legacy = window.ethereum
  if (Array.isArray(legacy?.providers)) {
    return legacy.providers.filter((candidate) => typeof candidate?.request === 'function')
      .map((candidate, index) => ({ key: 'injected-' + index, label: 'Browser wallet ' + (index + 1), provider: candidate }))
  }
  return typeof legacy?.request === 'function' ? [{ key: 'injected', label: 'Browser wallet', provider: legacy }] : []
}

function selectProvider(choice) {
  if (provider?.removeListener) {
    provider.removeListener('accountsChanged', accountsChanged)
    provider.removeListener('chainChanged', chainChanged)
    provider.removeListener('disconnect', disconnected)
  }
  selected = choice.key
  provider = choice.provider
  localStorage.setItem('relay-wallet-provider', selected)
  provider.on?.('accountsChanged', accountsChanged)
  provider.on?.('chainChanged', chainChanged)
  provider.on?.('disconnect', disconnected)
}

function accountsChanged(accounts) {
  account = Array.isArray(accounts) ? accounts[0] : null
  error = matchesOwner() ? '' : 'The wallet account changed. Sign in with the active account to continue.'
  render()
}
function chainChanged(chain) {
  connectedChain = chain
  render()
}
function disconnected() {
  account = null
  render()
}

async function switchChain() {
  if ((await provider.request({ method: 'eth_chainId' })).toLowerCase() !== chainId) {
    try {
      await provider.request({ method: 'wallet_switchEthereumChain', params: [{ chainId }] })
    } catch (cause) {
      if (cause.code !== 4902 && cause.data?.originalError?.code !== 4902) throw cause
      await provider.request({ method: 'wallet_addEthereumChain', params: [network] })
      if ((await provider.request({ method: 'eth_chainId' })).toLowerCase() !== chainId) {
        await provider.request({ method: 'wallet_switchEthereumChain', params: [{ chainId }] })
      }
    }
  }
  connectedChain = await provider.request({ method: 'eth_chainId' })
  if (connectedChain.toLowerCase() !== chainId) throw Error('Switch your wallet to QDay Aevum to continue.')
}

async function connect(choice) {
  selectProvider(choice)
  const [wallet] = await provider.request({ method: 'eth_requestAccounts' })
  if (!wallet) throw Error('Select an account in your wallet.')
  account = wallet
  await switchChain()
  if (!matchesOwner()) {
    const { nonce, message: challenge } = await api('challenge', { address: wallet })
    const bytes = new TextEncoder().encode(challenge)
    const hex = '0x' + Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('')
    const signature = await provider.request({ method: 'personal_sign', params: [hex, wallet] })
    const [active] = await provider.request({ method: 'eth_accounts' })
    if (active?.toLowerCase() !== wallet.toLowerCase()) throw Error('Your wallet account changed during sign-in.')
    ;({ owner: signedIn } = await api('sign-in', { nonce, signature }))
  }
  await refresh()
}

async function refresh() {
  if (!signedIn) return
  const serial = ++refreshNumber
  const next = await api('setup')
  if (serial !== refreshNumber || next.owner !== signedIn) return
  details = next
  try {
    pending = JSON.parse(localStorage.getItem('relay-wallet-pending-' + signedIn.toLowerCase()))
  } catch {
    pending = null
  }
}
function remember(transaction) {
  const key = 'relay-wallet-pending-' + transaction.owner.toLowerCase()
  localStorage.setItem(key, JSON.stringify(transaction))
  pending = transaction
}
function forget(transaction) {
  localStorage.removeItem('relay-wallet-pending-' + transaction.owner.toLowerCase())
  if (pending?.hash === transaction.hash) pending = null
}
async function confirmTransaction(transaction, seconds = 36) {
  const started = Date.now()
  do {
    if (signedIn !== transaction.owner) return
    const receipt = await api('receipt/' + transaction.hash)
    if (receipt.status === 'reverted') {
      forget(transaction)
      throw Error('This transaction reverted. Review its result in the Aevum explorer.')
    }
    if (receipt.status === 'success') {
      if (transaction.intent === 'deploy') await api('attach', { hash: transaction.hash })
      forget(transaction)
      await refresh()
      message = 'Transaction confirmed on Aevum.'
      return
    }
    if (!seconds) break
    await new Promise((resolve) => setTimeout(resolve, 2400))
  } while (Date.now() - started < seconds * 1000)
  message = 'Waiting for Aevum. Keep the transaction link and check confirmation before retrying.'
}

async function send(intent, fields) {
  if (!provider || !matchesOwner()) throw Error('Connect the workspace owner’s wallet first.')
  if (pending) throw Error('Check the earlier transaction or clear it before sending a new one.')
  await switchChain()
  const [address] = await provider.request({ method: 'eth_accounts' })
  if (address?.toLowerCase() !== signedIn.toLowerCase()) throw Error('Switch to the workspace owner account.')
  const payload = await api('transaction', { ...fields, intent })
  const [current] = await provider.request({ method: 'eth_accounts' })
  const networkId = await provider.request({ method: 'eth_chainId' })
  if (payload.from.toLowerCase() !== current?.toLowerCase() || networkId.toLowerCase() !== chainId) {
    throw Error('The account or network changed before the transaction could be sent.')
  }
  const hash = await provider.request({ method: 'eth_sendTransaction', params: [payload] })
  if (!/^0x[0-9a-f]{64}$/i.test(hash)) throw Error('The wallet did not return a transaction hash.')
  const transaction = { hash, owner: payload.from, intent }
  remember(transaction)
  message = 'Submitted to Aevum.'
  render()
  await confirmTransaction(transaction)
}

const button = (label, action, style = '') =>
  `<button type="button" class="button ${style}" data-wallet="${action}">${label}</button>`
const taskLink = (label, href, style = '') => `<a href="${href}" class="button ${style}">${label}</a>`
const field = (label, name, value, group) =>
  `<label class="field">${label}<input type="text" inputmode="decimal" name="${name}" value="${escape(drafts[group]?.[name] ?? value)}" required></label>`
const transactionButton = (intent, label, style = '') => `<button class="button ${style}" type="submit" name="intent" value="${intent}">${label}</button>`
const tag = (label, ready) => `<span class="tag ${ready ? 'green' : ''}">${label}</span>`
const panel = (title, note, content, status = '') => `<section class="card wallet-card"><div class="cardhead"><div>
  <h2>${title}</h2><p>${note}</p></div>${status}</div>${content}</section>`
const row = (label, value) => `<div class="kv"><span class="muted">${label}</span><strong>${value}</strong></div>`
const addressLink = (address) => `<a class="mono" href="${explorer}/address/${escape(address)}" target="_blank" rel="noopener" title="${escape(address)}">${short(address)}</a>`

function identity() {
  const list = injected()
  const walletButtons = list.map((item, index) => button(
    glyph('wallet') + ' ' + escape(item.label),
    'connect-' + index, matchesOwner() && item.key === selected ? '' : 'primary'
  )).join('')
  const note = !available
    ? 'Wallet workspaces are unavailable on this Relay deployment.'
    : matchesOwner()
      ? 'Wallet connected. Owner transactions are approved in your wallet.'
      : 'Connect a browser wallet and sign the Relay sign-in message.'
  return panel('Wallet connection', note, `<div class="row-actions wallet-connect">
    ${available ? walletButtons : ''}
    ${signedIn ? button('Sign out', 'sign-out') : ''}
    ${provider && connectedChain && connectedChain.toLowerCase() !== chainId ? button('Switch to Aevum', 'switch-chain') : ''}
  </div>${available && !list.length ? '<p class="empty">Open this page in a browser with an Ethereum-compatible wallet extension or wallet browser.</p>' : ''}
  ${signedIn ? row('Workspace owner', addressLink(signedIn)) : ''}`, tag(matchesOwner() ? 'Connected' : 'Disconnected', matchesOwner()))
}
function setup() {
  if (!signedIn) return ''
  if (!details) return panel('Workspace setup', 'Read treasury and operator information from Aevum.', button('Retry', 'refresh'))
  if (!details.operator) return panel('Delegated operator', 'Relay creates a dedicated server-side operator. Your wallet retains ownership of the treasury.', button('Create operator', 'operator', 'primary'))
  if (!details.treasury) return panel('Deploy your treasury', 'Your wallet deploys the RelayTreasury contract on Aevum. The on-chain owner is your connected address.',
    row('Dedicated operator', addressLink(details.operator)) +
    `<form data-wallet-form="transaction" class="row-actions">${transactionButton('deploy', 'Deploy treasury', 'primary')}</form>
      <details><summary>Resume an existing deployment</summary><form data-wallet-form="attach">
        <label class="field">Treasury deployment transaction<input class="mono" name="hash" required placeholder="0x…" pattern="0x[0-9a-fA-F]{64}"></label>
        <button class="button" type="submit">Verify deployment</button>
      </form></details>`)
  const { session, balance, paused } = details.status
  const active = session.expiresAt > Date.now() && !session.revoked
  const available = Math.min(balance, session.perPayment, session.dailyLimit - details.status.daySpend,
    session.totalLimit - session.totalSpent)
  const canBuy = (details.allowed.beacon && available >= 1_250_000) ||
    (details.allowed.vector && available >= 1_750_000)
  const ready = active && !paused && BigInt(details.operatorGas) > 0n && canBuy
  const expiry = session.expiresAt ? new Date(session.expiresAt).toLocaleString() : 'Not authorized'
  const wallets = row('Treasury', addressLink(details.treasury)) +
    row('Wallet balance', format(details.ownerTokens, 6) + ' tUSD8') +
    row('Wallet gas', format(details.ownerGas, 18) + ' tQDAY') +
    row('Treasury balance', format(balance, 6) + ' tUSD8') +
    row('Current allowance', format(details.allowance, 6) + ' tUSD8')
  const funds = panel('Treasury funds', 'Approve a specific tUSD8 amount, then deposit it. Withdrawals return funds to the owner wallet.',
    wallets + `<form data-wallet-form="transaction" data-wallet-draft="treasury" class="wallet-form">${field('Amount (tUSD8)', 'amount', '1.25', 'treasury')}
        <div class="row-actions">${transactionButton('approve', 'Approve amount')}${transactionButton('deposit', 'Deposit', 'primary')}${transactionButton('withdraw', 'Withdraw')}</div>
    </form>`, tag(balance > 0 ? 'Funded' : 'Needs funds', balance > 0))
  const operator = panel('Operator gas', 'The delegated operator pays its own gas to settle agent purchases.',
    row('Operator address', addressLink(details.operator)) + row('Operator gas', format(details.operatorGas, 18) + ' tQDAY') +
    `<form data-wallet-form="transaction" data-wallet-draft="gas" class="wallet-form">${field('Gas amount (tQDAY)', 'amount', '0.05', 'gas')}${transactionButton('fund-operator', 'Send gas')}</form>`)
  const authorization = session.expiresAt === 0
    ? `<form data-wallet-form="transaction" data-wallet-draft="limits" class="wallet-form"><div class="wallet-limits">
      ${field('Per purchase (tUSD8)', 'perPayment', '2', 'limits')}${field('Daily (tUSD8)', 'dailyLimit', '5', 'limits')}
      ${field('Session total (tUSD8)', 'totalLimit', '5', 'limits')}${field('Hours', 'hours', '24', 'limits')}</div>
      ${transactionButton('authorize', 'Authorize operator', 'primary')}</form>`
    : row('Expires', escape(expiry)) + row('Per purchase / daily / session', [session.perPayment, session.dailyLimit, session.totalLimit].map((amount) => format(amount, 6)).join(' / ') + ' tUSD8') +
      (active ? `<form data-wallet-form="transaction" class="wallet-form">${transactionButton('revoke', 'Revoke on-chain', 'danger')}</form>`
        : `<form data-wallet-form="rotate" class="wallet-form"><button class="button" type="submit">Create replacement operator</button></form>`)
  const policy = panel('Spending authorization', 'The treasury contract enforces the operator’s limits and expiration.',
    authorization + `<form data-wallet-form="transaction" class="wallet-form">${paused ? transactionButton('resume', 'Resume treasury') : transactionButton('pause', 'Pause treasury')}</form>`,
    tag(active ? 'Authorized' : session.revoked ? 'Revoked' : 'Needs authorization', active))
  const permissions = panel('Provider permissions', 'Allow each provider that may receive tUSD8 from the delegated operator.',
    Object.entries(details.payees).map(([id, address]) => `<form data-wallet-form="transaction" class="wallet-provider">
      <input type="hidden" name="provider" value="${id}">
      <div><strong>${id === 'beacon' ? 'Beacon Search' : 'Vector Archive'}</strong><br>${addressLink(address)}</div>
      ${active ? transactionButton(details.allowed[id] ? 'deny' : 'allow', details.allowed[id] ? 'Remove' : 'Allow') : ''}
    </form>`).join(''), tag(details.allowed.beacon ? 'Fallback allowed' : 'Needs allowlist', details.allowed.beacon))
  return `<section class="wallet-summary card"><div><h2>${ready ? 'Ready for agent recovery' : 'Aevum workspace'} </h2>
    <p>${ready ? 'Open the workspace to run agents and review confirmed payments.' : 'For a paid recovery, fund the treasury and operator, authorize a session, and allow a fallback provider.'}</p></div>
    ${taskLink('Open workspace', '/app?workspace=wallet', 'primary')}</section>
    <div class="wallet-grid">${funds}${operator}${policy}${permissions}</div>`
}

function render() {
  const focused = document.activeElement?.dataset.wallet
  root.innerHTML = `<div class="wallet-page"><header class="standalone-strip">
    <a class="brand" href="/" aria-label="Relay home"><img src="/relay.svg" alt=""><span>Relay</span></a>
    <div class="row-actions">${taskLink('Use sandbox', '/app?workspace=sandbox')}</div>
  </header><main id="main" class="wallet-content" tabindex="-1">
  <div class="wallet-intro"><span class="wallet-network">${glyph('radio')} QDay Aevum testnet</span>
    <h1>Connect your wallet</h1><p>Set up a Relay treasury and grant your agent limited spending permission.</p></div>
    ${error ? `<p class="wallet-message wallet-error" role="alert">${escape(error)}</p>` : ''}
    ${message ? `<p class="wallet-message" role="status">${escape(message)}</p>` : ''}
    ${pending ? panel('Pending wallet transaction', 'Check its receipt before submitting a replacement.',
      `<div class="row-actions">${taskLink('View transaction', explorer + '/tx/' + pending.hash)}
        ${button('Check confirmation', 'confirm')}${button('Clear locally', 'forget')}</div>`) : ''}
    <div class="wallet-grid"><div>${identity()}</div><div>${panel('Testnet assets',
      'tQDAY pays gas. tUSD8 funds purchases from the treasury.',
      '<a class="button" href="https://wiki.qday.info/Knowledge/reference/chains" target="_blank" rel="noopener">Aevum network guide</a>')}</div></div>
    ${setup()}
  </main></div>`
  root.setAttribute('aria-busy', String(busy))
  if (busy) root.querySelectorAll('button').forEach((item) => { item.disabled = true })
  if (focused) [...root.querySelectorAll('[data-wallet]')].find((item) => item.dataset.wallet === focused)?.focus({ preventScroll:true })
}

async function operate(task) {
  if (busy) return
  busy = true
  root.setAttribute('aria-busy', 'true')
  root.querySelectorAll('button').forEach((item) => { item.disabled = true })
  message = error = ''
  try { await task() } catch (cause) {
    error = cause.code === 4001 ? 'Wallet request cancelled.' : cause.message
  } finally {
    busy = false
    render()
  }
}

addEventListener('eip6963:announceProvider', ({detail}) => {
  if (typeof detail?.provider?.request !== 'function' || typeof detail?.info?.uuid !== 'string' ||
      typeof detail.info.name !== 'string') return
  const id = detail.info.uuid
  discovered.set(id, {
    key: typeof detail.info.rdns === 'string' ? detail.info.rdns : id,
    label: detail.info.name.slice(0, 45), provider: detail.provider
  })
  if (!busy) render()
})
dispatchEvent(new Event('eip6963:requestProvider'))

root.addEventListener('click', (event) => {
  const action = event.target.closest('[data-wallet]')?.dataset.wallet
  if (!action) return
  if (action.startsWith('connect-')) {
    const choice = injected()[Number(action.slice(8))]
    if (choice) void operate(() => connect(choice))
    return
  }
  const actions = {
    'sign-out': async () => {
      await api('sign-out', {})
      signedIn = details = pending = null
      account = null
      sessionStorage.removeItem('relay-workspace')
    },
    'operator': async () => { await api('operator', {}); await refresh() },
    'switch-chain': switchChain,
    'refresh': refresh,
    'confirm': () => confirmTransaction(pending, 0),
    'forget': () => { if (pending) forget(pending) }
  }
  if (Object.hasOwn(actions, action)) void operate(actions[action])
})
root.addEventListener('input', (event) => {
  const group = event.target.closest('[data-wallet-draft]')?.dataset.walletDraft
  if (group) (drafts[group] ||= Object.create(null))[event.target.name] = event.target.value
})
root.addEventListener('submit', (event) => {
  const form = event.target.closest('[data-wallet-form]')
  if (!form) return
  event.preventDefault()
  const data = Object.fromEntries(new FormData(form))
  if (form.dataset.walletForm === 'attach') {
    void operate(async () => { await api('attach', data); await refresh() })
  } else if (form.dataset.walletForm === 'rotate') {
    void operate(async () => { await api('operator', { rotate: true }); await refresh() })
  } else {
    void operate(() => send(event.submitter?.value, data))
  }
})

render()
await operate(async () => {
  let state
  try { state = await api('session') } catch (cause) {
    available = false
    throw cause
  }
  signedIn = state.owner
  const choice = injected().find((item) => item.key === localStorage.getItem('relay-wallet-provider'))
  if (choice) {
    selectProvider(choice)
    ;[account] = await provider.request({ method: 'eth_accounts' })
    connectedChain = await provider.request({ method: 'eth_chainId' })
  }
  await refresh()
})
