export type NetworkId = 'undeployed' | 'preview' | 'preprod' | 'mainnet' | string;

let currentNetworkId: NetworkId | undefined;

export function setNetworkId(id: NetworkId): void {
  currentNetworkId = id;
  (globalThis as any).__MIDNIGHT_NETWORK_ID__ = id;
}

export function getNetworkId(): NetworkId {
  const id = currentNetworkId ?? (globalThis as any).__MIDNIGHT_NETWORK_ID__;
  if (id === undefined) {
    throw new Error('Network ID has not been configured. Call setNetworkId() before any wallet or contract operation.');
  }
  return id;
}
