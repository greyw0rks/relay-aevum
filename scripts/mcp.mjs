import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { z } from 'zod';
import { connectRelay } from '../sdk/relay.mjs';

const apiKey=process.env.RELAY_AGENT_KEY;
if (!apiKey) throw Error('Set RELAY_AGENT_KEY to a scoped Relay agent credential.');
const relay=connectRelay({url:process.env.RELAY_URL,apiKey});
const server=new McpServer({name:'relay-agent',version:'0.1.0'});
async function response(run) {
  try { return {content:[{type:'text',text:JSON.stringify(await run())}]}; }
  catch (error) { return {isError:true,content:[{type:'text',text:error.message}]}; }
}
server.registerTool('relay_run_task',{
  description:'Run a data workload for this Relay agent. Recovery can spend testnet funds within the workspace policy. Reuse the request key on retries.',
  inputSchema:{input:z.string().min(1).max(300),requestKey:z.string().regex(/^[a-zA-Z0-9:_-]{1,96}$/)},
  annotations:{idempotentHint:true,openWorldHint:true}
},body=>response(()=>relay.run(body)));
server.registerTool('relay_get_task',{
  description:'Get a Relay task that belongs to this agent.',
  inputSchema:{id:z.string().regex(/^task-[a-z0-9-]+$/)},
  annotations:{readOnlyHint:true}
},({id})=>response(()=>relay.task(id)));
await server.connect(new StdioServerTransport());
