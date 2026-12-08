'use node'

import { createCipheriv, createDecipheriv, createHash, randomBytes, randomUUID } from 'node:crypto'
import { v } from 'convex/values'
import { internal } from './_generated/api'
import { internalAction, type ActionCtx } from './_generated/server'
import { createWalletWorkspaces, walletSessionToken } from '../src/wallet-workspaces.mjs'
import { providerReply } from '../src/provider-catalog.mjs'
import deployment from '../src/treasury-deployment.json'

type AuthKind = 'challenge' | 'session'
type File = 'config' | 'state'
type Auth = { owner: string; message?: string; expires: number }
type Result = { status: number; body: string; cookie?: string }
const ownerPattern = /^0x[a-f0-9]{40}$/i
const keyPattern = /^relay_[a-zA-Z0-9_-]{43}$/
const digest = (value: string) => createHash('sha256').update(value).digest('hex')
const storageKey = (kind: AuthKind, value: string) => kind === 'session' ? digest(value) : value
const toJson = (status: number, body: unknown): Result => ({status,body: JSON.stringify(body)})
const failure = (status: number, error: string) => toJson(status, {error})

function secret() {
  const input = process.env.RELAY_WALLET_STORAGE_SECRET
  if (!input || !/^[a-f0-9]{64}$/i.test(input)) throw Error('Wallet storage is not configured.')
  return Buffer.from(input, 'hex')
}

function encrypt(value: unknown) {
  const iv = randomBytes(12)
  const cipher = createCipheriv('aes-256-gcm', secret(), iv)
  const body = Buffer.concat([cipher.update(JSON.stringify(value), 'utf8'), cipher.final()])
  return Uint8Array.from(Buffer.concat([iv, cipher.getAuthTag(), body]))
}

function decrypt(value: ArrayBuffer) {
  const bytes = Buffer.from(value)
  const decipher = createDecipheriv('aes-256-gcm', secret(), bytes.subarray(0, 12))
  decipher.setAuthTag(bytes.subarray(12, 28))
  return JSON.parse(Buffer.concat([decipher.update(bytes.subarray(28)), decipher.final()]).toString('utf8'))
}

async function guarded<T>(ctx: ActionCtx, owner: string, run: (token: string) => Promise<T>): Promise<T | null> {
  if (!ownerPattern.test(owner)) throw Error('Invalid wallet address.')
  const token = randomUUID()
  const key = owner.toLowerCase()
  if (!await ctx.runMutation(internal.storage.acquire, {owner: key, token})) return null
  try {
    return await run(token)
  } finally {
    await ctx.runMutation(internal.storage.release, {owner: key, token})
  }
}

async function manager(ctx: ActionCtx, owner?: string, token?: string) {
  const key = owner?.toLowerCase()
  return createWalletWorkspaces({
    env: process.env, root: '.', local: false, providerReply,
    hosted: {
      bytecode: deployment.bytecode,
      owner,
      authGet: (kind: AuthKind, value: string) => ctx.runQuery(internal.storage.authGet, {kind,key:storageKey(kind,value)}),
      authSet: (kind: AuthKind, value: string, record: Auth) =>
        ctx.runMutation(internal.storage.authSet, {kind,key:storageKey(kind,value),value:{...record,owner:record.owner.toLowerCase()}}),
      authDelete: (kind: AuthKind, value: string) => ctx.runMutation(internal.storage.authDelete, {kind,key:storageKey(kind,value)}),
      read: async (file: File) => {
        if (!key) return null
        const id = await ctx.runQuery(internal.storage.readFile, {owner:key,file})
        if (!id) return null
        const stored = await ctx.storage.get(id)
        if (!stored) throw Error('Wallet data is temporarily unavailable.')
        return decrypt(await stored.arrayBuffer())
      },
      save: async (file: File, value: {treasury?: string}) => {
        if (!key || !token) throw Error('A workspace lease is required.')
        const blob = await ctx.storage.store(new Blob([encrypt(value)], {type:'application/octet-stream'}))
        try {
          await ctx.runMutation(internal.storage.writeFile, {
            owner:key, token, file, blob, ...(file === 'config' ? { active: Boolean(value.treasury) } : {})
          })
        } catch (cause) {
          await ctx.storage.delete(blob)
          throw cause
        }
      }
    }
  })
}

function shouldProbe(samples: Array<{samples: Array<{at:string}>}>, interval: number) {
  const last = samples[0]?.samples.at(-1)?.at
  return !last || Date.now() - Date.parse(last) > interval
}

const request = v.object({
  method: v.union(v.literal('GET'),v.literal('POST')),
  path: v.string(), body: v.string(),
  headers: v.object({origin:v.optional(v.string()),cookie:v.optional(v.string()),authorization:v.optional(v.string()),
    contentType:v.optional(v.string()),relayClient:v.optional(v.string())})
})

