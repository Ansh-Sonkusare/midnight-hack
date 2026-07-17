import { mnemonicToSeedSync, generateMnemonic } from '@scure/bip39';
import { wordlist } from '@scure/bip39/wordlists/english.js';
import * as Rx from 'rxjs';
import * as ledger from '@midnight-ntwrk/ledger-v8';
import { WalletFacade } from '@midnight-ntwrk/wallet-sdk-facade';
import { DustWallet } from '@midnight-ntwrk/wallet-sdk-dust-wallet';
import { HDWallet, Roles } from '@midnight-ntwrk/wallet-sdk-hd';
import { ShieldedWallet } from '@midnight-ntwrk/wallet-sdk-shielded';
import {
  createKeystore,
  InMemoryTransactionHistoryStorage,
  PublicKey,
  UnshieldedWallet,
} from '@midnight-ntwrk/wallet-sdk-unshielded-wallet';
import { UnshieldedAddress, MidnightBech32m, ShieldedAddress } from '@midnight-ntwrk/wallet-sdk-address-format';
import { CONFIG, NETWORK_ID } from './config';

function hexToBytes(hex: string): Uint8Array {
  const h = hex.startsWith('0x') ? hex.slice(2) : hex;
  const bytes = new Uint8Array(h.length / 2);
  for (let i = 0; i < h.length; i += 2) {
    bytes[i / 2] = parseInt(h.substring(i, i + 2), 16);
  }
  return bytes;
}

function bytesToHex(bytes: Uint8Array): string {
  let hex = '';
  for (const b of bytes) {
    hex += b.toString(16).padStart(2, '0');
  }
  return hex;
}

export interface WalletState {
  night: bigint;
  dust: bigint;
  address: string;
  isSynced: boolean;
}

export interface TxRecord {
  hash: string;
  type: 'sent' | 'received';
  amount: string;
  counterparty: string;
  timestamp: number;
}

export interface DesiredOutput {
  kind: 'shielded' | 'unshielded';
  type: string;
  recipient: string;
  value: bigint;
}

export interface DesiredInput {
  kind: 'shielded' | 'unshielded';
  type: string;
  value: bigint;
}

export interface HistoryEntry {
  hash: string;
  timestamp: Date;
  status: 'SUCCESS' | 'FAILURE' | 'PARTIAL_SUCCESS';
  fees: bigint | null;
  createdUtxos: Array<{ value: bigint; owner: string; tokenType: string }>;
  spentUtxos: Array<{ value: bigint; owner: string; tokenType: string }>;
}

export interface ConnectionStatus {
  connected: boolean;
  synced: boolean;
  networkId: string;
}

export class WalletManager {
  private facade: WalletFacade | null = null;
  private shieldedSecretKeys: ledger.ZswapSecretKeys | null = null;
  private dustSecretKey: ledger.DustSecretKey | null = null;
  private keystore: ReturnType<typeof createKeystore> | null = null;
  private seedHex: string = '';

  get isInitialized(): boolean {
    return this.facade !== null;
  }

  get address(): string {
    if (!this.keystore) return '';
    return this.keystore.getBech32Address().asString();
  }

  get shieldedCoinPublicKey(): string {
    if (!this.shieldedSecretKeys) return '';
    return this.shieldedSecretKeys.coinPublicKey;
  }

  get shieldedEncryptionPublicKey(): string {
    if (!this.shieldedSecretKeys) return '';
    return this.shieldedSecretKeys.encryptionPublicKey;
  }

  static isValidMnemonic(mnemonic: string): boolean {
    const words = mnemonic.trim().split(/\s+/);
    const wordCount = words.length;
    return wordCount === 12 || wordCount === 24;
  }

  static isValidHexSeed(hex: string): boolean {
    return /^[0-9a-fA-F]{64}$/.test(hex.trim());
  }

  static seedFromMnemonic(mnemonic: string): string {
    const seedBytes = mnemonicToSeedSync(mnemonic.trim(), '').subarray(0, 32);
    return bytesToHex(seedBytes);
  }

  static generateMnemonic(bits: 128 | 256 = 256): string {
    return generateMnemonic(wordlist, bits);
  }

  async initFromSeed(seedHex: string): Promise<void> {
    await this.destroy();
    this.seedHex = seedHex;
    await this.buildWallet();
  }

