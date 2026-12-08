import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { getAddress, parseUnits } from 'viem';

export const unit = 1_000_000;
const day = () => new Date().toISOString().slice(0,10);
const time = () => new Date().toISOString();
const id = prefix => prefix + '-' + randomUUID();
const terminal = new Set(['Recovered','Blocked','Failed']);
const leaseDuration=86400000;
const digest=value=>createHash('sha256').update(value).digest('hex');
const alertTypes=new Set(['Provider unavailable','Payment confirmed','Recovery blocked','Recovery failed','Owner approval requested']);
const leaseActive = order => order.status==='Confirmed' && Date.now()<Date.parse(order.confirmedAt)+leaseDuration;
const names = ['Atlas Index','Beacon Search','Vector Archive'];

export async function makeEngine({file, mode='sandbox', chain, env=process.env, providerRequest, demo=false, allowOperatorChange=false, persistence}) {
  let state;
  if (persistence) {
    state=await persistence.read();
  } else {
    await mkdir(dirname(file),{recursive:true});
    try { state=JSON.parse(await readFile(file,'utf8')); } catch (error) {
      if (error.code !== 'ENOENT') throw error;
    }
  }
  const sandbox = mode === 'sandbox';
  const initialPolicy = {maxPayment:2*unit,dailyLimit:5*unit,minUptime:99,allow:['beacon','vector']};
  if (state && state.mode !== mode) throw Error('Use a separate workspace state file for Aevum and sandbox.');
  if (state && !sandbox && state.treasury !== chain.address) {
    throw Error('Workspace is bound to a different treasury. Use a new state file.');
  }
  const operatorChanged = state && !sandbox && state.operator !== chain.operator;
  if (operatorChanged && (!allowOperatorChange || state.incidents.some(incident=>!terminal.has(incident.status)))) {
    throw Error('Workspace is bound to a different operator or has an unresolved recovery.');
  }
  const configuredPayees = sandbox ? [null,null,null] :
    [null,getAddress(env.RELAY_FALLBACK_PAYEE),getAddress(env.RELAY_RESERVE_PAYEE)];
  if (state && !sandbox && state.providers.some((provider,index) => provider.payee !== configuredPayees[index])) {
    throw Error('Workspace is bound to different provider payees. Use a new state file.');
  }
  const fresh=()=>({
    mode, treasury:chain?.address,operator:chain?.operator,workspace:'Relay Labs',balance:sandbox?20*unit:0,
    paused:false,policy:initialPolicy,session:{revoked:false,expiresAt:Date.now()+86400000},external:null,
    agents:[{id:'research-agent',name:'Research Agent',description:'Infrastructure market research',route:'atlas',createdAt:time()}],
    providers:['atlas','beacon','vector'].map((key,index)=>({
      id:key,name:names[index],role:['Primary','Fallback','Reserve'][index],kind:'Data API',
      price:[0,1.25*unit,1.75*unit][index],payee:configuredPayees[index],
      disabled:false,samples:[]
    })),
    incidents:[],orders:[],tasks:[],events:[],ledger:[],approvals:[],agentKeys:[],workflows:[],readAlerts:[]
  });
  state ??=fresh();
  state.agentKeys ??= [];
  state.workflows ??= [];
  state.readAlerts ??= [];
  const save = async () => {
    if (persistence) return persistence.save(state);
    await writeFile(file+'.next',JSON.stringify(state,null,2),{mode:0o600});
    await rename(file+'.next',file);
  };
  const log = (type,detail,ref=null) => state.events.unshift({id:id('evt'),type,detail,ref,at:time()});
  if (!state.events.length) { log('Workspace created','Research Agent registered with Atlas Index as its primary route.'); await save(); }
  if (operatorChanged) {
    state.operator=chain.operator;
    state.external=null;
    state.session={revoked:false,expiresAt:0};
    log('Delegated operator rotated','The replacement operator requires a new on-chain session.');
    await save();
  }
  let queue = Promise.resolve();
  let retired = false;
  const serial = work => {
    const next = queue.then(()=>{
      if (retired) throw Error('The delegated operator changed. Retry this operation.');
      return work();
    });
    queue = next.catch(()=>{});
    return next;
  };
  const sampleUptime = provider => provider.samples.length ?
    100*provider.samples.filter(sample=>sample.ok).length/provider.samples.length : null;
  const check = async provider => {
    const started = performance.now();
    let ok = false;
    try { ok = (await providerRequest(provider.id,'health')).ok; } catch {}
    const sample = {ok,latency:Math.max(1,Math.round(performance.now()-started)),at:time()};
    const previous=provider.samples.at(-1);
    provider.samples = [...provider.samples.slice(-47),sample];
    if (previous && previous.ok!==ok) log(ok?'Provider available':'Provider unavailable',provider.name+' '+(ok?'passed its health probe.':'failed its health probe.'),provider.id);
    return sample;
  };
  function activeSession() {
    return state.paused === false && state.session.revoked === false &&
      (sandbox ? Date.now() < state.session.expiresAt : (state.external && !state.external.paused && !state.external.session.revoked &&
        Date.now() < state.external.session.expiresAt));
  }
  const available = () => sandbox ? state.balance : state.external?.balance ?? 0;
  const spent = () => state.orders.filter(order=>order.status==='Confirmed' && order.day===day()).reduce((sum,order)=>sum+order.amount,0);
  const reserved = () => state.orders.filter(order=>order.status==='Pending').reduce((sum,order)=>sum+order.amount,0);
  function evaluate(provider,amount,{approved=false,agentId}={}) {
    if (!activeSession()) return 'Spending session is paused, expired, revoked, or unavailable.';
    if (!provider || provider.id==='atlas') return 'A registered paid service is required.';
    if (!state.policy.allow.includes(provider.id) && !approved) return 'Provider requires owner approval.';
    if (!Number.isSafeInteger(amount) || amount < 1 || amount > state.policy.maxPayment) return 'Amount exceeds the per-payment cap or is invalid.';
    const external=state.external?.session;
    if (external && amount > external.perPayment) return 'The Aevum per-payment cap would be exceeded.';
    const dailyUsed = Math.max(spent(), state.external?.daySpend ?? 0);
    if (dailyUsed+reserved()+amount > Math.min(state.policy.dailyLimit,external?.dailyLimit ?? Infinity)) return 'The daily spending cap would be exceeded.';
    if (external && external.totalSpent+reserved()+amount > external.totalLimit) return 'The Aevum session spending cap would be exceeded.';
    const cap=state.agents.find(agent=>agent.id===agentId)?.dailyLimit;
    const agentSpend=state.orders.filter(order=>order.agent===agentId && (order.status==='Pending' || (order.status==='Confirmed' && order.day===day()))).reduce((sum,order)=>sum+order.amount,0);
    if (cap!=null && agentSpend+amount>cap) return 'The agent’s daily budget would be exceeded.';
    if (reserved()+amount > available()) return 'The treasury has insufficient available funds.';
    return null;
  }
  function stage(incident,label,detail) {
    incident.steps.push({label,detail,at:time()});
    log(label,detail,incident.id);
  }
  const stop = async (incident,task,status,reason) => {
    incident.status=status;
    incident.endedAt=time();
    task.status=status;
    stage(incident,status==='Blocked'?'Recovery blocked':'Recovery failed',reason);
    await save();
  };
  async function deliver(incident,task,provider,order) {
    let response;
    const request = () => providerRequest(provider.id,'task',{ref:order?.id,text:task.input}).catch(()=>null);
    response=await request();
    if (!response || response.status>=500) response=await request();
    if (!response?.ok || typeof response.body?.result !== 'object' || response.body.result?.provider!==provider.name || response.body.result?.query!==task.input) {
      return stop(incident,task,'Failed','Provider delivery could not be verified. Settlement evidence remains attached to the order.');
    }
    task.result=response.body.result;
    task.finishedAt=time();
    task.status='Completed';
    const agent = state.agents.find(item=>item.id===task.agent);
    agent.route=provider.id;
    incident.status='Recovered';
    incident.endedAt=time();
    incident.duration=Date.parse(incident.endedAt)-Date.parse(incident.at);
    stage(incident,'Workload resumed',provider.name+' verified access and completed the interrupted data request.');
    await save();
  }
  async function settle(incident,task,order) {
    const provider=state.providers.find(item=>item.id===order.provider);
    if (order.status==='Confirmed') return deliver(incident,task,provider,order);
    if (sandbox) {
      if (!activeSession()) {
        order.status='Failed';
        return stop(incident,task,'Blocked','Authorization ended before settlement.');
      }
      state.balance-=order.amount;
    } else {
      if (!order.signed) {
        if (!activeSession()) {
          order.status='Failed';
          return stop(incident,task,'Blocked','Authorization ended before settlement.');
        }
        try { Object.assign(order,await chain.sign(order)); }
        catch (error) {
          if (order.signed) throw error;
          order.status='Failed';
          return stop(incident,task,'Failed','Aevum could not authorize this transfer. Check the on-chain session, allowlist, limits and tQDAY balance.');
        }
      }
      await save();
      let receipt;
      try { receipt = await chain.submit(order); } catch {
        order.message='Awaiting a matching settlement event from the RPC.';
        await save();
        return;
      }
      if (!receipt) {
        order.message='Waiting for Aevum confirmation.';
        await save();
        return;
      }
      delete order.message;
      if (!receipt.success) {
        order.status='Failed';
        return stop(incident,task,'Failed','Aevum reverted the transfer. Check the pending payment hash for details.');
      }
      order.explorer=receipt.explorer;
      order.block=receipt.block;
      try { state.external=await chain.status(); } catch { state.external=null; }
    }
    order.status='Confirmed';
    order.confirmedAt=time();
    state.ledger.unshift({id:id('led'),at:time(),type:'Provider purchase',amount:-order.amount,ref:order.id,task:task.id});
    stage(incident,'Payment confirmed',sandbox?'Sandbox balance debited.':'Aevum receipt and provider transfer verified.');
    await save();
    return deliver(incident,task,provider,order);
  }
  async function select(incident,task,approvedProvider) {
    const all = state.providers.filter(provider=>provider.id!==incident.from && provider.price>0);
    const choices = await Promise.all(all.map(async provider=>{
      const sample=await check(provider);
      let reason=!sample.ok?'Health check failed.':null;
      if (!reason && sampleUptime(provider)<state.policy.minUptime) reason='Measured uptime is below the policy floor.';
      if (!reason && !sandbox) {
        try {
          if (!await chain.isAllowed(provider.payee)) reason='The Aevum contract does not allow this recipient.';
        } catch { reason='The Aevum recipient permission could not be verified.'; }
      }
      if (!reason) reason=evaluate(provider,provider.price,{approved:provider.id===approvedProvider,agentId:task.agent});
      return {id:provider.id,name:provider.name,amount:provider.price,latency:sample.latency,reason};
    }));
    choices.sort((a,b)=>a.amount-b.amount || a.latency-b.latency);
    incident.choices=choices;
    const best=choices.find(choice=>!choice.reason && (!approvedProvider || choice.id===approvedProvider));
    if (!best) {
      const candidate=choices.find(choice=>choice.reason==='Provider requires owner approval.');
      if (candidate && !approvedProvider) {
        const approval={id:id('approval'),incident:incident.id,provider:candidate.id,amount:candidate.amount,status:'Pending',at:time()};
        state.approvals.unshift(approval);
        incident.status='Approval required';
        task.status='Waiting for approval';
        stage(incident,'Owner approval requested',candidate.name+' is outside the workspace allowlist.');
        return save();
      }
      return stop(incident,task,'Blocked',choices.map(choice=>choice.name+': '+choice.reason).join(' ') || 'No compatible replacement is available.');
    }
    const provider=state.providers.find(item=>item.id===best.id);
    const quote=await providerRequest(provider.id,'quote').catch(()=>null);
    if (quote?.status!==402 || quote.body?.price!==provider.price || quote.body?.payee!==provider.payee) {
      return stop(incident,task,'Failed','Provider payment terms did not match the approved quote.');
    }
    incident.to=provider.id;
    incident.status='Settling';
    stage(incident,'Replacement selected',provider.name+' offered the lowest eligible price.');
    const order={id:id('pay'),incident:incident.id,task:task.id,agent:task.agent,provider:provider.id,payee:provider.payee,
      status:'Pending',amount:provider.price,at:time(),day:day(),mode};
    state.orders.unshift(order);
    stage(incident,'Budget reserved',(order.amount/unit).toFixed(2)+' tUSD8 reserved for this request.');
    await save();
    await settle(incident,task,order);
  }
  async function reconcile() {
    if (!sandbox) {
      try { state.external=await chain.status(); }
      catch { state.external=null; }
    }
    const settling=state.incidents.find(item=>item.status==='Settling');
    if (settling) {
      const order=state.orders.find(item=>item.incident===settling.id);
      const task=state.tasks.find(item=>item.id===settling.task);
      await settle(settling,task,order);
    }
    const detected=state.incidents.find(item=>item.status==='Detected');
    if (detected) await select(detected,state.tasks.find(item=>item.id===detected.task),detected.approvedProvider);
  }
  function snapshot() {
    const {orders,agentKeys,readAlerts,...visible}=state;
    return {...visible,agentKeys:agentKeys.map(({digest,...key})=>key),
      alerts:state.events.filter(event=>alertTypes.has(event.type)).map(event=>({...event,read:readAlerts.includes(event.id)})),balance:available(),spent:Math.max(spent(),state.external?.daySpend??0),reserved:reserved(),sessionActive:activeSession(),
      orders:orders.map(({signed,...order})=>({...order,leaseExpiresAt:order.confirmedAt?new Date(Date.parse(order.confirmedAt)+leaseDuration).toISOString():null,leaseActive:leaseActive(order)})),providers:state.providers.map(provider=>({...provider,uptime:sampleUptime(provider)}))};
  }
  function amount(value) {
    const input=String(value ?? '');
    if (!/^\d{1,10}(\.\d{1,6})?$/.test(input)) throw Error('Enter a positive amount with up to six decimals.');
    const parsed=Number(parseUnits(input,6));
    if (parsed<=0 || parsed>1e9*unit) throw Error('Enter an amount between 0.000001 and 1,000,000,000.');
    return parsed;
  }
  async function run(body, outage=false) {
    const agent=state.agents.find(item=>item.id===body.agent);
    if (!agent) throw Error('Select a registered agent.');
    const input=String(body.input||'Infrastructure pricing and reliability').trim().slice(0,300);
    if (!input) throw Error('Enter a task query.');
    if (body.requestKey!=null && (typeof body.requestKey!=='string' || !/^[a-zA-Z0-9:_-]{1,96}$/.test(body.requestKey))) throw Error('Use a request key with 1–96 letters, numbers, underscores, hyphens or colons.');
    const existing=state.tasks.find(task=>body.requestKey && task.agent===agent.id && task.requestKey===body.requestKey);
    if (existing) {
      if (existing.input!==input || Boolean(existing.outage)!==outage) throw Error('That request key was used for another workload.');
      return {task:existing.id,incident:state.incidents.find(incident=>incident.task===existing.id)?.id};
    }
    if (agent.suspended) throw Error('Resume this agent before starting a new workload.');
    if (state.incidents.some(item=>!terminal.has(item.status))) throw Error('Resolve the open recovery before starting another workload.');
    if (outage) {
      agent.route='atlas';
      state.providers[0].disabled=true;
      await check(state.providers[0]);
      log('Outage injected','Atlas Index is returning HTTP 503 in the chaos lab.');
    }
    const provider=state.providers.find(item=>item.id===agent.route);
    const task={id:id('task'),agent:agent.id,input,status:'Running',at:time(),requestKey:body.requestKey||null,outage};
    state.tasks.unshift(task);
    const activeOrder=state.orders.find(order=>order.agent===agent.id && order.provider===provider.id && leaseActive(order));
    let response;
    try { response=await providerRequest(provider.id,'task',{ref:activeOrder?.id,text:task.input}); } catch {}
    if (response?.ok) {
      Object.assign(task,{status:'Completed',result:response.body.result,finishedAt:time()});
      log('Workload completed',provider.name+' completed '+agent.name+'’s request.',task.id);
      return {task:task.id};
    }
    const incident={id:id('inc'),agent:agent.id,task:task.id,from:provider.id,status:'Detected',at:time(),steps:[],choices:[]};
    state.incidents.unshift(incident);
    stage(incident,'Failure detected',provider.name+' returned '+(response?.status?'HTTP '+response.status:'no response')+'.');
    await save();
    await select(incident,task);
    return {task:task.id,incident:incident.id};
  }
  async function executeWorkflow(workflow,requestKey) {
    const result=await run({agent:workflow.agent,input:workflow.input,requestKey});
    workflow.lastTask=result.task;
    workflow.lastAt=time();
    workflow.nextAt=workflow.enabled?Date.now()+workflow.interval*60000:null;
    log('Workflow executed',workflow.name+' ran the configured agent task.',workflow.id);
    await save();
    return result;
  }
  async function scheduledWorkflow() {
    if (state.incidents.some(incident=>!terminal.has(incident.status))) return;
    const workflow=state.workflows.filter(item=>item.enabled && item.nextAt<=Date.now() && !state.agents.find(agent=>agent.id===item.agent)?.suspended).sort((a,b)=>a.nextAt-b.nextAt)[0];
    if (workflow) await executeWorkflow(workflow,workflow.id+':'+workflow.nextAt);
  }
  async function action(kind,body) {
    let result={};
    switch(kind) {
      case 'workspace': {
        const name=String(body.name||'').trim().slice(0,60);
        if (!name || !['Personal','Business'].includes(body.type)) throw Error('Enter a workspace name and select a workspace type.');
        state.workspace=name;
        state.workspaceType=body.type;
        state.workload=String(body.workload||'').trim().slice(0,120);
        log('Workspace configured',name+' is ready for agent setup.');
        break;
      }
      case 'demo-reset': {
        if (!demo) throw Error('Reset is available only for the separate demo workspace.');
        state=fresh();
        log('Demo reset','Isolated sandbox restored.');
        await Promise.all(state.providers.map(check));
        break;
      }
      case 'run': result=await run(body); break;
      case 'chaos': result=await run(body,true); break;
      case 'probe': await Promise.all(state.providers.map(check)); break;
      case 'restore':
        for (const provider of state.providers) provider.disabled=false;
        for (const agent of state.agents) agent.route='atlas';
        await Promise.all(state.providers.map(check));
        log('Providers restored','All demonstration endpoints accept requests again.'); break;
      case 'provider':
        if (!state.providers.some(provider=>provider.id===body.id)) throw Error('Unknown provider.');
        state.providers.find(provider=>provider.id===body.id).disabled=!!body.disabled;
        await check(state.providers.find(provider=>provider.id===body.id)); break;
      case 'register': {
        const name=String(body.name||'').trim().slice(0,50);
        if (!name) throw Error('Enter an agent name.');
        if (state.agents.some(item=>item.name.toLowerCase()===name.toLowerCase())) throw Error('An agent already has that name.');
        const agent={id:id('agent'),name,description:String(body.description||'').trim().slice(0,120),route:'atlas',createdAt:time()};
        state.agents.push(agent);
        log('Agent registered',name+' registered.',agent.id);
        break;
      }
      case 'agent-status': {
        const agent=state.agents.find(agent=>agent.id===body.id);
        if (!agent) throw Error('Unknown agent.');
        agent.suspended=body.suspended===true;
        log(agent.suspended?'Agent paused':'Agent resumed',agent.name,agent.id);
        break;
      }
      case 'agent-budget': {
        const agent=state.agents.find(item=>item.id===body.id);
        if (!agent) throw Error('Unknown agent.');
        agent.dailyLimit=body.amount===''?null:amount(body.amount);
        log('Agent budget updated',agent.name+' spending allocation changed.',agent.id);
        break;
      }
      case 'agent-key': {
        const agent=state.agents.find(agent=>agent.id===body.agent);
        const name=String(body.name||'').trim().slice(0,60);
        if (!agent || !name) throw Error('Select an agent and enter a key name.');
        const secret='relay_'+randomBytes(32).toString('base64url');
        const key={id:id('key'),agent:agent.id,name,digest:digest(secret),at:time(),revoked:false};
        state.agentKeys.push(key);
        log('Agent key issued',name+' can run workloads for '+agent.name+'.',key.id);
        result={secret};
        break;
      }
      case 'revoke-key': {
        const key=state.agentKeys.find(key=>key.id===body.id);
        if (!key || key.revoked) throw Error('This key is unavailable.');
        key.revoked=true;
        log('Agent key revoked',key.name+' lost workload access.',key.id);
        break;
      }
      case 'workflow': {
        const name=String(body.name||'').trim().slice(0,60);
        const input=String(body.input||'').trim().slice(0,300);
        const interval=Number(body.interval);
        if (!name || !input || !state.agents.some(agent=>agent.id===body.agent) || !Number.isInteger(interval) || interval<1 || interval>1440) {
          throw Error('Provide a workflow name, agent, query and interval of 1–1440 minutes.');
        }
        const workflow={id:id('workflow'),name,input,interval,agent:body.agent,enabled:false,nextAt:null,lastAt:null,lastTask:null};
        state.workflows.push(workflow);
        log('Workflow created',workflow.name+' is ready to run.',workflow.id);
        break;
      }
      case 'schedule': {
        const workflow=state.workflows.find(workflow=>workflow.id===body.id);
        if (!workflow) throw Error('Unknown workflow.');
        workflow.enabled=body.enabled===true;
        workflow.nextAt=workflow.enabled?Date.now()+workflow.interval*60000:null;
        log(workflow.enabled?'Schedule enabled':'Schedule paused',workflow.name,workflow.id);
        break;
      }
      case 'workflow-run': {
        const workflow=state.workflows.find(workflow=>workflow.id===body.id);
        if (!workflow) throw Error('Unknown workflow.');
        result=await executeWorkflow(workflow,workflow.id+':'+randomUUID());
        break;
      }
      case 'ack-incident': {
        const incident=state.incidents.find(incident=>incident.id===body.id);
        if (!incident) throw Error('This incident is unavailable.');
        if (!incident.acknowledgedAt) {
          incident.acknowledgedAt=time();
          log('Incident acknowledged','Workspace operator reviewed the incident.',incident.id);
        }
        break;
      }
      case 'read-alerts':
        state.readAlerts=state.events.filter(event=>alertTypes.has(event.type)).map(event=>event.id);
        break;
      case 'policy': {
        const maxPayment=amount(body.maxPayment), dailyLimit=amount(body.dailyLimit), minUptime=Number(body.minUptime);
        if (maxPayment>dailyLimit || !Number.isFinite(minUptime) || minUptime<0 || minUptime>100) throw Error('Review the caps and uptime floor.');
        const allow=['beacon','vector'].filter(key=>Array.isArray(body.allow)&&body.allow.includes(key));
        state.policy={maxPayment,dailyLimit,minUptime,allow};
        log('Policy updated','Spending caps, uptime floor and approved providers updated.');
        break;
      }
      case 'pause': state.paused=!!body.value;log(state.paused?'Spending paused':'Spending resumed','Workspace spending permission changed.');break;
      case 'revoke': state.session.revoked=true;log('Session revoked','New delegated payments are blocked.');break;
      case 'issue':
        if (!sandbox) throw Error('Authorize a fresh operator on Aevum and configure the service with its key.');
        state.session={revoked:false,expiresAt:Date.now()+86400000};
        log('Session issued','A new 24-hour sandbox session is active.');break;
      case 'deposit':
      case 'withdraw': {
        if (!sandbox) throw Error('Use the Aevum contract owner commands to move testnet funds.');
        const change=amount(body.amount)*(kind==='deposit'?1:-1);
        if (state.balance+change<reserved()) throw Error('Insufficient available balance.');
        state.balance+=change;
        state.ledger.unshift({id:id('led'),at:time(),type:kind==='deposit'?'Sandbox deposit':'Sandbox withdrawal',amount:change});
        log(kind==='deposit'?'Treasury funded':'Withdrawal recorded','Sandbox treasury balance changed.');
        break;
      }
      case 'decision': {
        const approval=state.approvals.find(item=>item.id===body.id && item.status==='Pending');
        if (!approval) throw Error('This request is no longer pending.');
        const incident=state.incidents.find(item=>item.id===approval.incident);
        const task=state.tasks.find(item=>item.id===incident.task);
        if (body.allow===true) {
          approval.status='Approved';
          incident.status='Detected';
          incident.approvedProvider=approval.provider;
          stage(incident,'Owner approved purchase','The approval applies to this incident only.');
          await save();
          await select(incident,task,approval.provider);
        } else {
          approval.status='Denied';
          await stop(incident,task,'Blocked','The owner denied access to the requested provider.');
        }
        break;
      }
      case 'simulate': {
        const provider=state.providers.find(item=>item.id===body.provider);
        const reason=evaluate(provider,amount(body.amount),{agentId:body.agent});
        log(reason?'Policy rejected request':'Policy approved simulation',reason||'Request fits the workspace policy.');
        result={allowed:!reason,reason};
        break;
      }
      default: throw Error('Unknown operation.');
    }
    await save();
    return {state:snapshot(),result};
  }
  return {
    snapshot,
    agentDigests() {return state.agentKeys.filter(item=>!item.revoked).map(item=>item.digest);},
    authenticateAgent(secret) {
      if (!/^relay_[A-Za-z0-9_-]{43}$/.test(secret)) return null;
      const fingerprint=digest(secret);
      return state.agentKeys.find(key=>!key.revoked && key.digest===fingerprint)?.agent??null;
    },
    runAgent(agent,body,secret) {
      return serial(async()=>{
        if (this.authenticateAgent(secret)!==agent) throw Error('This agent credential is no longer valid.');
        const {task,incident}=await run({...body,agent});
        await save();
        return {task:state.tasks.find(item=>item.id===task),incident};
      });
    },
    getTask(agent,id) {return state.tasks.find(item=>item.agent===agent&&item.id===id);},
    provider(id) {return state.providers.find(item=>item.id===id);},
    entitlement(ref,provider) {
      return state.orders.some(item=>item.id===ref && item.provider===provider && leaseActive(item));
    },
    action:(kind,body)=>serial(()=>action(kind,body)),
    replaceOperator:(change)=>serial(async()=>{
      if (state.incidents.some(incident=>!terminal.has(incident.status))) {
        throw Error('Resolve the open recovery before replacing the operator.');
      }
      await change();
      retired=true;
    }),
    tick:(probe=false)=>serial(async()=>{
      await reconcile();
      await scheduledWorkflow();
      if (probe) { await Promise.all(state.providers.map(check)); await save(); }
    })
  };
}
