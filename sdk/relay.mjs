/**
 * Connect to a Relay workspace. Use an HTTPS origin for a remote workspace.
 * @param {{url?: string, password?: string, apiKey?: string}} options
 */
export function connectRelay({url='http://127.0.0.1:4173',password,apiKey}={}) {
  const root=new URL(url);
  if (!['http:','https:'].includes(root.protocol)) throw Error('Use an HTTP or HTTPS Relay URL.');
  if (password && apiKey) throw Error('Choose owner access or an agent key.');
  if ((password || apiKey) && root.protocol!=='https:' && !['127.0.0.1','localhost','[::1]'].includes(root.hostname)) {
    throw Error('Use HTTPS when sending credentials to a remote workspace.');
  }
  const authentication=apiKey?{Authorization:'Bearer '+apiKey}:password?{Authorization:'Basic '+Buffer.from('relay:'+password).toString('base64')}:{};
  async function request(path,body) {
    const options=body===undefined?{headers:authentication}:{
      method:'POST',headers:{...authentication,'Content-Type':'application/json','X-Relay-Client':'operations'},
      body:JSON.stringify(body)
    };
    const response=await fetch(new URL(path,root),{...options,redirect:'error',signal:AbortSignal.timeout(45000)});
    const data=await response.json();
    if (!response.ok) throw Error(data.error||'Relay request failed.');
    return data;
  }
  if(apiKey) return {
    run:({input,requestKey})=>request('/api/agent/run',{input,requestKey}),
    task:id=>request('/api/agent/tasks/'+encodeURIComponent(id))
  };
  return {
    state:()=>request('/api/state'),
    register:(name,description='')=>request('/api/actions/register',{name,description}),
    run:({agent,input,requestKey})=>request('/api/actions/run',{agent,input,requestKey}),
    recover:({agent,input,requestKey})=>request('/api/actions/chaos',{agent,input,requestKey}),
    simulate:({provider,amount})=>request('/api/actions/simulate',{provider,amount})
  };
}