  private async buildWallet(): Promise<void> {
    const seedBytes = hexToBytes(this.seedHex);
    const hdResult = HDWallet.fromSeed(seedBytes);
    if (hdResult.type !== 'seedOk') {
      throw new Error('Failed to initialize HD wallet from seed');
    }

    const derived = hdResult.hdWallet
      .selectAccount(0)
      .selectRoles([Roles.Zswap, Roles.NightExternal, Roles.Dust])
      .deriveKeysAt(0);

    if (derived.type !== 'keysDerived') {
      throw new Error('Failed to derive wallet keys');
    }

    hdResult.hdWallet.clear();

    this.shieldedSecretKeys = ledger.ZswapSecretKeys.fromSeed(derived.keys[Roles.Zswap]);
    this.dustSecretKey = ledger.DustSecretKey.fromSeed(derived.keys[Roles.Dust]);
    this.keystore = createKeystore(derived.keys[Roles.NightExternal], NETWORK_ID);

    const configuration = {
      networkId: NETWORK_ID,
      indexerClientConnection: {
        indexerHttpUrl: CONFIG.indexer,
        indexerWsUrl: CONFIG.indexerWS,
      },
      provingServerUrl: new URL(CONFIG.proofServer),
      relayURL: new URL(CONFIG.node.replace(/^http/, 'ws')),
      costParameters: {
        additionalFeeOverhead: 10_000n,
        feeBlocksMargin: 5,
      },
      txHistoryStorage: new InMemoryTransactionHistoryStorage(),
    };

    this.facade = await WalletFacade.init({
      configuration,
      shielded: (cfg) => ShieldedWallet(cfg).startWithSecretKeys(this.shieldedSecretKeys!),
      unshielded: (cfg) =>
        UnshieldedWallet(cfg).startWithPublicKey(PublicKey.fromKeyStore(this.keystore!)),
      dust: (cfg) =>
        DustWallet(cfg).startWithSecretKey(
          this.dustSecretKey!,
          ledger.LedgerParameters.initialParameters().dust,
        ),
    });

    await this.facade.start(this.shieldedSecretKeys, this.dustSecretKey);
  }

  async waitForSync(): Promise<WalletState> {
    if (!this.facade || !this.keystore) {
      throw new Error('Wallet not initialized');
    }

    const state = await Rx.firstValueFrom(
      this.facade.state().pipe(
        Rx.throttleTime(5000),
        Rx.filter((s: any) => s.isSynced),
      ),
    );

    const night = state.unshielded.balances[ledger.unshieldedToken().raw] ?? 0n;
    const dust = state.dust.balance(new Date());

    return {
      night,
      dust,
      address: this.keystore.getBech32Address().asString(),
      isSynced: true,
    };
  }

  async getBalance(): Promise<{ night: bigint; dust: bigint }> {
    if (!this.facade) throw new Error('Wallet not initialized');
    const state = await Rx.firstValueFrom(
      this.facade.state().pipe(Rx.filter((s: any) => s.isSynced)),
    );
    return {
      night: state.unshielded.balances[ledger.unshieldedToken().raw] ?? 0n,
      dust: state.dust.balance(new Date()),
    };
  }

  private async ensureDustSetup(): Promise<void> {
    if (!this.facade || !this.keystore || !this.shieldedSecretKeys || !this.dustSecretKey) {
      throw new Error('Wallet not initialized');
    }

    const state = await Rx.firstValueFrom(
      this.facade.state().pipe(Rx.filter((s: any) => s.isSynced)),
    );

    const registered = state.unshielded.availableCoins.some(
      (c: any) => c.meta?.registeredForDustGeneration,
    );
    if (registered) return;

    const unregistered = state.unshielded.availableCoins.filter(
      (c: any) => !c.meta?.registeredForDustGeneration,
    );
    if (unregistered.length === 0) {
      throw new Error('No NIGHT UTXOs available for DUST generation');
    }

    const recipe = await this.facade.registerNightUtxosForDustGeneration(
      unregistered,
      this.keystore.getPublicKey(),
      (p) => this.keystore!.signData(p),
    );
    await this.facade.submitTransaction(await this.facade.finalizeRecipe(recipe));
  }

