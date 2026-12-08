const catalog = [
  {title:'Inference capacity',category:'Compute',region:'North America',metric:'Burst allocation'},
  {title:'RPC availability',category:'Network',region:'Europe',metric:'Regional failover'},
  {title:'Dataset freshness',category:'Data',region:'Global',metric:'Hourly snapshots'},
  {title:'Infrastructure pricing',category:'Data',region:'Global',metric:'Per-request pricing'},
  {title:'Infrastructure reliability',category:'Network',region:'Global',metric:'Error-rate monitoring'}
];
export function providerReply(target, mode, key, op, receipt, text) {
  const provider=target.provider(key);
  if (provider.disabled) return {ok:false,status:503,body:{error:'Demonstration endpoint is unavailable.'}};
  if (op==='health') return {ok:true,status:200,body:{ok:true,provider:provider.name}};
  if (provider.price && (op==='quote'||!target.entitlement(receipt,key))) {
    return {ok:false,status:402,body:{price:provider.price,payee:provider.payee,unit:'tUSD8',scheme:'relay-treasury-receipt',mode}};
  }
  const query=String(text||'').slice(0,300);
  if (!query.trim()) return {ok:false,status:400,body:{error:'A query is required.'}};
  const terms=query.toLowerCase().split(/\W+/).filter(word=>word.length>3);
  const records=catalog.filter(item=>terms.some(term=>item.title.toLowerCase().includes(term)));
  return {ok:true,status:200,body:{result:{provider:provider.name,query,records:records.length?records:catalog.slice(0,2),dataset:'Relay demonstration catalog'}}};
}
