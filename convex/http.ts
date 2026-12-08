import { httpRouter } from 'convex/server'
import { httpAction } from './_generated/server'
import { internal } from './_generated/api'

const http = httpRouter()
const route = httpAction(async (ctx, request) => {
  const path = new URL(request.url).pathname
  const method = request.method === 'POST' ? 'POST' as const : 'GET' as const
  const headers: Record<string,string> = {}
  for (const key of ['origin','authorization','cookie','content-type','x-relay-client']) {
    const value = request.headers.get(key)
    if (value) headers[key === 'content-type' ? 'contentType' : key === 'x-relay-client' ? 'relayClient' : key] = value
  }
  const chunks: Uint8Array[] = []
  let size = 0
  if (request.body && method === 'POST') {
    const reader = request.body.getReader()
    for (;;) {
      const {done,value} = await reader.read()
      if (done) break
      size += value.length
      if (size > 8192) {
        await reader.cancel()
        return new Response(JSON.stringify({error:'Request body exceeds 8 KB.'}),{status:413,headers:{'Content-Type':'application/json'}})
      }
      chunks.push(value)
    }
  }
  const bytes = new Uint8Array(size)
  let offset = 0
  for (const chunk of chunks) { bytes.set(chunk,offset); offset += chunk.length }
  const result = await ctx.runAction(internal.relay.route,{path,method,headers,body:new TextDecoder().decode(bytes)})
  const responseHeaders = new Headers({'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store','X-Content-Type-Options':'nosniff'})
  if (result.cookie) responseHeaders.set('Set-Cookie',result.cookie)
  return new Response(result.body,{status:result.status,headers:responseHeaders})
})
for (const pathPrefix of ['/api/wallet/','/api/agent/']) {
  http.route({pathPrefix,method:'GET',handler:route})
  http.route({pathPrefix,method:'POST',handler:route})
}
export default http