  async generateDust(): Promise<bigint> {
    if (!this.facade || !this.keystore || !this.shieldedSecretKeys || !this.dustSecretKey) {
      throw new Error('Wallet not initialized');
    }

    await this.ensureDustSetup();

    const state = await Rx.firstValueFrom(
      this.facade.state().pipe(
        Rx.throttleTime(5000),
        Rx.filter((s: any) => s.isSynced),
        Rx.filter((s: any) => s.dust.balance(new Date()) > 0n),
      ),
    );

    return state.dust.balance(new Date());
  }

  async sendNight(toAddress: string, amount: bigint): Promise<string> {
    if (!this.facade || !this.keystore || !this.shieldedSecretKeys || !this.dustSecretKey) {
      throw new Error('Wallet not initialized');
    }

    const state = await Rx.firstValueFrom(
      this.facade.state().pipe(Rx.filter((s: any) => s.isSynced)),
    );

    if (state.dust.balance(new Date()) === 0n) {
      await this.generateDust();
    }

    const parsed = MidnightBech32m.parse(toAddress);
    const receiverAddress = UnshieldedAddress.codec.decode(NETWORK_ID, parsed);
    const ttl = new Date(Date.now() + 30 * 60 * 1000);

    const recipe = await this.facade.transferTransaction(
      [
        {
          type: 'unshielded',
          outputs: [
            {
              type: ledger.unshieldedToken().raw,
              receiverAddress,
              amount,
            },
          ],
        },
      ],
      {
        shieldedSecretKeys: this.shieldedSecretKeys,
        dustSecretKey: this.dustSecretKey,
      },
      { ttl, payFees: true },
    );

    const signedRecipe = await this.facade.signRecipe(recipe, (p) =>
      this.keystore!.signData(p),
    );

    const finalizedTx = await this.facade.finalizeRecipe(signedRecipe);
    return await this.facade.submitTransaction(finalizedTx);
  }

  async balanceTransaction(tx: string | Uint8Array): Promise<string> {
    if (!this.facade || !this.keystore || !this.shieldedSecretKeys || !this.dustSecretKey) {
      throw new Error('Wallet not initialized');
    }

    try { await this.ensureDustSetup(); } catch {}

    const bytes = typeof tx === 'string' ? hexToBytes(tx) : tx;
    const ttl = new Date(Date.now() + 3_600_000);
    const sk = { shieldedSecretKeys: this.shieldedSecretKeys, dustSecretKey: this.dustSecretKey };

    const signatures = ['signature', 'no-signature'] as const;
    const proofs = ['proof', 'pre-proof', 'no-proof'] as const;
    const bindings = ['binding', 'pre-binding', 'no-binding'] as const;
    const combos: [string, string, string][] = [];
    for (const sig of signatures) {
      for (const proof of proofs) {
        for (const bind of bindings) {
          combos.push([sig, proof, bind]);
        }
      }
    }

    let lastErr: string = '';
    for (const [sig, proof, bind] of combos) {
      let d: any;
      try {
        d = ledger.Transaction.deserialize(sig, proof, bind, bytes);
      } catch {
        continue;
      }

      const tries: Array<() => Promise<any>> = [];
      const optsList: any[] = [
        { ttl, tokenKindsToBalance: 'all' },
        { ttl },
        { ttl, tokenKindsToBalance: [ledger.unshieldedToken().raw] },
      ];
      if (proof === 'proof' && bind === 'binding') {
        for (const o of optsList) tries.push(() => this.facade!.balanceFinalizedTransaction(d, sk, o));
      }
      if (proof === 'proof') {
        for (const o of optsList) tries.push(() => this.facade!.balanceUnboundTransaction(d, sk, o));
      }
      if (proof === 'pre-proof' || proof === 'no-proof') {
        for (const o of optsList) tries.push(() => this.facade!.balanceUnprovenTransaction(d, sk, o));
      }

      for (const balance of tries) {
        try {
          const r = await balance();
          const signed = await this.facade.signRecipe(r, (p) => this.keystore!.signData(p));
          return bytesToHex((await this.facade.finalizeRecipe(signed)).serialize());
        } catch (e: any) {
          lastErr = `[${sig},${proof},${bind}] bal: ${e?.message ?? e}`;
          if (e?.message?.includes('No balancing') || e?.message?.includes('Insufficient Funds')) {
            if (bind === 'binding' || (!('bind' in d) && proof === 'proof')) {
              return bytesToHex(d.serialize());
            }
            if (typeof d.bind === 'function') {
              try { return bytesToHex(d.bind().serialize()); } catch (e2: any) { lastErr += ` | bind: ${e2.message}`; }
            }
            try {
              const r = { type: 'UNPROVEN_TRANSACTION', transaction: d } as any;
              const signed = await this.facade.signRecipe(r, (p) => this.keystore!.signData(p));
              return bytesToHex((await this.facade.finalizeRecipe(signed)).serialize());
            } catch (e3: any) { lastErr += ` | prove: ${e3.message}`; }
          }
        }
      }
    }

    throw new Error(`Could not deserialize or balance transaction with any known type. Last attempt: ${lastErr}`);
  }