export const route = internalAction({
  args: request.fields,
  returns: v.object({status:v.number(),body:v.string(),cookie:v.optional(v.string())}),
  handler: async (ctx, input): Promise<Result> => {
    if (!process.env.RELAY_WALLET_ORIGIN || !process.env.RELAY_WALLET_STORAGE_SECRET) {
      return failure(503, 'Wallet workspaces are not configured.')
    }
    if (input.method === 'POST' && !input.headers.contentType?.startsWith('application/json')) {
      return failure(415,'Send JSON.')
    }
    if (input.method === 'POST' && input.path.startsWith('/api/wallet/') &&
        (input.headers.origin !== process.env.RELAY_WALLET_ORIGIN || input.headers.relayClient !== 'operations')) {
      return failure(403,'Use the official Relay site to submit wallet operations.')
    }
    let payload: Record<string, unknown> = {}
    if (input.method === 'POST') {
      try {
        payload = JSON.parse(input.body || '{}')
        if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return failure(400,'Send a JSON object.')
      } catch { return failure(400,'Send a valid JSON object.') }
    }
    const agentRoute = input.path.startsWith('/api/agent/')
    const bearer = input.headers.authorization?.replace(/^Bearer /, '')
    const rawToken = walletSessionToken(input.headers)
    const session = rawToken && await ctx.runQuery(internal.storage.authGet,{kind:'session',key:digest(rawToken)})
    if (agentRoute && (!bearer || !keyPattern.test(bearer))) return failure(401,'Use an active Relay agent key.')
    const owner = agentRoute && bearer ? await ctx.runQuery(internal.storage.agentOwner,{digest:digest(bearer)}) : session ? session.owner : null
    const walletOwner = ['/api/wallet/session','/api/wallet/sign-in','/api/wallet/challenge','/api/wallet/sign-out'].includes(input.path) ? null : owner
    async function run(lease?: string): Promise<Result> {
      try {
        const workspaces = await manager(ctx, walletOwner || undefined, lease)
        if (!workspaces) return failure(503,'Wallet workspaces are unavailable.')
        const engine = workspaces.workspaceEngine()
        if (agentRoute) {
          const agent = bearer && engine?.authenticateAgent(bearer)
          if (!agent || !engine || !bearer) return failure(401,'Use an active Relay agent key.')
          if (input.method === 'POST' && input.path === '/api/agent/run') {
            if (typeof payload.input !== 'string' || !payload.input.trim() || payload.input.length > 300 ||
                typeof payload.requestKey !== 'string' || !payload.requestKey) return failure(400,'Provide a query and stable request key.')
            await engine.tick(shouldProbe(engine.snapshot().providers,20000))
            return toJson(200,await engine.runAgent(agent,payload,bearer))
          }
          const taskId = input.path.match(/^\/api\/agent\/tasks\/([a-z0-9-]+)$/)?.[1]
          const task = taskId && input.method === 'GET' && engine.getTask(agent,taskId)
          return task ? toJson(200,{task}) : failure(404,'This task is unavailable to the agent.')
        }
        if (input.path === '/api/wallet/workspace/state' || input.path.startsWith('/api/wallet/workspace/actions/')) {
          const snapshot = engine?.snapshot()
          const probe = snapshot && shouldProbe(snapshot.providers,20000)
          if (engine && snapshot && (input.method === 'POST' || probe || snapshot.reserved)) await engine.tick(Boolean(probe))
        }
        let cookie: string | undefined
        const result = await workspaces.handle({...input,headers:{...input.headers,'x-relay-client':input.headers.relayClient}},{setHeader: (name: string,value: string) => {
          if (name.toLowerCase() === 'set-cookie') cookie=value
        }},input.path,async()=>payload,(_: unknown,status: number,value: unknown)=>toJson(status,value))
        if (result.status === 200 && owner && lease && engine &&
            /\/(?:agent-key|revoke-key)$/.test(input.path)) {
          await ctx.runMutation(internal.storage.indexAgents,{owner,token:lease,digests:engine.agentDigests()})
        }
        return cookie ? {...result,cookie} : result
      } catch (error) {
        const message = error instanceof Error ? error.message : 'Wallet operation failed.'
        if (/rpc|fetch failed|timed out|workspace write lease/i.test(message)) {
          return failure(503,'Aevum or workspace storage is temporarily unavailable. Retry shortly.')
        }
        return failure(400,message.split('\n')[0].slice(0,220))
      }
    }
    if (!walletOwner) return run()
    return await guarded(ctx,walletOwner,run) ?? failure(423,'Another workspace operation is running. Retry shortly.')
  }
})

export const reconcile = internalAction({
  args: {owner:v.string()},
  returns: v.null(),
  handler: async (ctx,{owner}) => {
    await guarded(ctx,owner,async token => {
      const workspaces = await manager(ctx,owner,token)
      const engine = workspaces?.workspaceEngine()
      const state = engine?.snapshot()
      if (state && (state.reserved || state.incidents.some((incident: {status: string}) => incident.status === 'Detected') ||
        state.workflows.some((workflow: {enabled: boolean; nextAt: number}) => workflow.enabled && workflow.nextAt <= Date.now()))) {
        await engine.tick(shouldProbe(state.providers,20000))
      }
    })
    return null
  }
})
