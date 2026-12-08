import { cronJobs } from 'convex/server'
import { internal } from './_generated/api'

const cron = cronJobs()
cron.interval('Reconcile Aevum payments and workflow schedules',{minutes:1},internal.schedule.dispatch,{})
cron.interval('Clean expired wallet sessions',{minutes:5},internal.storage.cleanSessions,{})
export default cron
