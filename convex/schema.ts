import { defineSchema, defineTable } from 'convex/server'
import { v } from 'convex/values'

export default defineSchema({
  relayWallets: defineTable({
    owner: v.string(),
    config: v.optional(v.id('_storage')),
    state: v.optional(v.id('_storage')),
    active: v.boolean()
  }).index('by_owner', ['owner']).index('by_active', ['active']),
  relayAuth: defineTable({
    kind: v.union(v.literal('challenge'), v.literal('session')),
    key: v.string(),
    owner: v.string(),
    message: v.optional(v.string()),
    expires: v.number()
  }).index('by_kind_key', ['kind', 'key']).index('by_expires', ['expires']).index('by_owner_kind', ['owner', 'kind']),
  relayLeases: defineTable({
    owner: v.string(),
    token: v.string(),
    expires: v.number()
  }).index('by_owner', ['owner']),
  relayAgentKeys: defineTable({
    digest: v.string(),
    owner: v.string()
  }).index('by_digest', ['digest']).index('by_owner', ['owner'])
})
