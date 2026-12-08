import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { getAddress, parseUnits } from 'viem';
import { privateKeyToAccount, generatePrivateKey } from 'viem/accounts';
import { abi, erc20, explorer, publicClient, token, verifyNetwork, wallet } from '../src/chain.mjs';

const [command,...args]=process.argv.slice(2);
const mode=process.env;
const address=value=>getAddress(value);
const units=value=>parseUnits(value,6);
async function compile() {
  const {default:solc}=await import('solc');
  const name='RelayTreasury.sol';
  const source=await readFile(new URL('../contracts/'+name,import.meta.url),'utf8');
  const input={language:'Solidity',sources:{[name]:{content:source}},
    settings:{optimizer:{enabled:true,runs:200},evmVersion:'paris',outputSelection:{'*':{'*':['abi','evm.bytecode.object']}}}};
  const result=JSON.parse(solc.compile(JSON.stringify(input)));
  const errors=(result.errors||[]).filter(item=>item.severity==='error');
  if (errors.length) throw Error(errors.map(item=>item.formattedMessage).join('\n'));
  const contract=result.contracts[name].RelayTreasury;
  await mkdir('artifacts',{recursive:true});
  await writeFile('artifacts/verification-input.json',JSON.stringify(input,null,2));
  await writeFile('artifacts/RelayTreasury.json',JSON.stringify(contract,null,2));
  await writeFile('src/treasury-deployment.json',JSON.stringify({bytecode:'0x'+contract.evm.bytecode.object},null,2)+'\n');
  console.log('Compiled RelayTreasury with '+solc.version());
  return contract;
}
async function record(hash) {
  console.log(explorer+'/tx/'+hash);
  const receipt=await publicClient.waitForTransactionReceipt({hash,timeout:120000});
  if (receipt.status!=='success') throw Error('Transaction reverted.');
  return receipt;
}
if (command==='compile') {
  await compile();
} else if (command==='operator-address') {
  console.log(privateKeyToAccount(mode.RELAY_OPERATOR_KEY).address);
} else if (command==='generate-operator') {
  const key=generatePrivateKey();
  await writeFile('operator.env','RELAY_OPERATOR_KEY='+key+'\n',{mode:0o600,flag:'wx'});
  console.log('Operator key saved to operator.env. Address '+privateKeyToAccount(key).address);
} else {
  const supported=['deploy','authorize','allow','deny','revoke','pause','resume','deposit','withdraw','status'];
  if (!supported.includes(command)) throw Error('Choose '+supported.join(', ')+', compile, or operator-address.');
  await verifyNetwork();
  if (command==='deploy') {
    const signer=wallet(mode.RELAY_OWNER_KEY);
    const contract=await compile();
    const receipt=await record(await signer.deployContract({abi:contract.abi,bytecode:'0x'+contract.evm.bytecode.object,args:[token]}));
    console.log('RELAY_TREASURY='+receipt.contractAddress);
  } else {
    const treasury=address(mode.RELAY_TREASURY);
    const read=(functionName,args=[])=>publicClient.readContract({address:treasury,abi,functionName,args});
    if ((await read('token')).toLowerCase()!==token.toLowerCase()) throw Error('Treasury token does not match official tUSD8.');
    if (command==='status') {
      console.log('Treasury '+treasury+' / owner '+await read('owner'));
      console.log('Paused:',await read('paused'));
      console.log('Balance in micro-tUSD8:',await publicClient.readContract({address:token,abi:erc20,functionName:'balanceOf',args:[treasury]}));
      if (args[0]) console.log('Operator policy:',await read('sessions',[address(args[0])]));
    } else {
      const signer=wallet(mode.RELAY_OWNER_KEY);
      async function write(functionName,args,contract=treasury,contractAbi=abi) {
        const {request}=await publicClient.simulateContract({address:contract,abi:contractAbi,functionName,args,account:signer.account});
        return record(await signer.writeContract(request));
      }
      if (command==='authorize') {
        const [operator,per,daily,total,hours='24']=args;
        if (!Number.isInteger(Number(hours)) || Number(hours)<1 || Number(hours)>168) throw Error('Use an integer duration of 1–168 hours.');
        const expiresAt=BigInt(Math.floor(Date.now()/1000)+3600*Number(hours));
        await write('authorize',[address(operator),units(per),units(daily),units(total),expiresAt]);
      }
      if (['allow','deny'].includes(command)) await write('allowProvider',[address(args[0]),address(args[1]),command==='allow']);
      if (command==='revoke') await write('revoke',[address(args[0])]);
      if (['pause','resume'].includes(command)) await write('setPaused',[command==='pause']);
      if (command==='deposit') {
        await write('approve',[treasury,units(args[0])],token,erc20);
        await write('deposit',[units(args[0])]);
      }
      if (command==='withdraw') await write('withdraw',[address(args[0]),units(args[1])]);
    }
  }
}
