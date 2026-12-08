import { v } from 'convex/values'
import { internalAction } from './_generated/server'
import { internal } from './_generated/api'

export const dispatch = internalAction({
  args:{cursor:v.optional(v.string())},
  returns:v.null(),
  handler:async (ctx,{cursor})=>{
    const result = await ctx.runQuery(internal.storage.walletPage,{pagination:{cursor:cursor??null,numItems:25}})
    await Promise.all(result.owners.map((owner,index)=>ctx.scheduler.runAfter(index*300,internal.relay.reconcile,{owner})))
    if (!result.done) await ctx.scheduler.runAfter(0,internal.schedule.dispatch,{cursor:result.cursor})
    return null
  }
})
