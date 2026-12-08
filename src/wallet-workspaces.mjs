import { randomBytes } from 'node:crypto'
import { mkdir, readdir, readFile, rename, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { encodeDeployData, encodeFunctionData, getAddress, isAddress, parseAbi, parseEther, parseUnits, verifyMessage } from 'viem'
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts'
import { abi, createAevum, erc20, explorer, makePublicClient, token } from './chain.mjs'
import { makeEngine } from './engine.mjs'

const decimal = /^(?:0|[1-9]\d{0,9})(?:\.\d{1,6})?$/
const hashPattern = /^0x[0-9a-f]{64}$/i
const sessionSeconds = 8 * 3600
const dashboardCookie = 'relay_wallet'
const chainId = 44005
export const walletSessionToken = (headers) => headers.cookie?.match(/(?:^|;\s*)relay_wallet=([a-f0-9]{64})(?:;|$)/)?.[1]

function ownerAddress(value) {
  if (typeof value !== 'string' || !isAddress(value)) throw Error('Select a valid wallet address.')
  return getAddress(value)
}

function units(value) {
  if (typeof value !== 'string' || !decimal.test(value)) throw Error('Enter an amount with at most six decimal places.')
  const amount = parseUnits(value, 6)
  if (amount <= 0n || amount > 1_000_000_000_000_000n) throw Error('Enter a positive amount up to one billion.')
  return amount
}

function positiveEther(value) {
  if (typeof value !== 'string' || !/^(?:0|[1-9]\d{0,3})(?:\.\d{1,18})?$/.test(value)) throw Error('Enter a valid tQDAY amount.')
  const amount = parseEther(value)
  if (!amount) throw Error('Enter a positive tQDAY amount.')
  return amount
}

async function read(path, fallback) {
  try {
    return JSON.parse(await readFile(path, 'utf8'))
  } catch (error) {
    if (error.code === 'ENOENT' && fallback !== undefined) return fallback
    throw error
  }
}

async function save(path, content) {
  await writeFile(path + '.next', JSON.stringify(content), { mode: 0o600 })
  await rename(path + '.next', path)
}

export async function createWalletWorkspaces({ env, root, local, providerReply, rpc = makePublicClient(env.RELAY_RPC), hosted }) {
  const directory = env.RELAY_WALLET_DATA || join(root, 'data', 'wallets')
  const configured = env.RELAY_WALLET_ORIGIN ? new URL(env.RELAY_WALLET_ORIGIN) : null
  if (env.RELAY_WALLET_ENABLED === 'false' || (!local && !configured)) return null
  if (configured && (configured.protocol !== 'https:' && (!local || configured.protocol !== 'http:'))) {
    throw Error('Use an HTTPS origin for hosted wallet workspaces.')
  }
  if (!hosted) await mkdir(directory, { recursive: true, mode: 0o700 })
  const readContract = (address, contractAbi, functionName, args = []) =>
    rpc.readContract({ address, abi: contractAbi, functionName, args })
  const { bytecode } = hosted ?? await read(join(root, 'src', 'treasury-deployment.json'))
  const deployment = encodeDeployData({ abi: parseAbi(['constructor(address stablecoin)']), bytecode, args: [token] })
  const workspaces = new Map()
  const challenges = new Map()
  const sessions = new Map()
  const locks = new Map()
  let payees
  if (env.RELAY_FALLBACK_PAYEE && env.RELAY_RESERVE_PAYEE) {
    payees = { beacon: ownerAddress(env.RELAY_FALLBACK_PAYEE), vector: ownerAddress(env.RELAY_RESERVE_PAYEE) }
  } else if (local && !env.RELAY_FALLBACK_PAYEE && !env.RELAY_RESERVE_PAYEE) {
    const providersFile = join(directory, 'demo-providers.json')
    let providers = await read(providersFile, null)
    if (!providers) {
      providers = Object.fromEntries(['beacon', 'vector'].map((id) => [id, generatePrivateKey()]))
      await save(providersFile, providers)
    }
    payees = Object.fromEntries(Object.entries(providers).map(([id, value]) =>
      [id, isAddress(value) ? getAddress(value) : privateKeyToAccount(value).address]
    ))
  } else {
    throw Error('Set both Aevum provider payout addresses to enable hosted wallet workspaces.')
  }

  const serialized = async (key, action) => {
    const task = (locks.get(key) || Promise.resolve()).catch(() => {}).then(action)
    locks.set(key, task)
    try {
      return await task
    } finally {
      if (locks.get(key) === task) locks.delete(key)
    }
  }

  async function loadWorkspace(owner, config) {
    const key = owner.toLowerCase()
    const workspace = { owner, config, engine: null }
    if (config.treasury) {
      const chain = createAevum({
        ...env, RELAY_TREASURY: config.treasury, RELAY_OPERATOR_KEY: config.key,
        RELAY_FALLBACK_PAYEE: payees.beacon, RELAY_RESERVE_PAYEE: payees.vector
      }, rpc)
      workspace.chain = chain
      workspace.engine = await makeEngine({
        file: join(directory, key + '.state.json'), mode: 'aevum', chain, allowOperatorChange: true,
        persistence: hosted ? { read: () => hosted.read('state'), save: (value) => hosted.save('state', value) } : undefined,
        env: { RELAY_FALLBACK_PAYEE: payees.beacon, RELAY_RESERVE_PAYEE: payees.vector },
        providerRequest: async (id, operation, data = {}) => providerReply(workspace.engine, 'aevum', id, operation, data.ref, data.text)
      })
    }
    workspaces.set(key, workspace)
    return workspace
  }

  const configPath = (owner) => join(directory, owner.toLowerCase() + '.wallet.json')
  const persistConfig = (owner, config) => hosted ? hosted.save('config', config) : save(configPath(owner), config)
  if (hosted) {
    const config = hosted.owner && await hosted.read('config')
    if (config) await loadWorkspace(ownerAddress(hosted.owner), config)
  } else {
    for (const name of await readdir(directory)) {
      if (!/^0x[a-f0-9]{40}\.wallet\.json$/.test(name)) continue
      await loadWorkspace(ownerAddress(name.slice(0, 42)), await read(join(directory, name)))
    }
  }
  const prune = (map) => {
    const now = Date.now()
    for (const [key, value] of map) if (value.expires <= now) map.delete(key)
  }
  const sessionToken = (req) => walletSessionToken(req.headers)
  const origin = (req) => {
    if (configured) return configured.origin
    const url = new URL('http://' + req.headers.host)
    if (!['127.0.0.1', '[::1]', 'localhost'].includes(url.hostname)) throw Error('Open this workspace using localhost.')
    return url.origin
  }
  function assertOrigin(req) {
    if (req.headers.origin !== origin(req) || req.headers['x-relay-client'] !== 'operations') {
      throw Error('Use this Relay site to submit wallet operations.')
    }
  }
  function cookie(req, value, age) {
    return dashboardCookie + '=' + value + '; Path=/; HttpOnly; SameSite=Strict; Max-Age=' + age +
      (origin(req).startsWith('https:') ? '; Secure' : '')
  }
  const records = (kind, map) => hosted ? {
    get: (key) => hosted.authGet(kind, key),
    set: (key, value) => hosted.authSet(kind, key, value),
    delete: (key) => hosted.authDelete(kind, key)
  } : {
    get: (key) => map.get(key),
    set: (key, value) => {
      prune(map)
      if (map.size >= (kind === 'challenge' ? 1000 : 5000)) return false
      map.set(key, value)
      return true
    },
    delete: (key) => map.delete(key)
  }
  const challengeRecords = records('challenge', challenges)
  const sessionRecords = records('session', sessions)
  async function authenticated(req) {
    const token = sessionToken(req)
    const active = token && await sessionRecords.get(token)
    return active?.expires > Date.now() ? active.owner : null
  }
  async function verifyNetwork() {
    if (await rpc.getChainId() !== chainId) throw Error('The Relay RPC is not connected to QDay Aevum.')
  }
  async function inspect(owner) {
    const workspace = workspaces.get(owner.toLowerCase())
    const config = workspace?.config
    const operator = config && privateKeyToAccount(config.key).address
    await verifyNetwork()
    const [ownerGas, ownerTokens, operatorGas, status, allowance, beacon, vector] = await Promise.all([
      rpc.getBalance({ address: owner }),
      readContract(token, erc20, 'balanceOf', [owner]),
      operator ? rpc.getBalance({ address: operator }) : null,
      workspace?.chain?.status(),
      config?.treasury ? readContract(token, erc20, 'allowance', [owner, config.treasury]) : null,
      workspace?.chain?.isAllowed(payees.beacon),
      workspace?.chain?.isAllowed(payees.vector)
    ])
    return {
      owner, operator, treasury: config?.treasury, deploymentHash: config?.deploymentHash, chainId, explorer,
      ownerGas: String(ownerGas), ownerTokens: String(ownerTokens), operatorGas: String(operatorGas ?? 0n),
      allowance: String(allowance ?? 0n), status, payees, allowed: { beacon: !!beacon, vector: !!vector },
      localSessionActive: workspace?.engine?.snapshot().sessionActive ?? false
    }
  }
  async function provision(owner, rotate = false) {
    return serialized(owner, async () => {
      const current = workspaces.get(owner.toLowerCase())
      if (current && !rotate) return
      if (rotate && !current?.chain) throw Error('Deploy your treasury before rotating the operator.')
      if (current?.engine) {
        await current.engine.replaceOperator(async () => {
          const status = await current.chain.status()
          if (!status.session.revoked && status.session.expiresAt > Date.now()) {
            throw Error('Revoke or let the current on-chain session expire before replacing its operator.')
          }
          const config = { ...current.config, key: generatePrivateKey(), retired: [...(current.config.retired || []), current.config.key] }
          await persistConfig(owner, config)
          await loadWorkspace(owner, config)
        })
      } else {
        const config = { key: generatePrivateKey() }
        await persistConfig(owner, config)
        await loadWorkspace(owner, config)
      }
    })
  }
  async function attach(owner, hash) {
    if (typeof hash !== 'string' || !hashPattern.test(hash)) throw Error('Enter the treasury deployment transaction hash.')
    return serialized(owner, async () => {
      const workspace = workspaces.get(owner.toLowerCase())
      if (!workspace) throw Error('Create a delegated operator first.')
      if (workspace.config.deploymentHash?.toLowerCase() === hash.toLowerCase()) return
      if (workspace.config.treasury) throw Error('This workspace already has a treasury.')
      await verifyNetwork()
      const [transaction, receipt] = await Promise.all([
        rpc.getTransaction({ hash }).catch(() => null),
        rpc.getTransactionReceipt({ hash }).catch(() => null)
      ])
      if (!receipt) throw Error('Deployment has not confirmed yet. Keep its hash and retry.')
      if (receipt.status !== 'success' || !receipt.contractAddress || !transaction || transaction.to !== null ||
          transaction.from.toLowerCase() !== owner.toLowerCase() || transaction.input.toLowerCase() !== deployment.toLowerCase()) {
        throw Error('This is not a confirmed RelayTreasury deployment from your wallet.')
      }
      const treasury = getAddress(receipt.contractAddress)
      const [contractOwner, contractToken] = await Promise.all([
        readContract(treasury, abi, 'owner'), readContract(treasury, abi, 'token')
      ])
      if (contractOwner.toLowerCase() !== owner.toLowerCase() || contractToken.toLowerCase() !== token.toLowerCase()) {
        throw Error('The deployed treasury does not match your wallet and Aevum tUSD8.')
      }
      const config = { ...workspace.config, treasury, deploymentHash: hash }
      await persistConfig(owner, config)
      await loadWorkspace(owner, config)
    })
  }
  function transaction(owner, intent, input) {
    const workspace = workspaces.get(owner.toLowerCase())
    if (!workspace) throw Error('Create a delegated operator first.')
    const { config, chain } = workspace
    const operator = privateKeyToAccount(config.key).address
    const from = owner
    if (intent === 'deploy') {
      if (config.treasury) throw Error('This workspace already has a treasury.')
      return { from, data: deployment }
    }
    if (!chain) throw Error('Deploy your treasury first.')
    const address = config.treasury
    const treasury = (functionName, args) => ({ from, to: address, data: encodeFunctionData({ abi, functionName, args }) })
    switch (intent) {
      case 'approve':
        return { from, to: token, data: encodeFunctionData({ abi: erc20, functionName: 'approve', args: [address, units(input.amount)] }) }
      case 'deposit':
        return treasury('deposit', [units(input.amount)])
      case 'withdraw':
        return treasury('withdraw', [owner, units(input.amount)])
      case 'fund-operator':
        return { from, to: operator, value: '0x' + positiveEther(input.amount).toString(16) }
      case 'authorize': {
        const cap = units(input.perPayment), daily = units(input.dailyLimit), total = units(input.totalLimit)
        const hours = Number(input.hours)
        if (cap > daily || daily > total || !Number.isInteger(hours) || hours < 1 || hours > 168) {
          throw Error('Use a per-payment cap no greater than the daily cap, a daily cap no greater than the session cap, and 1–168 hours.')
        }
        return treasury('authorize', [operator, cap, daily, total, BigInt(Math.floor(Date.now() / 1000) + hours * 3600 - 30)])
      }
      case 'allow':
      case 'deny':
        if (!Object.hasOwn(payees, input.provider)) throw Error('Select a registered provider.')
        return treasury('allowProvider', [operator, payees[input.provider], intent === 'allow'])
      case 'revoke':
        return treasury('revoke', [operator])
      case 'pause':
      case 'resume':
        return treasury('setPaused', [intent === 'pause'])
      default:
        throw Error('Unsupported wallet operation.')
    }
  }

  async function handle(req, res, path, parse, json) {
    if (req.method === 'GET' && path === '/api/wallet/session') {
      return json(res, 200, { enabled: true, owner: await authenticated(req) })
    }
    if (req.method === 'POST') assertOrigin(req)
    if (req.method === 'POST' && path === '/api/wallet/challenge') {
      const { address } = await parse(req)
      const owner = ownerAddress(address)
      const nonce = randomBytes(16).toString('hex')
      const now = new Date()
      const expires = now.getTime() + 5 * 60_000
      const site = origin(req)
      const message = new URL(site).host + ' wants you to sign in with your Ethereum account:\n' + owner +
        '\n\nSign in to your Relay workspace. This signature does not authorize spending.\n\nURI: ' + site + '/wallet' +
        '\nVersion: 1\nChain ID: 44005\nNonce: ' + nonce + '\nIssued At: ' + now.toISOString() +
        '\nExpiration Time: ' + new Date(expires).toISOString()
      if (!await challengeRecords.set(nonce, { owner, message, expires })) {
        return json(res, 429, { error: 'Wallet sign-in is busy. Try again shortly.' })
      }
      return json(res, 200, { nonce, message })
    }
    if (req.method === 'POST' && path === '/api/wallet/sign-in') {
      const { nonce, signature } = await parse(req)
      const challenge = typeof nonce === 'string' && /^[a-f0-9]{32}$/.test(nonce) && await challengeRecords.get(nonce)
      if (typeof signature !== 'string' || !/^0x[0-9a-f]{130}$/i.test(signature) ||
          !challenge || challenge.expires <= Date.now()) return json(res, 401, { error: 'Request a new wallet signature.' })
      const valid = await verifyMessage({ address: challenge.owner, message: challenge.message, signature }).catch(() => false)
      if (!valid || !await challengeRecords.delete(nonce)) return json(res, 401, { error: 'Wallet signature was rejected.' })
      const previous = sessionToken(req)
      if (previous) await sessionRecords.delete(previous)
      const active = randomBytes(32).toString('hex')
      if (!await sessionRecords.set(active, { owner: challenge.owner, expires: Date.now() + sessionSeconds * 1000 })) {
        return json(res, 429, { error: 'Wallet sign-in is busy. Try again shortly.' })
      }
      res.setHeader('Set-Cookie', cookie(req, active, sessionSeconds))
      return json(res, 200, { owner: challenge.owner })
    }
    const owner = await authenticated(req)
    if (!owner) return json(res, 401, { error: 'Connect and sign in with your wallet.' })
    if (req.method === 'POST' && path === '/api/wallet/sign-out') {
      await sessionRecords.delete(sessionToken(req))
      res.setHeader('Set-Cookie', cookie(req, '', 0))
      return json(res, 200, {})
    }
    if (req.method === 'GET' && path === '/api/wallet/setup') return json(res, 200, await inspect(owner))
    if (req.method === 'POST' && path === '/api/wallet/operator') {
      const input = await parse(req)
      await provision(owner, input.rotate === true)
      return json(res, 200, {})
    }
    if (req.method === 'POST' && path === '/api/wallet/attach') {
      await attach(owner, (await parse(req)).hash)
      return json(res, 200, {})
    }
    if (req.method === 'POST' && path === '/api/wallet/transaction') {
      const input = await parse(req)
      await verifyNetwork()
      return json(res, 200, transaction(owner, input.intent, input))
    }
    if (req.method === 'GET' && path.startsWith('/api/wallet/receipt/')) {
      const hash = path.split('/').at(-1)
      if (!hashPattern.test(hash)) throw Error('Invalid transaction hash.')
      const receipt = await rpc.getTransactionReceipt({ hash }).catch(() => null)
      if (receipt && receipt.from.toLowerCase() !== owner.toLowerCase()) return json(res, 404, { error: 'Receipt unavailable.' })
      return json(res, 200, { status: receipt?.status || 'pending' })
    }
    const workspace = workspaces.get(owner.toLowerCase())
    if (req.method === 'GET' && path === '/api/wallet/workspace/state') {
      if (!workspace?.engine) return json(res, 409, { error: 'Deploy your wallet treasury to open its workspace.' })
      return json(res, 200, workspace.engine.snapshot())
    }
    const match = path.match(/^\/api\/wallet\/workspace\/actions\/([a-z-]+)$/)
    if (req.method === 'POST' && match) {
      if (!workspace?.engine) return json(res, 409, { error: 'Deploy your wallet treasury first.' })
      const input = await parse(req)
      return json(res, 200, await serialized(owner, () => workspaces.get(owner.toLowerCase()).engine.action(match[1], input)))
    }
    return json(res, 404, { error: 'Wallet endpoint unavailable.' })
  }

  return {
    handle,
    workspaceEngine: () => hosted?.owner && workspaces.get(hosted.owner.toLowerCase())?.engine,
    agentEngine(secret) {
      if (!/^relay_[a-zA-Z0-9_-]{43}$/.test(secret)) return null
      for (const workspace of workspaces.values()) if (workspace.engine?.authenticateAgent(secret)) return workspace.engine
      return null
    },
    async tick(probe) {
      const batch = [...workspaces.values()].filter((workspace) => workspace.engine)
      for (let index = 0; index < batch.length; index += 8) {
        await Promise.allSettled(batch.slice(index, index + 8).map((workspace) =>
          serialized(workspace.owner, async () => {
            if (workspaces.get(workspace.owner.toLowerCase()) === workspace) await workspace.engine.tick(probe)
          })
        ))
      }
    }
  }
}
