import { Buffer } from 'buffer';
globalThis.Buffer = Buffer;

import { httpClientProvingProvider } from '@midnight-ntwrk/midnight-js-http-client-proof-provider';
import { parseCoinPublicKeyToHex, parseEncPublicKeyToHex } from '@midnight-ntwrk/midnight-js-utils';
import { NetworkId } from '@midnight-ntwrk/midnight-js-network-id';

const WALLET_ID = 'midnight-wallet';

interface PendingRequest {
  resolve: (value: any) => void;
  reject: (reason: any) => void;
  timer: ReturnType<typeof setTimeout>;
}

const postMessage = (data: any): void => {
  window.postMessage(data, '*');
};

class WalletAPI {
  private req: (method: string, params?: any[]) => Promise<any>;
  private networkId: NetworkId | null = null;

  constructor(requestFn: (method: string, params?: any[]) => Promise<any>) {
    this.req = requestFn;
  }

  private async getNetworkId(): Promise<NetworkId> {
    if (!this.networkId) {
      const config = await this.req('getConfiguration');
      this.networkId = config.networkId as NetworkId;
    }
    return this.networkId;
  }

  async state(): Promise<{ address: string; coinPublicKey: string; encryptionPublicKey: string }> {
    const [addr, shielded, networkId] = await Promise.all([
      this.req('getAddress'),
      this.req('getShieldedAddresses'),
      this.getNetworkId(),
    ]);
    return {
      address: addr.unshielded,
      coinPublicKey: parseCoinPublicKeyToHex(shielded.coinPublicKey, networkId),
      encryptionPublicKey: parseEncPublicKeyToHex(shielded.encryptionPublicKey, networkId),
    };
  }

  async getUnshieldedAddress(): Promise<{ unshieldedAddress: string }> {
    const r = await this.req('getAddress');
    return { unshieldedAddress: r.unshielded };
  }

  async getShieldedAddresses(): Promise<{ shieldedAddress: string; shieldedCoinPublicKey: string; shieldedEncryptionPublicKey: string }> {
    const [shielded, networkId] = await Promise.all([
      this.req('getShieldedAddresses'),
      this.getNetworkId(),
    ]);
    return {
      shieldedAddress: shielded.coinPublicKey,
      shieldedCoinPublicKey: parseCoinPublicKeyToHex(shielded.coinPublicKey, networkId),
      shieldedEncryptionPublicKey: parseEncPublicKeyToHex(shielded.encryptionPublicKey, networkId),
    };
  }

  async getUnshieldedBalances(): Promise<{ NIGHT: bigint; DUST: bigint }> {
    const r = await this.req('getBalance');
    return { NIGHT: BigInt(r.night), DUST: BigInt(r.dust) };
  }

  async getShieldedBalances(): Promise<Record<string, never>> {
    return {};
  }

  async getDustBalance(): Promise<{ balance: string; cap: string }> {
    const r = await this.req('getBalance');
    return { balance: r.dust, cap: r.dust };
  }

  async getConfiguration(): Promise<any> {
    return this.req('getConfiguration');
  }

  async serviceUriConfig(): Promise<{ proofServerUri: string; indexerUri: string; indexerWsUri: string; nodeUri: string; networkId: string }> {
    const config = await this.req('getConfiguration');
    return {
      proofServerUri: config.proverServerUri || '',
      indexerUri: config.indexerUri || '',
      indexerWsUri: config.indexerWsUri || '',
      nodeUri: config.substrateNodeUri || '',
      networkId: config.networkId || '',
    };
  }

  private toHex(data: any): string {
    if (typeof data === 'string') return data;
    if (data instanceof Uint8Array) return Buffer.from(data).toString('hex');
    if (Array.isArray(data)) return Buffer.from(data).toString('hex');
    return String(data);
  }

  async balanceTransaction(tx: string): Promise<{ tx: string }> {
    const result = await this.req('balanceTransaction', [tx]);
    return { tx: this.toHex(result.tx) };
  }

  async balanceUnsealedTransaction(tx: string): Promise<{ tx: string }> {
    const result = await this.req('balanceTransaction', [tx]);
    return { tx: this.toHex(result.tx) };
  }

  async submitTransaction(tx: string): Promise<void> {
    const result = await this.req('submitTransaction', [tx]);
    return result;
  }

  async signData(data: string, options?: { encoding?: string }): Promise<any> {
    return this.req('signData', [data, options]);
  }

  async request(args: { method: string; params?: any }): Promise<any> {
    return this.req(args.method, args.params ? [args.params] : []);
  }

  async getProvingProvider(zkConfigProvider: any): Promise<any> {
    const config = await this.req('getConfiguration');
    const proofServerUri = config.proverServerUri || '';
    return httpClientProvingProvider(proofServerUri, zkConfigProvider);
  }

  async disconnect(): Promise<void> {
    await this.req('disconnect');
  }
}

class WalletProvider {
  name = 'Midnight Wallet';
  apiVersion = '1.0.0';
  private pending = new Map<string, PendingRequest>();
  private idCounter = 0;
  private apiInstance: WalletAPI | null = null;
  private listener: ((event: MessageEvent) => void) | null = null;

  constructor() {
    this.listener = this.handleMessage.bind(this);
    window.addEventListener('message', this.listener);
  }

  private handleMessage(event: MessageEvent): void {
    const msg = event.data;
    if (msg?.source !== 'midnight-wallet-content' || msg?.type !== 'RESPONSE') return;
    const p = this.pending.get(msg.id);
    if (!p) return;
    clearTimeout(p.timer);
    this.pending.delete(msg.id);
    if (msg.error) {
      p.reject(new Error(msg.error));
    } else {
      p.resolve(msg.payload);
    }
  }

  private sendRequest(method: string, params: any[] = [], timeoutMs = 15000): Promise<any> {
    return new Promise((resolve, reject) => {
      const id = `mw_${++this.idCounter}_${Date.now()}`;
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`Request timed out: ${method}`));
      }, timeoutMs);
      this.pending.set(id, { resolve, reject, timer });
      postMessage({ source: 'midnight-wallet-inpage', type: 'REQUEST', id, payload: { method, params } });
    });
  }

  enable = async (_network?: string): Promise<WalletAPI> => {
    const status = await this.sendRequest('getStatus');
    if (!status.connected) {
      throw new Error('Wallet not initialized. Open the extension popup to set up your wallet.');
    }
    this.apiInstance = new WalletAPI((method, params) => this.sendRequest(method, params));
    return this.apiInstance;
  };

  connect = async (networkId?: string): Promise<WalletAPI> => {
    return this.enable(networkId);
  };

  destroy(): void {
    if (this.listener) {
      window.removeEventListener('message', this.listener);
    }
    for (const p of this.pending.values()) {
      clearTimeout(p.timer);
    }
    this.pending.clear();
  }
}

function inject(): void {
  try {
    const win = window as any;
    if (!win.midnight) {
      win.midnight = {};
    }
    const midnight = win.midnight;
    if (midnight[WALLET_ID]) return;
    const provider = new WalletProvider();
    Object.defineProperty(midnight, WALLET_ID, {
      get: () => provider,
      configurable: false,
      enumerable: true,
    });
  } catch (e) {
    console.error('[Midnight Wallet] inject failed:', e);
  }
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', inject);
} else {
  inject();
}
