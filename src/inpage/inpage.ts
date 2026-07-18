import { Buffer } from 'buffer';
globalThis.Buffer = Buffer;

const WALLET_ID = 'midnight-wallet';

interface PendingRequest {
  resolve: (value: any) => void;
  reject: (reason: any) => void;
  timer: ReturnType<typeof setTimeout>;
}

const postMessage = (data: any): void => {
  window.postMessage(data, '*');
};

type ReqFn = (method: string, params?: any[], timeoutMs?: number) => Promise<any>;

class WalletAPI {
  private req: ReqFn;

  constructor(requestFn: ReqFn) {
    this.req = requestFn;
  }

  async state(): Promise<{ address: string; coinPublicKey: string; encryptionPublicKey: string }> {
    const [addr, shielded] = await Promise.all([this.req('getAddress'), this.req('getShieldedAddresses')]);
    return {
      address: addr.unshielded,
      coinPublicKey: shielded.coinPublicKey,
      encryptionPublicKey: shielded.encryptionPublicKey,
    };
  }

  private toHex(data: any): string {
    if (typeof data === 'string') return data;
    if (data instanceof Uint8Array) return Buffer.from(data).toString('hex');
    if (Array.isArray(data)) return Buffer.from(data).toString('hex');
    return String(data);
  }

  // -- Balance & Address --

  async getUnshieldedBalances(): Promise<Record<string, bigint>> {
    const r = await this.req('getBalance');
    return { NIGHT: BigInt(r.night), DUST: BigInt(r.dust) };
  }

  async getShieldedBalances(): Promise<Record<string, bigint>> {
    return {};
  }

  async getDustBalance(): Promise<{ cap: bigint; balance: bigint }> {
    const r = await this.req('getBalance');
    return { cap: BigInt(r.dust), balance: BigInt(r.dust) };
  }

  async getUnshieldedAddress(): Promise<{ unshieldedAddress: string }> {
    const r = await this.req('getAddress');
    return { unshieldedAddress: r.unshielded };
  }

  async getShieldedAddresses(): Promise<{
    shieldedAddress: string;
    shieldedCoinPublicKey: string;
    shieldedEncryptionPublicKey: string;
  }> {
    const shielded = await this.req('getShieldedAddresses');
    return {
      shieldedAddress: shielded.coinPublicKey,
      shieldedCoinPublicKey: shielded.coinPublicKey,
      shieldedEncryptionPublicKey: shielded.encryptionPublicKey,
    };
  }

  // -- Configuration --

  async getConfiguration(): Promise<{
    networkId: string;
    indexerUri: string;
    indexerWsUri: string;
    proverServerUri: string;
    substrateNodeUri: string;
  }> {
    return this.req('getConfiguration');
  }

  async serviceUriConfig(): Promise<{
    proofServerUri: string;
    indexerUri: string;
    indexerWsUri: string;
    nodeUri: string;
    networkId: string;
  }> {
    const config = await this.req('getConfiguration');
    return {
      proofServerUri: config.proverServerUri ?? '',
      indexerUri: config.indexerUri ?? '',
      indexerWsUri: config.indexerWsUri ?? '',
      nodeUri: config.substrateNodeUri ?? '',
      networkId: config.networkId ?? '',
    };
  }

  async getProvingProvider(zkConfigProvider?: any): Promise<any> {
    const self = this;
    return {
      check: async (serializedPreimage: Uint8Array, keyLocation: string) => {
        let zkConfig: any;
        try {
          zkConfig = await zkConfigProvider?.get?.(keyLocation);
        } catch {
          /* ZK config fetch is best-effort */
        }
        const result = await self.req('provingCheck', [
          {
            serializedPreimage: Array.from(serializedPreimage),
            keyLocation,
            zkConfig: zkConfig
              ? {
                  proverKey: Array.from(zkConfig.proverKey),
                  verifierKey: Array.from(zkConfig.verifierKey),
                  zkir: Array.from(zkConfig.zkir),
                }
              : null,
          },
        ]);
        return result.result.map((v: string | undefined | null) => (v != null ? BigInt(v) : undefined));
      },
      prove: async (serializedPreimage: Uint8Array, keyLocation: string, overwriteBindingInput?: bigint) => {
        let zkConfig: any;
        try {
          zkConfig = await zkConfigProvider?.get?.(keyLocation);
        } catch {
          /* ZK config fetch is best-effort */
        }
        const result = await self.req('provingProve', [
          {
            serializedPreimage: Array.from(serializedPreimage),
            keyLocation,
            overwriteBindingInput: overwriteBindingInput?.toString(),
            zkConfig: zkConfig
              ? {
                  proverKey: Array.from(zkConfig.proverKey),
                  verifierKey: Array.from(zkConfig.verifierKey),
                  zkir: Array.from(zkConfig.zkir),
                }
              : null,
          },
        ]);
        return new Uint8Array(result.result);
      },
    };
  }

