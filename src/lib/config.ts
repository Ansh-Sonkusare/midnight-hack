export type NetworkPresetId = 'undeployed' | 'preview' | 'preprod' | 'mainnet';

export const NETWORK_PRESETS: Record<NetworkPresetId, {
  indexer: string;
  indexerWS: string;
  node: string;
  proofServer: string;
  networkId: string;
}> = {
  undeployed: {
    indexer: 'http://localhost:8088/api/v3/graphql',
    indexerWS: 'ws://localhost:8088/api/v3/graphql/ws',
    node: 'http://localhost:9944',
    proofServer: 'http://127.0.0.1:6300',
    networkId: 'undeployed',
  },
  preview: {
    indexer: 'https://indexer.preview.midnight.network/api/v4/graphql',
    indexerWS: 'wss://indexer.preview.midnight.network/api/v4/graphql/ws',
    node: 'wss://rpc.preview.midnight.network',
    proofServer: 'https://api-preview.1am.xyz',
    networkId: 'preview',
  },
  preprod: {
    indexer: 'https://indexer.preprod.midnight.network/api/v4/graphql',
    indexerWS: 'wss://indexer.preprod.midnight.network/api/v4/graphql/ws',
    node: 'https://rpc.preprod.midnight.network',
    proofServer: 'https://api-preprod.1am.xyz',
    networkId: 'preprod',
  },
  mainnet: {
    indexer: 'https://indexer.mainnet.midnight.network/api/v4/graphql',
    indexerWS: 'wss://indexer.mainnet.midnight.network/api/v4/graphql/ws',
    node: 'https://rpc.mainnet.midnight.network',
    proofServer: 'https://api.1am.xyz',
    networkId: 'mainnet',
  },
};

const DEFAULTS = NETWORK_PRESETS.undeployed;

let overrides: Partial<typeof DEFAULTS> = {};

function envOverrides(): Partial<typeof DEFAULTS> {
  if (typeof import.meta === 'undefined') return {};
  const env = (import.meta as any).env;
  if (!env) return {};
  const result: Partial<typeof DEFAULTS> = {};
  if (env.VITE_INDEXER) result.indexer = env.VITE_INDEXER;
  if (env.VITE_INDEXER_WS) result.indexerWS = env.VITE_INDEXER_WS;
  if (env.VITE_NODE) result.node = env.VITE_NODE;
  if (env.VITE_PROOF_SERVER) result.proofServer = env.VITE_PROOF_SERVER;
  if (env.VITE_NETWORK_ID) result.networkId = env.VITE_NETWORK_ID;
  return result;
}

const env = envOverrides();

export const STORAGE_KEYS = {
  SEED: 'wallet_seed',
  MNEMONIC: 'wallet_mnemonic',
  TX_HISTORY: 'wallet_tx_history',
  NETWORK_CONFIG: 'network_config',
  ACCOUNTS: 'wallet_accounts',
  ACTIVE_ACCOUNT: 'wallet_active_account',
  SYNC_STATE: 'wallet_sync_state',
  VAULTS: 'vaults',
} as const;

export interface AccountMeta {
  index: number;
  name: string;
}

export interface VaultMeta {
  contractAddress: string;
  threshold: number;
  signers: string[];
  name: string;
  createdAt: number;
  networkId: string;
}

export function getConfig(): typeof DEFAULTS {
  return { ...DEFAULTS, ...overrides, ...env };
}

export function getConfigOverrides(): Partial<typeof DEFAULTS> {
  return { ...overrides };
}

export async function loadConfigOverrides(): Promise<void> {
  try {
    const result = await chrome.storage.local.get(STORAGE_KEYS.NETWORK_CONFIG);
    const saved = result[STORAGE_KEYS.NETWORK_CONFIG];
    if (saved && typeof saved === 'object') {
      overrides = saved;
    }
  } catch {
    overrides = {};
  }
}

export async function saveConfigOverrides(
  cfg: Partial<typeof DEFAULTS>,
): Promise<void> {
  overrides = cfg;
  await chrome.storage.local.set({ [STORAGE_KEYS.NETWORK_CONFIG]: cfg });
}

export function resolveConfig(): typeof DEFAULTS {
  const cfg = getConfig();
  return {
    indexer: cfg.indexer,
    indexerWS: cfg.indexerWS,
    node: cfg.node,
    proofServer: cfg.proofServer,
    networkId: cfg.networkId,
  };
}

export const DEV_SEED = '0000000000000000000000000000000000000000000000000000000000000001';
export const CONFIG = getConfig();
export const NETWORK_ID = CONFIG.networkId;

export const NIGHT_DECIMALS = 6;

export function formatNight(amount: bigint): string {
  const divisor = 10n ** BigInt(NIGHT_DECIMALS);
  const whole = amount / divisor;
  const fraction = amount % divisor;
  if (fraction === 0n) return whole.toLocaleString();
  const fracStr = fraction.toString().padStart(NIGHT_DECIMALS, '0').replace(/0+$/, '');
  const wholeStr = whole.toLocaleString();
  return `${wholeStr}.${fracStr}`;
}

export function parseNight(input: string): bigint {
  const multiplier = 10n ** BigInt(NIGHT_DECIMALS);
  const parts = input.split('.');
  const whole = BigInt(parts[0] || '0');
  if (parts.length === 1) return whole * multiplier;
  const fraction = parts[1].padEnd(NIGHT_DECIMALS, '0').slice(0, NIGHT_DECIMALS);
  return whole * multiplier + BigInt(fraction);
}