  async submitTransaction(tx: string | Uint8Array): Promise<string> {
    if (!this.facade) throw new Error('Wallet not initialized');
    const bytes = typeof tx === 'string' ? hexToBytes(tx) : tx;
    const deserialized = ledger.Transaction.deserialize('signature', 'proof', 'binding', bytes);
    return this.facade.submitTransaction(deserialized);
  }

  async signData(data: Uint8Array): Promise<string> {
    if (!this.keystore) throw new Error('Wallet not initialized');
    const signature = this.keystore.signData(data);
    return bytesToHex(new Uint8Array(signature));
  }

  async makeTransfer(
    desiredOutputs: DesiredOutput[],
    options?: { ttl?: Date },
  ): Promise<{ tx: string }> {
    if (!this.facade || !this.keystore || !this.shieldedSecretKeys || !this.dustSecretKey) {
      throw new Error('Wallet not initialized');
    }

    const ttl = options?.ttl ?? new Date(Date.now() + 3_600_000);
    let state = await Rx.firstValueFrom(
      this.facade.state().pipe(Rx.filter((s: any) => s.isSynced)),
    );

    if (state.dust.balance(new Date()) === 0n) {
      await this.generateDust();
      state = await Rx.firstValueFrom(
        this.facade.state().pipe(Rx.filter((s: any) => s.isSynced)),
      );
    }

    const unshieldedOutputs = desiredOutputs.filter(o => o.kind === 'unshielded');
    const shieldedOutputs = desiredOutputs.filter(o => o.kind === 'shielded');

    const recipe = await this.facade.transferTransaction(
      [
        ...(unshieldedOutputs.length > 0
          ? [
              {
                type: 'unshielded' as const,
                outputs: unshieldedOutputs.map(o => ({
                  type: o.type,
                  receiverAddress: UnshieldedAddress.codec.decode(
                    NETWORK_ID,
                    MidnightBech32m.parse(o.recipient),
                  ),
                  amount: o.value,
                })),
              },
            ]
          : []),
        ...(shieldedOutputs.length > 0
          ? [
              {
                type: 'shielded' as const,
                outputs: shieldedOutputs.map(o => ({
                  type: o.type,
                  receiverAddress: ShieldedAddress.codec.decode(
                    NETWORK_ID,
                    MidnightBech32m.parse(o.recipient),
                  ),
                  amount: o.value,
                })),
              },
            ]
          : []),
      ],
      { shieldedSecretKeys: this.shieldedSecretKeys, dustSecretKey: this.dustSecretKey },
      { ttl, payFees: true },
    );

    const signedRecipe = await this.facade.signRecipe(recipe, (p) =>
      this.keystore!.signData(p),
    );

    const finalizedTx = await this.facade.finalizeRecipe(signedRecipe);
    return { tx: bytesToHex(finalizedTx.serialize()) };
  }

