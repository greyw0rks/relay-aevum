import { paginationOptsValidator } from 'convex/server'
import { v } from 'convex/values'
import { internalMutation, internalQuery } from './_generated/server'

const authKind = v.union(v.literal('challenge'), v.literal('session'))
const authValue = v.object({ owner: v.string(), message: v.optional(v.string()), expires: v.number() })

export const authGet = internalQuery({
  args: { kind: authKind, key: v.string() },
  returns: v.union(authValue, v.null()),
  handler: async (ctx, { kind, key }) => {
    const row = await ctx.db.query('relayAuth').withIndex('by_kind_key', q => q.eq('kind', kind).eq('key', key)).unique()
    if (!row || row.expires <= Date.now()) return null
    const {owner, message, expires} = row
    return message === undefined ? {owner, expires} : {owner, message, expires}
  }
})

export const authSet = internalMutation({
  args: { kind: authKind, key: v.string(), value: authValue },
  returns: v.boolean(),
  handler: async (ctx, { kind, key, value }) => {
    const rows = await ctx.db.query('relayAuth').withIndex('by_owner_kind', q => q.eq('owner', value.owner).eq('kind', kind)).take(15)
    const now = Date.now()
    const active = rows.filter(row => row.expires > now).length
    if (active >= (kind === 'challenge' ? 10 : 12)) return false
    await ctx.db.insert('relayAuth', {kind, key, ...value})
    return true
  }
})

export const authDelete = internalMutation({
  args: { kind: authKind, key: v.string() },
  returns: v.boolean(),
  handler: async (ctx, {kind, key}) => {
    const row = await ctx.db.query('relayAuth').withIndex('by_kind_key', q => q.eq('kind', kind).eq('key', key)).unique()
    if (!row) return false
    await ctx.db.delete(row._id)
    return row.expires > Date.now()
  }
})

export const acquire = internalMutation({
  args: { owner: v.string(), token: v.string() },
  returns: v.boolean(),
  handler: async (ctx, {owner, token}) => {
    const now = Date.now()
    const existing = await ctx.db.query('relayLeases').withIndex('by_owner', q => q.eq('owner', owner)).unique()
    if (existing && existing.expires > now) return false
    const expires = now + 11 * 60_000
    if (existing) await ctx.db.patch(existing._id, {token, expires})
    else await ctx.db.insert('relayLeases', {owner, token, expires})
    return true
  }
})

export const release = internalMutation({
  args: { owner: v.string(), token: v.string() },
  returns: v.null(),
  handler: async (ctx, {owner, token}) => {
    const lease = await ctx.db.query('relayLeases').withIndex('by_owner', q => q.eq('owner', owner)).unique()
    if (lease?.token === token) await ctx.db.delete(lease._id)
    return null
  }
})

const file = v.union(v.literal('config'), v.literal('state'))
export const readFile = internalQuery({
  args: {owner: v.string(), file},
  returns: v.union(v.id('_storage'), v.null()),
  handler: async (ctx, {owner, file}) => {
    const row = await ctx.db.query('relayWallets').withIndex('by_owner', q => q.eq('owner', owner)).unique()
    return row?.[file] ?? null
  }
})

export const writeFile = internalMutation({
  args: {owner: v.string(), token: v.string(), file, blob: v.id('_storage'), active: v.optional(v.boolean())},
  returns: v.null(),
  handler: async (ctx, {owner, token, file, blob, active}) => {
    const lease = await ctx.db.query('relayLeases').withIndex('by_owner', q => q.eq('owner', owner)).unique()
    if (lease?.token !== token || lease.expires <= Date.now()) throw Error('Workspace write lease expired.')
    const wallet = await ctx.db.query('relayWallets').withIndex('by_owner', q => q.eq('owner', owner)).unique()
    if (wallet) {
      const previous = wallet[file]
      await ctx.db.patch(wallet._id, {[file]: blob, active: active ?? wallet.active})
      if (previous) await ctx.storage.delete(previous)
    } else await ctx.db.insert('relayWallets', {owner, active: active ?? false, [file]: blob})
    return null
  }
})

export const walletPage = internalQuery({
  args: {pagination: paginationOptsValidator},
  returns: v.object({owners: v.array(v.string()), done: v.boolean(), cursor: v.string()}),
  handler: async (ctx, {pagination}) => {
    const result = await ctx.db.query('relayWallets').withIndex('by_active', q => q.eq('active', true)).paginate(pagination)
    return {owners: result.page.map(row => row.owner), done: result.isDone, cursor: result.continueCursor}
  }
})

export const agentOwner = internalQuery({
  args: {digest: v.string()},
  returns: v.union(v.string(), v.null()),
  handler: async (ctx, {digest}) => {
    const row = await ctx.db.query('relayAgentKeys').withIndex('by_digest', q => q.eq('digest', digest)).unique()
    return row?.owner ?? null
  }
})

export const indexAgents = internalMutation({
  args: {owner: v.string(), token: v.string(), digests: v.array(v.string())},
  returns: v.null(),
  handler: async (ctx, {owner, token, digests}) => {
    const lease = await ctx.db.query('relayLeases').withIndex('by_owner', q => q.eq('owner', owner)).unique()
    if (lease?.token !== token || lease.expires <= Date.now()) throw Error('Workspace write lease expired.')
    const current = await ctx.db.query('relayAgentKeys').withIndex('by_owner', q => q.eq('owner', owner)).take(256)
    const pending = new Set(digests)
    for (const row of current) if (!pending.delete(row.digest)) await ctx.db.delete(row._id)
    for (const digest of pending) await ctx.db.insert('relayAgentKeys', {digest, owner})
    return null
  }
})

export const cleanSessions = internalMutation({
  args: {},
  returns: v.null(),
  handler: async ctx => {
    const expired = await ctx.db.query('relayAuth').withIndex('by_expires', q => q.lte('expires', Date.now())).take(250)
    for (const row of expired) await ctx.db.delete(row._id)
    return null
  }
})
