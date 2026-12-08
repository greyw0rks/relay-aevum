export interface RelayTask {
  id: string;
  agent: string;
  input: string;
  at: string;
  status: string;
  result?: {
    provider: string;
    query: string;
    dataset: string;
    records: Array<{title: string; category: string; region: string; metric: string}>;
  };
}
export interface RelayTaskInput { input: string; requestKey: string; }
export interface RelayTaskResponse { task: RelayTask; incident?: string; }
export interface RelayWorkspace {
  mode: 'sandbox' | 'aevum';
  balance: number;
  tasks: RelayTask[];
  agents: Array<{id: string; name: string; route: string; dailyLimit?: number | null}>;
  [property: string]: unknown;
}
export interface RelayOwnerAction<Result> { state: RelayWorkspace; result: Result; }
export interface RelayOwnerClient {
  state(): Promise<RelayWorkspace>;
  register(name: string, description?: string): Promise<RelayOwnerAction<object>>;
  run(input: RelayTaskInput & {agent: string}): Promise<RelayOwnerAction<{task: string; incident?: string}>>;
  recover(input: RelayTaskInput & {agent: string}): Promise<RelayOwnerAction<{task: string; incident?: string}>>;
  simulate(input: {provider: string; amount: string | number}): Promise<RelayOwnerAction<{allowed: boolean; reason: string | null}>>;
}
export interface RelayAgentClient {
  run(input: RelayTaskInput): Promise<RelayTaskResponse>;
  task(id: string): Promise<{task: RelayTask}>;
}
export function connectRelay(options: {url?: string; apiKey: string; password?: never}): RelayAgentClient;
export function connectRelay(options?: {url?: string; password?: string; apiKey?: never}): RelayOwnerClient;
