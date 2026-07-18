import { mnemonicToSeedSync, generateMnemonic } from '@scure/bip39';
import { wordlist } from '@scure/bip39/wordlists/english.js';
import * as Rx from 'rxjs';
import * as ledger from '@midnight-ntwrk/ledger-v8';
import { setNetworkId } from '@midnight-ntwrk/midnight-js-network-id';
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
import { resolveConfig, NETWORK_ID, STORAGE_KEYS } from './config';
import type { AccountMeta, VaultMeta } from './config';
import { makeContractProviders } from './vault';

function hexToBytes(hex: string): Uint8Array {
  const h = hex.startsWith('0x') ? hex.slice(2) : hex;
  const bytes = new Uint8Array(h.length / 2);
  for (let i = 0; i < h.length; i += 2) {
    bytes[i / 2] = parseInt(h.substring(i, i + 2), 16);
  }
  return bytes;
}

function randomAccountName(): string {
  const adjectives = [
    'Bold', 'Calm', 'Dark', 'Fast', 'Grand', 'Hidden', 'Iron', 'Jade',
    'Keen', 'Lunar', 'Misty', 'Noble', 'Oak', 'Pale', 'Quiet', 'Rapid',
    'Silk', 'Steel', 'Swift', 'Wild', 'Amber', 'Bright', 'Crystal', 'Deep',
    'Echo', 'Frost', 'Golden', 'Hollow', 'Ivory', 'Kind', 'Lucid', 'Mellow',
  ];
  const nouns = [
    'Axe', 'Bear', 'Cave', 'Dawn', 'Edge', 'Fang', 'Glen', 'Hawk',
    'Isle', 'Jade', 'Key', 'Lion', 'Mist', 'Nest', 'Onyx', 'Peak',
    'Quill', 'Reef', 'Star', 'Tide', 'Urn', 'Vale', 'Wolf', 'Yard',
    'Arc', 'Bloom', 'Crag', 'Dune', 'Ember', 'Flux', 'Gust', 'Harbor',
  ];
  const adj = adjectives[Math.floor(Math.random() * adjectives.length)];
  const noun = nouns[Math.floor(Math.random() * nouns.length)];
  return `${adj} ${noun}`;
}

function bytesToHex(bytes: Uint8Array): string {
  let hex = '';
  for (const b of bytes) {
    hex += b.toString(16).padStart(2, '0');
  }
  return hex;
}

function normalizeAddress(address: string): string {
  const cleanHex = address.startsWith('0x') ? address.slice(2) : address;
  if (/^[0-9a-fA-F]{64}$/.test(cleanHex)) {
    const bytes = hexToBytes(cleanHex);
    const addr = new UnshieldedAddress(Buffer.from(bytes));
    const result = MidnightBech32m.encode(NETWORK_ID, addr).asString();
    log(`normalizeAddress: converted hex address ${address} to Bech32m: ${result}`);
    return result;
  }
  return address;
}