  async makeIntent(
    desiredInputs: DesiredInput[],
    desiredOutputs: DesiredOutput[],
    options?: { ttl?: Date },
  ): Promise<{ tx: string }> {
    if (!this.facade || !this.keystore || !this.shieldedSecretKeys || !this.dustSecretKey) {
      throw new Error('Wallet not initialized');
    }

    const ttl = options?.ttl ?? new Date(Date.now() + 3_600_000);
    let state = await Rx.firstValueFrom(
      this.facade.state().pipe(Rx.filter((s: any) => s.isSynced)),
    );

    if (state.dust.balance(new Date()) === 0n) {
      await this.generateDust();
      state = await Rx.firstValueFrom(
        this.facade.state().pipe(Rx.filter((s: any) => s.isSynced)),
      );
    }

    const swapInputs: { shielded?: Record<string, bigint>; unshielded?: Record<string, bigint> } =
      {};
    const shieldedInputs = desiredInputs.filter(i => i.kind === 'shielded');
    const unshieldedInputs = desiredInputs.filter(i => i.kind === 'unshielded');

    if (shieldedInputs.length > 0) {
      swapInputs.shielded = {};
      for (const i of shieldedInputs) {
        swapInputs.shielded[i.type] = (swapInputs.shielded[i.type] ?? 0n) + i.value;
      }
    }
    if (unshieldedInputs.length > 0) {
      swapInputs.unshielded = {};
      for (const i of unshieldedInputs) {
        swapInputs.unshielded[i.type] = (swapInputs.unshielded[i.type] ?? 0n) + i.value;
      }
    }

    const unshieldedOutputs = desiredOutputs.filter(o => o.kind === 'unshielded');
    const shieldedOutputs = desiredOutputs.filter(o => o.kind === 'shielded');

    const recipe = await this.facade.initSwap(
      swapInputs,
      [
        ...(unshieldedOutputs.length > 0
          ? [
              {
                type: 'unshielded' as const,
                outputs: unshieldedOutputs.map(o => ({
                  type: o.type,
                  receiverAddress: UnshieldedAddress.codec.decode(
                    NETWORK_ID,
                    MidnightBech32m.parse(o.recipient),
                  ),
                  amount: o.value,
                })),
              },
            ]
          : []),
        ...(shieldedOutputs.length > 0
          ? [
              {
                type: 'shielded' as const,
                outputs: shieldedOutputs.map(o => ({
                  type: o.type,
                  receiverAddress: ShieldedAddress.codec.decode(
                    NETWORK_ID,
                    MidnightBech32m.parse(o.recipient),
                  ),
                  amount: o.value,
                })),
              },
            ]
          : []),
      ],
      { shieldedSecretKeys: this.shieldedSecretKeys, dustSecretKey: this.dustSecretKey },
      { ttl, payFees: true },
    );

    const signedRecipe = await this.facade.signRecipe(recipe, (p) =>
      this.keystore!.signData(p),
    );

    const finalizedTx = await this.facade.finalizeRecipe(signedRecipe);
    return { tx: bytesToHex(finalizedTx.serialize()) };
  }

  async balanceSealedTransaction(
    tx: string,
    options?: { ttl?: Date },
  ): Promise<{ tx: string }> {
    if (!this.facade || !this.keystore || !this.shieldedSecretKeys || !this.dustSecretKey) {
      throw new Error('Wallet not initialized');
    }

    try { await this.ensureDustSetup(); } catch {}

    const bytes = hexToBytes(tx);
    const ttl = options?.ttl ?? new Date(Date.now() + 3_600_000);
    const sk = { shieldedSecretKeys: this.shieldedSecretKeys, dustSecretKey: this.dustSecretKey };

    const optsList: any[] = [
      { ttl, tokenKindsToBalance: 'all' },
      { ttl },
      { ttl, tokenKindsToBalance: [ledger.unshieldedToken().raw] },
    ];

    for (const [bindMark, balancer] of [
      ['binding', 'balanceFinalizedTransaction' as const],
      ['pre-binding', 'balanceUnboundTransaction' as const],
    ] as const) {
      let d: any;
      try {
        d = ledger.Transaction.deserialize('signature', 'proof', bindMark, bytes);
      } catch {
        continue;
      }
      for (const opts of optsList) {
        try {
          const r = await this.facade[balancer](d, sk, opts);
          const signed = await this.facade.signRecipe(r, (p) => this.keystore!.signData(p));
          return { tx: bytesToHex((await this.facade.finalizeRecipe(signed)).serialize()) };
        } catch (e: any) {
          if (e?.message?.includes('No balancing transaction was created')) {
            if (bindMark === 'binding') {
              return { tx: bytesToHex(d.serialize()) };
            }
            if (typeof d.bind === 'function') {
              return { tx: bytesToHex(d.bind().serialize()) };
            }
          }
        }
      }
    }

    throw new Error('Could not deserialize or balance sealed transaction');
  }

