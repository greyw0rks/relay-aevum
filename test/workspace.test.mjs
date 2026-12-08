import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { serve } from '../src/server.mjs';

const headers={'Content-Type':'application/json','X-Relay-Client':'operations'};
const task=(requestKey,input='Infrastructure reliability')=>({agent:'research-agent',input,requestKey});
async function fixture(t,options={}) {
  const dir=await mkdtemp(join(tmpdir(),'relay-test-'));
  const env={RELAY_PORT:'0',RELAY_DATA:join(dir,'workspace.json'),...options};
  let running=await serve(env);
  async function stop(){
    if(running.server.listening){const stopped=once(running.server,'close');running.server.close();await stopped;}
  }
  t.after(async()=>{await stop();await rm(dir,{force:true,recursive:true});});
  return {
    get origin(){return running.origin;},
    restart:async()=>{await stop();running=await serve(env);},
    get:(path,options)=>fetch(running.origin+path,options),
    async post(action,body={},status=200){
      const response=await this.get('/api/actions/'+action,{method:'POST',headers,body:JSON.stringify(body)});
      assert.equal(response.status,status);
      return response.json();
    }
  };
}
test('recovers the same data task once, verifies the paid endpoint, and persists ordering across a restart',async t=>{
  const relay=await fixture(t);
  const unpaid=await relay.get('/service/beacon/task?q=Infrastructure');
  assert.equal(unpaid.status,402);
  const before=await relay.post('run',task('primary'));
  assert.equal(before.state.tasks[0].result.provider,'Atlas Index');
  const request=task('recovery');
  const [recovery,duplicate]=await Promise.all([relay.post('chaos',request),relay.post('chaos',request)]);
  const {state,result}=recovery;
  assert.deepEqual(duplicate.result,result);
  assert.equal(state.incidents[0].status,'Recovered');
  assert.equal(state.tasks[0].result.provider,'Beacon Search');
  assert.equal(state.orders.length,1);
  assert.equal(state.balance,18_750_000);
  assert.equal(state.reserved,0);
  const paid=await relay.get('/service/beacon/task?q=Infrastructure',{headers:{'Relay-Receipt':state.orders[0].id}});
  assert.equal(paid.status,200);
  assert.equal((await relay.get('/service/vector/task?q=Infrastructure',{headers:{'Relay-Receipt':state.orders[0].id}})).status,402);
  await relay.restart();
  const replay=await relay.post('chaos',request);
  assert.deepEqual(replay.result,result);
  assert.equal(replay.state.orders.length,1);
  assert.equal(replay.state.balance,18_750_000);
  await relay.post('chaos',task('recovery','Different request'),400);
});
test('enforces paused, revoked, and daily-cap decisions without spending',async t=>{
  const relay=await fixture(t);
  await relay.post('policy',{maxPayment:'1.25',dailyLimit:'1.25',minUptime:99,allow:['beacon','vector']});
  await relay.post('chaos',task('one'));
  const next=await relay.post('chaos',task('two'));
  assert.equal(next.state.incidents[0].status,'Blocked');
  assert.equal(next.state.orders.length,1);
  assert.equal((await relay.post('simulate',{provider:'beacon',amount:'1.000001'})).result.allowed,false);
  await relay.post('policy',{maxPayment:'2',dailyLimit:'5',minUptime:99,allow:['beacon','vector']});
  await relay.post('pause',{value:true});
  assert.equal((await relay.post('chaos',task('paused'))).state.incidents[0].status,'Blocked');
  await relay.post('pause',{value:false});
  await relay.post('revoke');
  assert.equal((await relay.post('chaos',task('revoked'))).state.orders.length,1);
  await relay.post('issue');
  assert.equal((await relay.post('chaos',task('reissued'))).state.incidents[0].status,'Recovered');
});
test('requires and consumes an incident-specific approval',async t=>{
  const relay=await fixture(t);
  await relay.post('policy',{maxPayment:2,dailyLimit:5,minUptime:99,allow:[]});
  const started=await relay.post('chaos',task('needs-approval'));
  assert.equal(started.state.orders.length,0);
  assert.equal(started.state.incidents[0].status,'Approval required');
  const id=started.state.approvals[0].id;
  const approved=await relay.post('decision',{id,allow:true});
  assert.equal(approved.state.incidents[0].status,'Recovered');
  assert.equal(approved.state.orders.length,1);
  assert.equal(approved.state.policy.allow.length,0);
  await relay.post('decision',{id,allow:true},400);
});
test('requires a workspace password where configured and blocks headerless writes',async t=>{
  const relay=await fixture(t,{RELAY_PASSWORD:'relay-test-password-only'});
  assert.equal((await relay.get('/api/state')).status,401);
  const authorization='Basic '+Buffer.from('relay:relay-test-password-only').toString('base64');
  assert.equal((await relay.get('/api/state',{headers:{authorization}})).status,200);
  assert.equal((await relay.get('/api/actions/deposit',{method:'POST',headers:{authorization},body:'{"amount":5}'})).status,403);
});