  // -- Transaction Methods --

  async balanceTransaction(tx: string): Promise<{ tx: string }> {
    return this.req('balanceTransaction', [tx], 300000);
  }

  async balanceUnsealedTransaction(tx: string, _options?: any): Promise<{ tx: string }> {
    const result = await this.req('balanceUnsealedTransaction', [tx, _options], 300000);
    return { tx: this.toHex(result.tx) };
  }

  async balanceSealedTransaction(tx: string, _options?: any): Promise<{ tx: string }> {
    const result = await this.req('balanceSealedTransaction', [tx, _options], 300000);
    return { tx: this.toHex(result.tx) };
  }

  async makeTransfer(
    outputs: Array<{ kind: 'shielded' | 'unshielded'; type: string; recipient: string; value: bigint }>,
    options?: { ttl?: number },
  ): Promise<{ tx: string }> {
    const result = await this.req('makeTransfer', [outputs, options], 300000);
    return { tx: this.toHex(result.tx) };
  }

  async makeIntent(
    inputs: Array<{ kind: 'shielded' | 'unshielded'; type: string; value: bigint }>,
    outputs: Array<{ kind: 'shielded' | 'unshielded'; type: string; recipient: string; value: bigint }>,
    options: { ttl?: number },
  ): Promise<{ tx: string }> {
    const result = await this.req('makeIntent', [inputs, outputs, options], 300000);
    return { tx: this.toHex(result.tx) };
  }

  async submitTransaction(tx: string): Promise<void> {
    await this.req('submitTransaction', [tx], 120_000);
  }

  // -- Signing --

  async signData(data: string, _options?: { encoding?: string }): Promise<any> {
    return this.req('signData', [data, _options]);
  }

  // -- History & Status --

  async getTxHistory(page: number, size: number): Promise<
    Array<{
      hash: string;
      timestamp: Date;
      status: string;
      fees: bigint | null;
    }>
  > {
    return this.req('getTxHistory', [page, size]);
  }

  async getConnectionStatus(): Promise<{ connected: boolean; synced: boolean; networkId: string }> {
    return this.req('getConnectionStatus');
  }

  async hintUsage(_methodNames: string[]): Promise<void> {
    // noop — feature hinting not yet implemented
  }

  async disconnect(): Promise<void> {
    await this.req('disconnectDApp', [window.location.origin]);
  }

  // -- Generic Request (EIP-1193 style) --

  async request(args: { method: string; params?: any }): Promise<any> {
    return this.req(args.method, args.params ? [args.params] : []);
  }
}

class WalletProvider {
  readonly name = 'Midnight Wallet';
  readonly walletName = 'midnight-wallet';
  readonly apiVersion = '4.0.1';
  readonly rdns = 'com.midnight.wallet';
  readonly icon = '';

  private pending = new Map<string, PendingRequest>();
  private idCounter = 0;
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

  connect = async (_networkId?: string): Promise<WalletAPI> => {
    const status = await this.sendRequest('getStatus');
    if (!status.connected) {
      throw new Error('Wallet not initialized. Open the extension popup to set up your wallet.');
    }
    await this.sendRequest('connectDApp', [window.location.origin]);
    return new WalletAPI((method, params, timeoutMs) => this.sendRequest(method, params, timeoutMs));
  };

  enable = async (_networkId?: string): Promise<WalletAPI> => {
    return this.connect(_networkId);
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
    if (win.midnight[WALLET_ID]) return;
    const provider = new WalletProvider();
    Object.defineProperty(win.midnight, WALLET_ID, {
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
