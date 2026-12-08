import { createPublicClient, createWalletClient, defineChain, encodeFunctionData, getAddress, http, keccak256, parseAbi, stringToHex } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';

export const token = '0x456569838f1d43009A91ebA4263147Afd7233483';
export const explorer = 'https://explorer-test.qday.info';
export const chain = defineChain({
  id: 44005, name: 'QDay Aevum', nativeCurrency: {name:'Test QDAY', symbol:'tQDAY', decimals:18},
  rpcUrls: {default: {http: [process.env.RELAY_RPC || 'https://rpc-test.qday.info']}},
  blockExplorers: {default: {name:'Aevum Explorer', url:explorer}}
});
export const abi = parseAbi([
  'function owner() view returns (address)',
  'function token() view returns (address)',
  'function paused() view returns (bool)',
  'function sessions(address) view returns (uint128,uint128,uint128,uint128,uint64,bool)',
  'function providerAllowed(address,address) view returns (bool)',
  'function dailySpent(address,uint256) view returns (uint128)',
  'function paid(bytes32) view returns (bool)',
  'function pay(bytes32,address,uint128)',
  'function setPaused(bool)',
  'function revoke(address)',
  'function deposit(uint256)',
  'function withdraw(address,uint256)',
  'function authorize(address,uint128,uint128,uint128,uint64)',
  'function allowProvider(address,address,bool)',
  'event PaymentSettled(bytes32 indexed requestId,address indexed operator,address indexed provider,uint256 amount)'
]);
export const erc20 = parseAbi(['function balanceOf(address) view returns (uint256)', 'function allowance(address,address) view returns (uint256)', 'function approve(address,uint256) returns (bool)']);
export const requestHash = id => keccak256(stringToHex('relay:' + id));
export const makePublicClient = (rpcUrl) => createPublicClient({chain, transport:http(rpcUrl,{timeout:8000,retryCount:0})});
export const publicClient = makePublicClient();
export const wallet = (key, rpcUrl) => createWalletClient({account:privateKeyToAccount(key),chain,transport:http(rpcUrl,{timeout:8000,retryCount:0})});
export async function verifyNetwork() {
  if (await publicClient.getChainId() !== chain.id) throw Error('The RPC is not connected to Aevum.');
}

export function createAevum(env, client = makePublicClient(env.RELAY_RPC)) {
  const address = getAddress(env.RELAY_TREASURY);
  const signer = wallet(env.RELAY_OPERATOR_KEY, env.RELAY_RPC);
  const operator = signer.account.address;
  const read = (functionName, args = []) => client.readContract({address,abi,functionName,args});
  async function balance() {
    const result = await client.readContract({address:token,abi:erc20,functionName:'balanceOf',args:[address]});
    return Number(result);
  }

  return {
    address, operator, balance,
    isAllowed: provider => read('providerAllowed',[operator,provider]),
    async validate() {
      if (await client.getChainId() !== chain.id) throw Error('The RPC is not connected to Aevum.');
      if ((await read('token')).toLowerCase() !== token.toLowerCase()) throw Error('Treasury token does not match Aevum tUSD8.');
    },
    async status() {
      const [owner, paused, session, daySpend, amount] = await Promise.all([
        read('owner'),read('paused'),read('sessions',[operator]),
        read('dailySpent',[operator,BigInt(Math.floor(Date.now() / 86400000))]),balance()
      ]);
      const [perPayment,dailyLimit,totalLimit,totalSpent,expiresAt,revoked] = session;
      return {owner,paused,operator,balance:amount, daySpend:Number(daySpend),session:{
        perPayment:Number(perPayment), dailyLimit:Number(dailyLimit), totalLimit:Number(totalLimit),
        totalSpent:Number(totalSpent),expiresAt:Number(expiresAt)*1000,revoked
      }};
    },
    async sign(order) {
      const args = [requestHash(order.id),getAddress(order.payee),BigInt(order.amount)];
      await client.simulateContract({address,abi,functionName:'pay',args,account:signer.account});
      const request = await signer.prepareTransactionRequest({
        to:address,data:encodeFunctionData({abi,functionName:'pay',args})
      });
      const signed = await signer.signTransaction(request);
      return {signed,hash:keccak256(signed)};
    },
    async submit(order) {
      // The same signed transaction is retained across retries and process restarts.
      try { await signer.sendRawTransaction({serializedTransaction:order.signed}); } catch {
        // Duplicate nonce and transient transport errors are reconciled by receipt lookup.
      }
      let receipt;
      try { receipt = await client.getTransactionReceipt({hash:order.hash}); } catch { return null; }
      if (receipt.status !== 'success') return {success:false};
      const logs = await client.getContractEvents({
        address,abi,eventName:'PaymentSettled',args:{requestId:requestHash(order.id)},
        fromBlock:receipt.blockNumber,toBlock:receipt.blockNumber,strict:true
      });
      const evidence = logs.some(log => log.transactionHash === order.hash &&
        log.args.operator.toLowerCase() === operator.toLowerCase() &&
        log.args.provider.toLowerCase() === order.payee.toLowerCase() &&
        log.args.amount === BigInt(order.amount));
      if (!evidence) throw Error('Receipt lacks matching Relay settlement evidence.');
      return {success:true,explorer:explorer + '/tx/' + order.hash, block:String(receipt.blockNumber)};
    }
  };
}