function signTransactionIntents(
  tx: { intents?: Map<number, any> } | undefined,
  signFn: (payload: Uint8Array) => any,
  proofMarker: 'proof' | 'pre-proof',
): void {
  if (!tx?.intents || tx.intents.size === 0) return;

  for (const segment of tx.intents.keys()) {
    const intent = tx.intents.get(segment);
    if (!intent) continue;

    const cloned = ledger.Intent.deserialize('signature', proofMarker, 'pre-binding', intent.serialize());
    const signature = signFn(cloned.signatureData(segment));

    if (cloned.fallibleUnshieldedOffer) {
      const sigs = cloned.fallibleUnshieldedOffer.inputs.map(
        (_: ledger.UtxoSpend, i: number) => cloned.fallibleUnshieldedOffer!.signatures.at(i) ?? signature,
      );
      cloned.fallibleUnshieldedOffer = cloned.fallibleUnshieldedOffer.addSignatures(sigs);
    }

    if (cloned.guaranteedUnshieldedOffer) {
      const sigs = cloned.guaranteedUnshieldedOffer.inputs.map(
        (_: ledger.UtxoSpend, i: number) => cloned.guaranteedUnshieldedOffer!.signatures.at(i) ?? signature,
      );
      cloned.guaranteedUnshieldedOffer = cloned.guaranteedUnshieldedOffer.addSignatures(sigs);
    }

    tx.intents.set(segment, cloned);
  }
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

function log(...args: any[]) {
  console.log('[Wallet]', ...args);
}

function logError(...args: any[]) {
  console.error('[Wallet]', ...args);
}

export class WalletManager {
  private facade: WalletFacade | null = null;
  private shieldedSecretKeys: ledger.ZswapSecretKeys | null = null;
  private dustSecretKey: ledger.DustSecretKey | null = null;
  private keystore: ReturnType<typeof createKeystore> | null = null;
  private seedHex: string = '';
  private currentAccountIndex: number = 0;
  private activeAccountSeedHex: string = '';

  get isInitialized(): boolean {
    return this.facade !== null;
  }

  get seedHexValue(): string {
    return this.activeAccountSeedHex || this.seedHex;
  }

  get activeAccountIndex(): number {
    return this.currentAccountIndex;
  }

  async ensureDefaultAccount(): Promise<void> {
    const result = await chrome.storage.local.get(STORAGE_KEYS.ACCOUNTS);
    const accounts: AccountMeta[] = result[STORAGE_KEYS.ACCOUNTS];
    if (!accounts || accounts.length === 0) {
      await chrome.storage.local.set({
        [STORAGE_KEYS.ACCOUNTS]: [{ index: 0, name: randomAccountName() }],
        [STORAGE_KEYS.ACTIVE_ACCOUNT]: 0,
      });
    }
  }

  static async listStoredAccounts(): Promise<AccountMeta[]> {
    const result = await chrome.storage.local.get(STORAGE_KEYS.ACCOUNTS);
    return (result[STORAGE_KEYS.ACCOUNTS] as AccountMeta[]) ?? [];
  }

  static async getActiveAccountIndex(): Promise<number> {
    const result = await chrome.storage.local.get(STORAGE_KEYS.ACTIVE_ACCOUNT);
    return (result[STORAGE_KEYS.ACTIVE_ACCOUNT] as number) ?? 0;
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

  async initFromSeed(seedHex: string, accountIndex: number = 0): Promise<void> {
    log(`initFromSeed: account=${accountIndex}, seed=${seedHex.slice(0, 8)}...`);
    await this.destroy();
    this.seedHex = seedHex;
    this.currentAccountIndex = accountIndex;
    await this.buildWallet(accountIndex);
  }

  private async buildWallet(accountIndex: number = 0): Promise<void> {
    log(`buildWallet: deriving keys for account ${accountIndex}`);
    const seedBytes = hexToBytes(this.seedHex);
    const hdResult = HDWallet.fromSeed(seedBytes);
    if (hdResult.type !== 'seedOk') {
      logError('buildWallet: HDWallet.fromSeed failed');
      throw new Error('Failed to initialize HD wallet from seed');
    }

    const derived = hdResult.hdWallet
      .selectAccount(accountIndex)
      .selectRoles([Roles.Zswap, Roles.NightExternal, Roles.Dust])
      .deriveKeysAt(0);

    if (derived.type !== 'keysDerived') {
      logError('buildWallet: deriveKeysAt failed');
      throw new Error('Failed to derive wallet keys');
    }

    hdResult.hdWallet.clear();

    this.shieldedSecretKeys = ledger.ZswapSecretKeys.fromSeed(derived.keys[Roles.Zswap]);
    this.dustSecretKey = ledger.DustSecretKey.fromSeed(derived.keys[Roles.Dust]);
    this.keystore = createKeystore(derived.keys[Roles.NightExternal], NETWORK_ID);
    this.activeAccountSeedHex = bytesToHex(derived.keys[Roles.NightExternal]);

    const cfg = resolveConfig();
    log(`buildWallet: indexer=${cfg.indexer}, node=${cfg.node}, proofServer=${cfg.proofServer}`);
    const configuration = {
      networkId: cfg.networkId,
      indexerClientConnection: {
        indexerHttpUrl: cfg.indexer,
        indexerWsUrl: cfg.indexerWS,
      },
      provingServerUrl: new URL(cfg.proofServer),
      relayURL: new URL(cfg.node.replace(/^http/, 'ws')),
      costParameters: {
        additionalFeeOverhead: 10_000n,
        feeBlocksMargin: 5,
      },
      txHistoryStorage: new InMemoryTransactionHistoryStorage(),
    };

    log('buildWallet: initializing WalletFacade...');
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

    log('buildWallet: starting WalletFacade...');
    await this.facade.start(this.shieldedSecretKeys, this.dustSecretKey);
    log('buildWallet: WalletFacade started');
  }

  async waitForSync(): Promise<WalletState> {
    if (!this.facade || !this.keystore) {
      throw new Error('Wallet not initialized');
    }

    log('waitForSync: waiting for first synced state...');
    const state = await Rx.firstValueFrom(
      this.facade.state().pipe(
        Rx.throttleTime(5000),
        Rx.filter((s: any) => {
          const synced = s.isSynced;
          if (!synced) log('waitForSync: not synced yet, waiting...');
          return synced;
        }),
      ),
    );
    log('waitForSync: synced');

    const night = state.unshielded.balances[ledger.unshieldedToken().raw] ?? 0n;
    const dust = state.dust.balance(new Date());
    log(`waitForSync: night=${night}, dust=${dust}`);

    return {
      night,
      dust,
      address: this.keystore.getBech32Address().asString(),
      isSynced: true,
    };
  }

  async getBalance(): Promise<{ night: bigint; dust: bigint }> {
    if (!this.facade) throw new Error('Wallet not initialized');
    log('getBalance: waiting for synced state...');
    const state = await Rx.firstValueFrom(
      this.facade.state().pipe(Rx.filter((s: any) => s.isSynced)),
    );
    const night = state.unshielded.balances[ledger.unshieldedToken().raw] ?? 0n;
    const dust = state.dust.balance(new Date());
    log(`getBalance: night=${night}, dust=${dust}`);
    return { night, dust };
  }

  private async ensureDustSetup(): Promise<void> {
    if (!this.facade || !this.keystore || !this.shieldedSecretKeys || !this.dustSecretKey) {
      throw new Error('Wallet not initialized');
    }

    log('ensureDustSetup: waiting for synced state...');
    const state = await Rx.firstValueFrom(
      this.facade.state().pipe(Rx.filter((s: any) => s.isSynced)),
    );

    const registered = state.unshielded.availableCoins.some(
      (c: any) => c.meta?.registeredForDustGeneration,
    );
    if (registered) {
      log('ensureDustSetup: already registered for DUST');
      return;
    }

    const unregistered = state.unshielded.availableCoins.filter(
      (c: any) => !c.meta?.registeredForDustGeneration,
    );
    log(`ensureDustSetup: ${unregistered.length} unregistered UTXOs`);
    if (unregistered.length === 0) {
      throw new Error('No NIGHT UTXOs available for DUST generation');
    }

    log('ensureDustSetup: registering UTXOs for DUST generation...');
    const recipe = await this.facade.registerNightUtxosForDustGeneration(
      unregistered,
      this.keystore.getPublicKey(),
      (p) => this.keystore!.signData(p),
    );
    log('ensureDustSetup: submitting DUST registration tx...');
    await this.facade.submitTransaction(await this.facade.finalizeRecipe(recipe));
    log('ensureDustSetup: DUST registration tx submitted');
  }

  async generateDust(): Promise<bigint> {
    if (!this.facade || !this.keystore || !this.shieldedSecretKeys || !this.dustSecretKey) {
      throw new Error('Wallet not initialized');
    }

    log('generateDust: starting...');
    await this.ensureDustSetup();

    log('generateDust: waiting for DUST balance > 0...');
    const state = await Rx.firstValueFrom(
      this.facade.state().pipe(
        Rx.throttleTime(5000),
        Rx.filter((s: any) => s.isSynced),
        Rx.filter((s: any) => {
          const hasDust = s.dust.balance(new Date()) > 0n;
          if (!hasDust) log('generateDust: no DUST yet, waiting...');
          return hasDust;
        }),
      ),
    );

    const balance = state.dust.balance(new Date());
    log(`generateDust: done, balance=${balance}`);
    return balance;
  }

  async sendNight(toAddress: string, amount: bigint): Promise<string> {
    log(`sendNight: to=${toAddress.slice(0, 20)}..., amount=${amount}`);
    if (!this.facade || !this.keystore || !this.shieldedSecretKeys || !this.dustSecretKey) {
      throw new Error('Wallet not initialized');
    }

    log('sendNight: waiting for sync...');
    const state = await Rx.firstValueFrom(
      this.facade.state().pipe(Rx.filter((s: any) => s.isSynced)),
    );
    log(`sendNight: synced, dust=${state.dust.balance(new Date())}`);

    if (state.dust.balance(new Date()) === 0n) {
      log('sendNight: no DUST, generating...');
      await this.generateDust();
      log('sendNight: DUST generated');
    }

    const normalized = normalizeAddress(toAddress);
    const parsed = MidnightBech32m.parse(normalized);
    const receiverAddress = UnshieldedAddress.codec.decode(NETWORK_ID, parsed);
    const ttl = new Date(Date.now() + 30 * 60 * 1000);

    log('sendNight: creating transferTransaction...');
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
    log('sendNight: transferTransaction created');

    log('sendNight: signing recipe...');
    const signedRecipe = await this.facade.signRecipe(recipe, (p) =>
      this.keystore!.signData(p),
    );
    log('sendNight: recipe signed');

    log('sendNight: finalizing (this calls the proof server)...');
    const finalizedTx = await Promise.race([
      this.facade.finalizeRecipe(signedRecipe),
      new Promise<any>((_, reject) =>
        setTimeout(() => reject(new Error('Proof generation timed out after 60s. Check Settings > Network Configuration > Check Connectivity to verify your proof server (localhost:6300).')), 60_000),
      ),
    ]);
    log('sendNight: finalized');
    log('sendNight: submitting... (node at ' + resolveConfig().node + ')');
    const txHash = await Promise.race([
      this.facade.submitTransaction(finalizedTx),
      new Promise<string>((_, reject) =>
        setTimeout(() => reject(new Error('Transaction submission timed out after 60s. The node at ' + resolveConfig().node + ' (ws://) is not responding.')), 60_000),
      ),
    ]);
    log(`sendNight: done, txHash=${txHash}`);
    return txHash;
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
                    MidnightBech32m.parse(normalizeAddress(o.recipient)),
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
                    MidnightBech32m.parse(normalizeAddress(o.recipient)),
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
    this.currentAccountIndex = 0;
    this.activeAccountSeedHex = '';
  }

  // --- Account management ---

  async getAccounts(): Promise<AccountMeta[]> {
    return WalletManager.listStoredAccounts();
  }

  async switchAccount(index: number): Promise<void> {
    const accounts = await this.getAccounts();
    const account = accounts.find((a) => a.index === index);
    if (!account) throw new Error(`Account ${index} not found`);
    if (index === this.currentAccountIndex && this.isInitialized) return;

    const seedHex = this.seedHex;
    if (!seedHex) throw new Error('No seed loaded');

    await this.destroy();
    this.seedHex = seedHex;
    this.currentAccountIndex = index;
    await this.buildWallet(index);

    await chrome.storage.local.set({ [STORAGE_KEYS.ACTIVE_ACCOUNT]: index });
  }

  async createAccount(name?: string): Promise<AccountMeta> {
    const accounts = await this.getAccounts();
    const nextIndex =
      accounts.length > 0 ? Math.max(...accounts.map((a) => a.index)) + 1 : 0;
    const newAccount: AccountMeta = {
      index: nextIndex,
      name: name ?? randomAccountName(),
    };
    accounts.push(newAccount);
    await chrome.storage.local.set({ [STORAGE_KEYS.ACCOUNTS]: accounts });
    return newAccount;
  }

  async renameAccount(index: number, name: string): Promise<void> {
    const accounts = await this.getAccounts();
    const account = accounts.find((a) => a.index === index);
    if (!account) throw new Error(`Account ${index} not found`);
    account.name = name;
    await chrome.storage.local.set({ [STORAGE_KEYS.ACCOUNTS]: accounts });
  }

  async removeAccount(index: number): Promise<void> {
    const accounts = await this.getAccounts();
    if (accounts.length <= 1) throw new Error('Cannot remove the last account');
    const filtered = accounts.filter((a) => a.index !== index);
    await chrome.storage.local.set({ [STORAGE_KEYS.ACCOUNTS]: filtered });

    if (this.currentAccountIndex === index) {
      const next = filtered[0].index;
      await this.switchAccount(next);
    }
  }

  // ── Vault (multisig) methods ──

  private getVaultsStorageKey(): string {
    return `${STORAGE_KEYS.VAULTS}_acc_${this.currentAccountIndex}`;
  }

  async listVaults(): Promise<VaultMeta[]> {
    const key = this.getVaultsStorageKey();
    const result = await chrome.storage.local.get(key);
    return (result[key] as VaultMeta[]) ?? [];
  }

  async saveVault(meta: VaultMeta): Promise<void> {
    const key = this.getVaultsStorageKey();
    const vaults = await this.listVaults();
    const idx = vaults.findIndex((v) => v.contractAddress === meta.contractAddress);
    if (idx >= 0) {
      vaults[idx] = meta;
    } else {
      vaults.push(meta);
    }
    await chrome.storage.local.set({ [key]: vaults });
  }

  async removeVault(contractAddress: string): Promise<void> {
    const key = this.getVaultsStorageKey();
    const vaults = await this.listVaults();
    const filtered = vaults.filter((v) => v.contractAddress !== contractAddress);
    await chrome.storage.local.set({ [key]: filtered });
  }

  async vaultProviders() {
    const cfg = resolveConfig();
    setNetworkId(cfg.networkId as any);
    return makeContractProviders(
      this,
      cfg.indexer,
      cfg.proofServer,
    );
  }
}
