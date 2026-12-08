import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import solc from 'solc';
import { createPublicClient, createWalletClient, defineChain, http, parseAbi } from 'viem';
import { mnemonicToAccount } from 'viem/accounts';

const fixtureToken=`// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;
contract DemoToken {
    mapping(address=>uint256) public balanceOf;
    mapping(address=>mapping(address=>uint256)) public allowance;
    function mint(address who,uint256 amount) external {balanceOf[who]+=amount;}
    function approve(address who,uint256 amount) external returns(bool) {allowance[msg.sender][who]=amount;return true;}
    function transfer(address to,uint256 amount) external returns(bool) {balanceOf[msg.sender]-=amount;balanceOf[to]+=amount;return true;}
    function transferFrom(address from,address to,uint256 amount) external returns(bool) {
        allowance[from][msg.sender]-=amount;balanceOf[from]-=amount;balanceOf[to]+=amount;return true;
    }
}`;
test('Aevum adapter lifecycle with a real local EVM transaction and receipt', {skip:!process.env.RELAY_ANVIL,timeout:35000},async t=>{
  const mnemonic='test test test test test test test test test test test junk';
  const node=spawn(process.env.RELAY_ANVIL,['--chain-id','44005','--port','0','--mnemonic',mnemonic],{stdio:['ignore','pipe','pipe']});
  t.after(()=>node.kill());
  const endpoint=await new Promise((resolve,reject)=>{
    let output='';
    node.on('error',reject);
    node.on('exit',code=>reject(Error('Anvil exited with code '+code)));
    node.stdout.on('data',data=>{
      output+=data;
      const found=output.match(/Listening on (127\.0\.0\.1:\d+)/);
      if(found) resolve('http://'+found[1]);
    });
  });
  process.env.RELAY_RPC=endpoint;
  const {abi,token,erc20,requestHash}=await import('../src/chain.mjs');
  const {serve}=await import('../src/server.mjs');
  const chain=defineChain({id:44005,name:'Local Aevum fixture',nativeCurrency:{name:'test gas',symbol:'ETH',decimals:18},rpcUrls:{default:{http:[endpoint]}}});
  const accounts=Array.from({length:5},(_,index)=>mnemonicToAccount(mnemonic,{addressIndex:index}));
  const [owner,operator,beacon,vector,outsider]=accounts;
  const client=createPublicClient({chain,transport:http()});
  const wallets=accounts.map(account=>createWalletClient({account,chain,transport:http()}));
  const source=await readFile(new URL('../contracts/RelayTreasury.sol',import.meta.url),'utf8');
  const compiled=JSON.parse(solc.compile(JSON.stringify({
    language:'Solidity',sources:{'RelayTreasury.sol':{content:source},'DemoToken.sol':{content:fixtureToken}},
    settings:{optimizer:{enabled:true,runs:200},evmVersion:'paris',outputSelection:{'*':{'*':['abi','evm.bytecode.object','evm.deployedBytecode.object']}}}
  })));
  assert.deepEqual((compiled.errors||[]).filter(x=>x.severity==='error'),[]);
  const contract=compiled.contracts['RelayTreasury.sol'].RelayTreasury;
  const tokenCode=compiled.contracts['DemoToken.sol'].DemoToken.evm.deployedBytecode.object;
  await client.request({method:'anvil_setCode',params:[token,'0x'+tokenCode]});
  const deployed=await client.waitForTransactionReceipt({hash:await wallets[0].deployContract({abi:contract.abi,bytecode:'0x'+contract.evm.bytecode.object,args:[token]})});
  const treasury=deployed.contractAddress;
  async function write(contract,iface,method,args=[],signer=0){
    const hash=await wallets[signer].writeContract({address:contract,abi:iface,functionName:method,args});
    assert.equal((await client.waitForTransactionReceipt({hash})).status,'success');
  }
  await write(token,parseAbi(['function mint(address,uint256)']),'mint',[owner.address,20_000_000n]);
  await write(token,erc20,'approve',[treasury,20_000_000n]);
  await write(treasury,abi,'deposit',[20_000_000n]);
  const expires=(await client.getBlock()).timestamp+3600n;
  await write(treasury,abi,'authorize',[operator.address,2_000_000n,5_000_000n,5_000_000n,expires]);
  await write(treasury,abi,'allowProvider',[operator.address,beacon.address,true]);
  function simulate(who,method,args){
    return client.simulateContract({account:who.address,address:treasury,abi,functionName:method,args});
  }
  await assert.rejects(simulate(operator,'pay',[requestHash('unauthorized'),outsider.address,1_000_000n]),/ProviderDenied|revert/i);
  await assert.rejects(simulate(operator,'pay',[requestHash('cap'),beacon.address,2_000_001n]),/LimitExceeded|revert/i);
  await assert.rejects(simulate(outsider,'withdraw',[outsider.address,1n]),/Unauthorized|revert/i);
  await write(treasury,abi,'setPaused',[true]);
  await assert.rejects(simulate(operator,'pay',[requestHash('pause'),beacon.address,1n]),/SessionInactive|revert/i);
  await write(treasury,abi,'setPaused',[false]);
  const temporary=await mkdtemp(join(tmpdir(),'relay-chain-test-'));
  const settings={
    RELAY_MODE:'aevum',RELAY_PORT:'0',RELAY_DATA:join(temporary,'aevum.json'),
    RELAY_PASSWORD:'local-test-password',RELAY_TREASURY:treasury,RELAY_OPERATOR_KEY:operator.getHdKey().privateKey?
      '0x'+Buffer.from(operator.getHdKey().privateKey).toString('hex'):null,
    RELAY_FALLBACK_PAYEE:beacon.address,RELAY_RESERVE_PAYEE:vector.address
  };
  let running=await serve(settings);
  async function stop(){
    if(running.server.listening){const stopped=once(running.server,'close');running.server.close();await stopped;}
  }
  t.after(async()=>{await stop();await rm(temporary,{recursive:true,force:true});});
  await client.request({method:'evm_setAutomine',params:[false]});
  const response=await fetch(running.origin+'/api/actions/chaos',{
    method:'POST',headers:{'Content-Type':'application/json','X-Relay-Client':'operations',Authorization:'Basic '+Buffer.from('relay:local-test-password').toString('base64')},
    body:JSON.stringify({agent:'research-agent',requestKey:'local-e2e'})
  });
  assert.equal(response.status,200);
  let {state}=await response.json();
  assert.equal(state.incidents[0].status,'Settling');
  assert.equal(state.orders[0].status,'Pending');
  const originalHash=state.orders[0].hash;
  await stop();
  await client.request({method:'evm_setAutomine',params:[true]});
  await client.request({method:'evm_mine',params:[]});
  running=await serve(settings);
  state=await (await fetch(running.origin+'/api/state',{headers:{Authorization:'Basic '+Buffer.from('relay:local-test-password').toString('base64')}})).json();
  for(let attempt=0;attempt<20 && state.incidents[0].status==='Settling';attempt++) {
    await delay(500);
    state=await (await fetch(running.origin+'/api/state',{headers:{Authorization:'Basic '+Buffer.from('relay:local-test-password').toString('base64')}})).json();
  }
  const order=state.orders[0];
  assert.equal(state.incidents[0].status,'Recovered');
  assert.equal(order.status,'Confirmed');
  assert.match(order.hash,/^0x[0-9a-f]{64}$/);
  assert.equal(order.hash,originalHash);
  assert.equal(order.signed,undefined);
  assert.equal(await client.readContract({address:token,abi:erc20,functionName:'balanceOf',args:[beacon.address]}),1_250_000n);
  await assert.rejects(simulate(operator,'pay',[requestHash(order.id),beacon.address,1_250_000n]),/AlreadyPaid|revert/i);
  await write(treasury,abi,'pay',[requestHash('more-1'),beacon.address,2_000_000n],1);
  await assert.rejects(simulate(operator,'pay',[requestHash('daily'),beacon.address,1_750_001n]),/LimitExceeded|revert/i);
  await write(treasury,abi,'revoke',[operator.address]);
  await assert.rejects(simulate(operator,'pay',[requestHash('revoked'),beacon.address,1n]),/SessionInactive|revert/i);
});
