export const CONFIG = {
  indexer: 'http://localhost:8088/api/v3/graphql',
  indexerWS: 'ws://localhost:8088/api/v3/graphql/ws',
  node: 'http://localhost:9944',
  proofServer: 'http://127.0.0.1:6300',
};

export const DEV_SEED = '0000000000000000000000000000000000000000000000000000000000000001';

export const STORAGE_KEYS = {
  SEED: 'wallet_seed',
  MNEMONIC: 'wallet_mnemonic',
  TX_HISTORY: 'wallet_tx_history',
} as const;

export const NETWORK_ID = 'undeployed';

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