test('skips an unavailable fallback and attributes the reserve purchase to the original task',async t=>{
  const relay=await fixture(t);
  await relay.post('provider',{id:'beacon',disabled:true});
  const {state}=await relay.post('chaos',task('reserve'));
  const incident=state.incidents[0],order=state.orders[0];
  assert.equal(incident.status,'Recovered');
  assert.equal(order.provider,'vector');
  assert.equal(order.task,incident.task);
  assert.equal(state.tasks[0].result.query,'Infrastructure reliability');
  assert.equal(state.balance,18_250_000);
  assert.equal(order.leaseActive,true);
  assert.equal(incident.choices.find(c=>c.id==='beacon').reason,'Health check failed.');
});


test('agent credentials are scoped to their agent and are revocable',async t=>{
  const relay=await fixture(t);
  const primary=await relay.post('run',task('owner-task'));
  const registered=await relay.post('register',{name:'Second Agent'});
  const agent=registered.state.agents[1].id;
  const issued=await relay.post('agent-key',{agent,name:'Client key'});
  const secret=issued.result.secret,key=issued.state.agentKeys[0];
  assert.match(secret,/^relay_[A-Za-z0-9_-]{43}$/);
  assert.equal(key.digest,undefined);
  const headers={Authorization:'Bearer '+secret,'Content-Type':'application/json'};
  assert.equal((await relay.get('/api/state',{headers})).status,403);
  assert.equal((await relay.get('/api/agent/tasks/'+primary.result.task,{headers})).status,404);
  const response=await relay.get('/api/agent/run',{headers,method:'POST',body:JSON.stringify({agent:'research-agent',input:'Dataset freshness',requestKey:'scoped'})});
  assert.equal(response.status,200);
  const outcome=await response.json();
  assert.equal(outcome.task.agent,agent);
  assert.equal((await relay.get('/api/agent/tasks/'+outcome.task.id,{headers})).status,200);
  const {Client}=await import('@modelcontextprotocol/sdk/client/index.js');
  const {StdioClientTransport}=await import('@modelcontextprotocol/sdk/client/stdio.js');
  const client=new Client({name:'relay-verification',version:'0.1.0'});
  try {
    await client.connect(new StdioClientTransport({command:process.execPath,args:['scripts/mcp.mjs'],
      env:{RELAY_URL:relay.origin,RELAY_AGENT_KEY:secret}}));
    const list=await client.listTools();
    assert.deepEqual(list.tools.map(tool=>tool.name),['relay_run_task','relay_get_task']);
    const mcp=await client.callTool({name:'relay_get_task',arguments:{id:outcome.task.id}});
    assert.notEqual(mcp.isError,true);
    assert.equal(JSON.parse(mcp.content[0].text).task.agent,agent);
  } finally { await client.close(); }
  await relay.post('revoke-key',{id:key.id});
  assert.equal((await relay.get('/api/agent/tasks/'+outcome.task.id,{headers})).status,401);
});
test('supports workflow execution, schedules, and agent budgets',async t=>{
  const relay=await fixture(t);
  const workflow=(await relay.post('workflow',{name:'Status check',agent:'research-agent',input:'Dataset freshness',interval:3})).state.workflows[0];
  assert.equal(workflow.enabled,false);
  const executed=await relay.post('workflow-run',{id:workflow.id});
  assert.equal(executed.state.workflows[0].lastTask,executed.result.task);
  assert.equal(executed.state.tasks[0].status,'Completed');
  const scheduled=await relay.post('schedule',{id:workflow.id,enabled:true});
  assert.equal(scheduled.state.workflows[0].enabled,true);
  await relay.restart();
  const response=await relay.get('/api/state');
  assert.equal((await response.json()).workflows[0].nextAt,scheduled.state.workflows[0].nextAt);
  await relay.post('agent-budget',{id:'research-agent',amount:'1'});
  const blocked=await relay.post('chaos',task('individual-cap'));
  assert.equal(blocked.state.incidents[0].status,'Blocked');
  assert.match(blocked.state.incidents[0].choices[0].reason,/agent’s daily budget/);
});






test('isolates the guided demo and serves deep UI links',async t=>{
  const relay=await fixture(t);
  const demo=async (kind,value={})=>{
    const response=await relay.get('/api/demo/actions/'+kind,{method:'POST',headers,body:JSON.stringify(value)});
    assert.equal(response.status,200);
    return response.json();
  };
  for(const route of ['/', '/app', '/demo', '/demo/', '/onboarding', '/app/agents/research-agent', '/docs', '/status']){
    const response=await relay.get(route);
    assert.equal(response.status,200);
    assert.match(await response.text(),/src="\/entry\.js"/);
  }
  await relay.post('workspace',{name:'Operations',type:'Business',workload:'Reliability checks'});
  await relay.post('agent-status',{id:'research-agent',suspended:true});
  await relay.post('run',task('paused-agent'),400);
  const result=await demo('chaos',task('isolated-recovery'));
  assert.equal(result.state.incidents[0].status,'Recovered');
  const main=await (await relay.get('/api/state')).json();
  assert.equal(main.balance,20_000_000);
  assert.equal(main.workspace,'Operations');
  assert.equal(main.orders.length,0);
  const preview=await (await relay.get('/api/demo/preview')).json();
  assert.equal(preview.route,'beacon');
  assert.equal(preview.recentOrders[0].amount,1_250_000);
  assert.equal(preview.tasks,undefined);
  assert.equal((await demo('demo-reset')).state.orders.length,0);
  await relay.post('demo-reset',{},400);
});