  async balanceUnsealedTransaction(
    tx: string,
    options?: { ttl?: Date },
  ): Promise<{ tx: string }> {
    if (!this.facade || !this.keystore || !this.shieldedSecretKeys || !this.dustSecretKey) {
      throw new Error('Wallet not initialized');
    }

    try { await this.ensureDustSetup(); } catch {}

    const bytes = hexToBytes(tx);
    const ttl = options?.ttl ?? new Date(Date.now() + 3_600_000);
    const sk = { shieldedSecretKeys: this.shieldedSecretKeys, dustSecretKey: this.dustSecretKey };

    const signatures = ['signature', 'no-signature'] as const;
    const proofs = ['proof', 'pre-proof', 'no-proof'] as const;
    const bindings = ['binding', 'pre-binding', 'no-binding'] as const;
    const combos: [string, string, string, string][] = [];
    for (const sig of signatures) {
      for (const proof of proofs) {
        for (const bind of bindings) {
          let balancer: string;
          if (proof === 'proof' && bind === 'binding') balancer = 'balanceFinalizedTransaction';
          else if (proof === 'proof') balancer = 'balanceUnboundTransaction';
          else balancer = 'balanceUnprovenTransaction';
          combos.push([sig, proof, bind, balancer]);
        }
      }
    }

    let lastErr = '';
    for (const [sig, proof, bind, balancer] of combos) {
      let d: any;
      try {
        d = ledger.Transaction.deserialize(sig, proof, bind, bytes);
      } catch {
        continue;
      }
      const optsList: any[] = [
        { ttl, tokenKindsToBalance: 'all' },
        { ttl },
        { ttl, tokenKindsToBalance: [ledger.unshieldedToken().raw] },
      ];
      for (const opts of optsList) {
        try {
          const r = await this.facade[balancer as keyof typeof this.facade](d as any, sk, opts);
          const signed = await this.facade.signRecipe(r as any, (p) => this.keystore!.signData(p));
          const finalizedTx = await this.facade.finalizeRecipe(signed);
          return { tx: bytesToHex(finalizedTx.serialize()) };
        } catch (e: any) {
          lastErr = `[${sig},${proof},${bind}] opts:${JSON.stringify(opts)} bal: ${e?.message ?? e}`;
          if (e?.message?.includes('No balancing') || e?.message?.includes('Insufficient Funds')) {
            if (bind === 'binding') {
              return { tx: bytesToHex(d.serialize()) };
            }
            if (typeof d.bind === 'function') {
              try { return { tx: bytesToHex(d.bind().serialize()) }; } catch (e2: any) { lastErr += ` | bind: ${e2.message}`; }
            }
            try {
              const r = { type: 'UNPROVEN_TRANSACTION', transaction: d } as any;
              const signed = await this.facade.signRecipe(r, (p) => this.keystore!.signData(p));
              return { tx: bytesToHex((await this.facade.finalizeRecipe(signed)).serialize()) };
            } catch (e3: any) { lastErr += ` | prove: ${e3.message}`; }
          }
        }
      }
    }

    throw new Error(`Could not deserialize or balance transaction with any known type. Last attempt: ${lastErr}`);
  }

  async getTxHistory(page: number, size: number): Promise<HistoryEntry[]> {
    if (!this.facade) throw new Error('Wallet not initialized');

    const state = await Rx.firstValueFrom(
      this.facade.state().pipe(Rx.filter((s: any) => s.isSynced)),
    );

    const all: HistoryEntry[] = [];
    const iterator = state.unshielded.transactionHistory.getAll();
    for await (const entry of iterator) {
      all.push({
        hash: entry.hash,
        timestamp: entry.timestamp,
        status: entry.status,
        fees: entry.fees,
        createdUtxos: entry.createdUtxos.map(u => ({
          value: u.value,
          owner: u.owner,
          tokenType: u.tokenType,
        })),
        spentUtxos: entry.spentUtxos.map(u => ({
          value: u.value,
          owner: u.owner,
          tokenType: u.tokenType,
        })),
      });
    }

    all.sort((a, b) => b.timestamp.getTime() - a.timestamp.getTime());
    const start = page * size;
    return all.slice(start, start + size);
  }

  getConnectionStatus(): ConnectionStatus {
    return {
      connected: this.isInitialized,
      synced: this.isInitialized,
      networkId: NETWORK_ID,
    };
  }

  async destroy(): Promise<void> {
    if (this.facade) {
      try {
        await this.facade.stop();
      } catch {
        // ignore stop errors
      }
      this.facade = null;
    }
    this.shieldedSecretKeys = null;
    this.dustSecretKey = null;
    this.keystore = null;
    this.seedHex = '';
  }
}
