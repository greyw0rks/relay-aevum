import { randomUUID } from 'node:crypto';
import { connectRelay } from '../sdk/relay.mjs';

const [command, ...args]=process.argv.slice(2);
const client=connectRelay({url:process.env.RELAY_URL,password:process.env.RELAY_PASSWORD});
const task=()=>({agent:args[0]||'research-agent',input:args[1]||'Infrastructure reliability',requestKey:args[2]||randomUUID()});
const commands={
  status:()=>client.state(),
  register:()=>client.register(args[0],args[1]),
  run:()=>client.run(task()),
  recover:()=>client.recover(task()),
  simulate:()=>client.simulate({provider:args[0],amount:args[1]})
};
if (!Object.hasOwn(commands,command)) {
  console.log('Commands: status, register <name> [purpose], run [agent] [query] [request-key], recover [agent] [query] [request-key], simulate <provider> <amount>');
  process.exitCode=command?1:0;
} else {
  try { console.log(JSON.stringify(await commands[command](),null,2)); }
  catch (error) { console.error(error.message); process.exitCode=1; }
}
