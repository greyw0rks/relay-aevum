import { createServer } from 'node:http';
import { timingSafeEqual } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { makeEngine } from './engine.mjs';
import { providerReply } from './provider-catalog.mjs';
import { createAevum } from './chain.mjs';
import { createWalletWorkspaces } from './wallet-workspaces.mjs';

const root = fileURLToPath(new URL('../',import.meta.url));
const html=['public/index.html','text/html; charset=utf-8'];
const media = new Map([
  ...['entry','app','landing','topology','console-view','execution','wallet'].map(name=>['/'+name+'.js',['public/'+name+'.js','text/javascript; charset=utf-8']]),
  ...['styles','console','marketing','operations'].map(name=>['/'+name+'.css',['public/'+name+'.css','text/css; charset=utf-8']]),
  ...['plus-jakarta-sans','jetbrains-mono'].map(name=>['/'+name+'.woff2',['public/'+name+'.woff2','font/woff2']]),
  ['/relay.svg',['public/relay.svg','image/svg+xml']],
  ['/openapi.yaml',['openapi.yaml','text/yaml; charset=utf-8']]
]);
const pages=/^\/(?:app(?:\/[a-z0-9-]+){0,3}|login|onboarding|demo|docs|status|wallet)?\/?$/;
const demoActions=new Set(['chaos','run','simulate','revoke','issue','restore','probe','provider','demo-reset']);
function json(res,status,value) {
  res.writeHead(status,{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store'});
  res.end(JSON.stringify(value));
}
async function body(req) {
  let size=0;
  const chunks=[];
  for await (const chunk of req) {
    size+=chunk.length;
    if (size>8192) throw Error('Request body exceeds 8 KB.');
    chunks.push(chunk);
  }
  try {
    const data=JSON.parse(Buffer.concat(chunks).toString()||'{}');
    if (!data || typeof data!=='object' || Array.isArray(data)) throw Error();
    return data;
  } catch { throw Error('Send a valid JSON object.'); }
}
function authenticated(given,password) {
  const expected=Buffer.from('Basic '+Buffer.from('relay:'+password).toString('base64'));
  const actual=Buffer.from(given||'');
  return expected.length===actual.length && timingSafeEqual(expected,actual);
}
function staticFile(res,body,type) {
  res.writeHead(200,{'Content-Type':type,'Cache-Control':'no-cache'});
  res.end(body);
}

export async function serve(env=process.env) {
  const host=env.RELAY_HOST||'127.0.0.1';
  const mode=env.RELAY_MODE||'sandbox';
  const password=env.RELAY_PASSWORD;
  const loopback=['127.0.0.1','localhost','::1'].includes(host);
  const file=env.RELAY_DATA||resolve(root,'data',mode+'.json');
  const walletWorkspaces=await createWalletWorkspaces({
    env:{...env,RELAY_WALLET_DATA:env.RELAY_WALLET_DATA||file+'.wallets'},root,local:loopback,providerReply
  });
  if (!['sandbox','aevum'].includes(mode)) throw Error('RELAY_MODE must be sandbox or aevum.');
  if ((mode==='aevum'||!['127.0.0.1','localhost','::1'].includes(host)) && (!password||password.length<16)) {
    throw Error('Configure a RELAY_PASSWORD of at least 16 characters for Aevum or non-loopback access.');
  }
  const chain=mode==='aevum'?createAevum(env):null;
  await chain?.validate();
  let origin;
  let engine,demoEngine;
  const providerClient=prefix=>async (id,op,data={})=>{
    const url=new URL(prefix+'/'+id+'/'+op,origin);
    if (data.text) url.searchParams.set('q',data.text);
    const response=await fetch(url,{headers:data.ref?{'Relay-Receipt':data.ref}:{},signal:AbortSignal.timeout(3500)});
    return {ok:response.ok,status:response.status,body:await response.json()};
  };
  const server=createServer(async(req,res)=>{
    res.setHeader('X-Content-Type-Options','nosniff');
    res.setHeader('Referrer-Policy','no-referrer');
    res.setHeader('Content-Security-Policy',"default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src 'self' https://fonts.gstatic.com; img-src 'self' data:; base-uri 'none'; frame-ancestors 'none'; form-action 'self'");
    try {
      const url=new URL(req.url,'http://relay.local');
      const path=url.pathname;
      if (req.method==='GET' && path==='/healthz') return json(res,200,{status:'ready',mode});
      if (req.method==='GET' && path==='/api/demo/preview') {
        const demo=demoEngine.snapshot();
        return json(res,200,{
          balance:demo.balance,
          route:demo.agents[0]?.route,
          recoveries:demo.incidents.filter(incident=>incident.status==='Recovered').length,
          providers:demo.providers.map(provider=>({
            id:provider.id,name:provider.name,price:provider.price,available:provider.samples.at(-1)?.ok??null
          })),
          recentOrders:demo.orders.slice(0,5).map(order=>({provider:order.provider,amount:order.amount,status:order.status})),
          latest:demo.incidents[0]?.steps.map(step=>step.label)??[]
        });
      }
      const asset=media.get(path) || (pages.test(path)?html:null);
      if (req.method==='GET' && asset) return staticFile(res,await readFile(resolve(root,asset[0])),asset[1]);
      if (req.method==='GET' && /^\/icon\/[a-z0-9-]+\.svg$/.test(path)) {
        return staticFile(res,await readFile(resolve(root,'node_modules','lucide-static','icons',path.slice(6))),'image/svg+xml');
      }
      const match=path.match(/^\/(service|demo-service)\/(atlas|beacon|vector)\/(health|quote|task)$/);
      if (req.method==='GET' && match) {
        const [,scope,key,op]=match;
        const target=scope==='demo-service'?demoEngine:engine;
        const reply=providerReply(target,scope==='demo-service'?'sandbox':mode,key,op,req.headers['relay-receipt'],url.searchParams.get('q'));
        return json(res,reply.status,reply.body);
      }
      if (path.startsWith('/api/agent/')) {
        const authorization=req.headers.authorization||'';
        const secret=authorization.startsWith('Bearer ')?authorization.slice(7):'';
        const target=engine.authenticateAgent(secret)?engine:walletWorkspaces?.agentEngine(secret);
        const agent=target?.authenticateAgent(secret);
        if (!agent) return json(res,401,{error:'Use an active Relay agent key.'});
        if (req.method==='POST' && path==='/api/agent/run') {
          if (!req.headers['content-type']?.startsWith('application/json')) return json(res,415,{error:'Send a JSON workload.'});
          const workload=await body(req);
          if (typeof workload.input!=='string' || !workload.input.trim() || workload.input.length>300 || !workload.requestKey) {
            return json(res,400,{error:'Supply a data query of up to 300 characters and a stable request key.'});
          }
          return json(res,200,await target.runAgent(agent,workload,secret));
        }
        const taskPath=path.match(/^\/api\/agent\/tasks\/([a-z0-9-]+)$/);
        if (req.method==='GET' && taskPath) {
          const task=target.getTask(agent,taskPath[1]);
          return task?json(res,200,{task}):json(res,404,{error:'This task is unavailable to this agent.'});
        }
        return json(res,404,{error:'This agent endpoint does not exist.'});
      }
      if (path.startsWith('/api/wallet/')) {
        if (!walletWorkspaces) return json(res,503,{error:'Wallet workspaces are unavailable on this deployment.'});
        if (req.method==='POST' && !req.headers['content-type']?.startsWith('application/json')) {
          return json(res,415,{error:'Send JSON to wallet endpoints.'});
        }
        return await walletWorkspaces.handle(req,res,path,body,json);
      }
      if (req.headers.authorization?.startsWith('Bearer ')) return json(res,403,{error:'Agent keys can only access agent endpoints.'});
      if (!password && !['127.0.0.1','localhost','[::1]'].includes(new URL('http://'+req.headers.host).hostname)) {
        return json(res,403,{error:'Open the local workspace using its loopback address.'});
      }
      if (password && !authenticated(req.headers.authorization,password)) {
        res.setHeader('WWW-Authenticate','Basic realm="Relay Operations", charset="UTF-8"');
        return json(res,401,{error:'Sign in as relay with the workspace password.'});
      }

      if (req.method==='GET' && path==='/api/state') return json(res,200,engine.snapshot());
      if (req.method==='GET' && path==='/api/demo/state') return json(res,200,demoEngine.snapshot());
      const action=path.match(/^\/api\/(demo\/)?actions\/([a-z-]+)$/);
      if (req.method==='POST' && action) {
        if (req.headers['x-relay-client']!=='operations' || !req.headers['content-type']?.startsWith('application/json')) {
          return json(res,403,{error:'Relay operations require a JSON client request.'});
        }
        if (action[1] && !demoActions.has(action[2])) return json(res,403,{error:'This action is unavailable in the isolated demo.'});
        const target=action[1]?demoEngine:engine;
        return json(res,200,await target.action(action[2],await body(req)));
      }
      return json(res,404,{error:'This endpoint does not exist.'});
    } catch(error) {
      if (error.code==='ENOENT') return json(res,404,{error:'This asset does not exist.'});
      return json(res,400,{error:error instanceof Error?error.message:'The operation could not be completed.'});
    }
  });
  engine=await makeEngine({file,mode,chain,env,providerRequest:providerClient('/service')});
  demoEngine=await makeEngine({file:file+'.demo',mode:'sandbox',demo:true,providerRequest:providerClient('/demo-service')});
  await new Promise((resolve,reject)=>{
    server.once('error',reject);
    server.listen(Number(env.RELAY_PORT||4173),host,resolve);
  });
  const address=server.address();
  const local=host==='0.0.0.0'||host==='localhost'?'127.0.0.1':host;
  origin='http://'+(local.includes(':')?'['+local+']':local)+':'+address.port;
  let cycle=0, ticking=false;
  async function tick() {
    if (ticking) return;
    ticking=true;
    try { const probe=cycle++%5===0; await Promise.all([engine.tick(probe),demoEngine.tick(probe),walletWorkspaces?.tick(probe)]); } catch { console.error('Relay background reconciliation will retry.'); }
    finally { ticking=false; }
  }
  await tick();
  const timer=setInterval(tick,4000);
  server.on('close',()=>clearInterval(timer));
  return {origin, server};
}
if (process.argv[1] && import.meta.url===pathToFileURL(resolve(process.argv[1])).href) {
  const {origin,server}=await serve();
  console.log('Relay is ready at '+origin);
  for (const signal of ['SIGINT','SIGTERM']) process.once(signal,()=>server.close());
}
