import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { setTimeout as delay } from 'node:timers/promises'
import solc from 'solc'
import { createPublicClient, createWalletClient, defineChain, http, parseAbi } from 'viem'
import { mnemonicToAccount } from 'viem/accounts'
import { token } from '../src/chain.mjs'
import { serve } from '../src/server.mjs'

test('wallet owner deploys and funds an isolated workspace, delegates spending and revokes it', {
  skip: !process.env.RELAY_ANVIL, timeout: 60000
}, async (t) => {
  const mnemonic = 'test test test test test test test test test test test junk'
  const anvil = spawn(process.env.RELAY_ANVIL, ['--chain-id', '44005', '--port', '0', '--mnemonic', mnemonic], {
    stdio: ['ignore', 'pipe', 'pipe']
  })
  t.after(() => anvil.kill())
  const endpoint = await new Promise((resolve, reject) => {
    let output = ''
    anvil.once('error', reject)
    anvil.once('exit', (code) => reject(Error('Anvil stopped with code ' + code)))
    anvil.stdout.on('data', (data) => {
      output += data
      const match = output.match(/Listening on (127\.0\.0\.1:\d+)/)
      if (match) resolve('http://' + match[1])
    })
  })
  const chain = defineChain({
    id: 44005, name: 'Local Aevum fixture', nativeCurrency: { name: 'Gas', symbol: 'ETH', decimals: 18 },
    rpcUrls: { default: { http: [endpoint] } }
  })
  const [owner, visitor, beacon, vector] = Array.from({ length: 4 }, (_, addressIndex) => mnemonicToAccount(mnemonic, { addressIndex }))
  const client = createPublicClient({ chain, transport: http() })
  const wallet = createWalletClient({ chain, account: owner, transport: http() })
  const content = 'pragma solidity 0.8.30; contract Asset {' +
    'mapping(address=>uint256) public balanceOf; mapping(address=>mapping(address=>uint256)) public allowance;' +
    'function mint(address who,uint256 amount) external {balanceOf[who]+=amount;}' +
    'function approve(address to,uint256 amount) external returns(bool) {allowance[msg.sender][to]=amount;return true;}' +
    'function transfer(address to,uint256 amount) external returns(bool) {balanceOf[msg.sender]-=amount;balanceOf[to]+=amount;return true;}' +
    'function transferFrom(address from,address to,uint256 amount) external returns(bool) {allowance[from][msg.sender]-=amount;balanceOf[from]-=amount;balanceOf[to]+=amount;return true;}}'
  const build = JSON.parse(solc.compile(JSON.stringify({
    language: 'Solidity', sources: { 'Asset.sol': { content } },
    settings: { evmVersion: 'paris', outputSelection: { '*': { '*': ['evm.deployedBytecode.object'] } } }
  })))
  await client.request({ method: 'anvil_setCode', params: [token, '0x' + build.contracts['Asset.sol'].Asset.evm.deployedBytecode.object] })
  const minted = await wallet.writeContract({
    address: token, abi: parseAbi(['function mint(address,uint256)']), functionName: 'mint', args: [owner.address, 20_000_000n]
  })
  await client.waitForTransactionReceipt({ hash: minted })
  const dir = await mkdtemp(join(tmpdir(), 'relay-wallet-test-'))
  const settings = {
    RELAY_PORT: '0', RELAY_DATA: join(dir, 'sandbox.json'), RELAY_RPC: endpoint,
    RELAY_FALLBACK_PAYEE: beacon.address, RELAY_RESERVE_PAYEE: vector.address
  }
  let running = await serve(settings)
  const close = async () => {
    if (!running.server.listening) return
    const closed = once(running.server, 'close')
    running.server.close()
    await closed
  }
  t.after(async () => { await close(); await rm(dir, { recursive: true, force: true }) })
  const route = async (path, payload, cookie, origin = running.origin) => {
    const headers = cookie ? { Cookie: cookie } : {}
    if (payload !== undefined) Object.assign(headers, {
      'Content-Type': 'application/json', 'X-Relay-Client': 'operations', Origin: origin
    })
    return fetch(running.origin + '/api/wallet/' + path, {
      headers, method: payload === undefined ? 'GET' : 'POST',
      body: payload === undefined ? undefined : JSON.stringify(payload)
    })
  }
  const signIn = async (account) => {
    const { nonce, message } = await (await route('challenge', { address: account.address })).json()
    const signature = await account.signMessage({ message })
    const response = await route('sign-in', { nonce, signature })
    assert.equal(response.status, 200)
    assert.equal((await route('sign-in', { nonce, signature })).status, 401)
    return response.headers.get('set-cookie').split(';')[0]
  }
  let cookie = await signIn(owner)
  const visitorCookie = await signIn(visitor)
  const forbidden = await route('operator', {}, cookie, 'https://example.org')
  assert.equal(forbidden.status, 400)
  assert.equal((await route('workspace/state')).status, 401)
  assert.equal((await route('operator', {}, cookie)).status, 200)
  const setup = async () => {
    const response = await route('setup', undefined, cookie)
    assert.equal(response.status, 200, JSON.stringify(await response.clone().json()))
    return response.json()
  }
  const send = async (intent, fields = {}) => {
    const response = await route('transaction', { intent, ...fields }, cookie)
    const { from, to, data, value, error } = await response.json()
    assert.equal(response.status, 200, error)
    assert.equal(from, owner.address)
    const hash = await wallet.sendTransaction({ to, data, value: value ? BigInt(value) : undefined })
    const receipt = await client.waitForTransactionReceipt({ hash })
    assert.equal(receipt.status, 'success')
    return hash
  }
  const draft = await setup()
  assert.match(draft.operator, /^0x[0-9a-f]{40}$/i)
  assert.equal(draft.key, undefined)
  const deployment = await send('deploy')
  assert.equal((await route('attach', { hash: deployment }, cookie)).status, 200)
  assert.equal((await route('attach', { hash: deployment }, visitorCookie)).status, 400)
  assert.equal((await route('workspace/state', undefined, visitorCookie)).status, 409)
  await send('approve', { amount: '2' })
  assert.equal((await setup()).allowance, '2000000')
  await send('deposit', { amount: '2' })
  await send('fund-operator', { amount: '0.1' })
  await send('authorize', { perPayment: '2', dailyLimit: '5', totalLimit: '5', hours: '24' })
  await send('allow', { provider: 'beacon' })
  assert.equal((await setup()).allowed.beacon, true)
  const action = async (operation, params) => {
    const response = await route('workspace/actions/' + operation, params, cookie)
    const state = await response.json()
    assert.equal(response.status, 200, state.error)
    return state.state
  }
  let state
  for (let i = 0; i < 15; i++) {
    state = await (await route('workspace/state', undefined, cookie)).json()
    if (state.sessionActive) break
    await delay(500)
  }
  assert.equal(state.sessionActive, true)
  state = await action('chaos', { agent: 'research-agent', input: 'Infrastructure reliability', requestKey: 'wallet-recovery' })
  assert.equal(state.orders[0].amount, 1_250_000)
  for (let i = 0; i < 15 && state.orders[0].status === 'Pending'; i++) {
    await delay(500)
    state = await (await route('workspace/state', undefined, cookie)).json()
  }
  assert.equal(state.orders[0].status, 'Confirmed')
  assert.equal(state.incidents[0].status, 'Recovered')
  assert.equal(state.tasks[0].result.provider, 'Beacon Search')
  assert.equal(state.treasury, (await setup()).treasury)
  await send('revoke')
  assert.equal((await setup()).status.session.revoked, true)
  await send('withdraw', { amount: '0.75' })
  assert.equal((await setup()).status.balance, 0)
  await assert.doesNotReject(async () => assert.equal((await route('operator', { rotate: true }, cookie)).status, 200))
  assert.notEqual((await setup()).operator, draft.operator)
  await close()
  running = await serve(settings)
  assert.equal((await route('workspace/state', undefined, cookie)).status, 401)
  cookie = await signIn(owner)
  state = await (await route('workspace/state', undefined, cookie)).json()
  assert.equal(state.orders[0].status, 'Confirmed')
  assert.notEqual(state.operator, draft.operator)
})
