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
import { UnshieldedAddress, MidnightBech32m } from '@midnight-ntwrk/wallet-sdk-address-format';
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
  amount: bigint;
  counterparty: string;
  timestamp: number;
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
        additionalFeeOverhead: 300_000_000_000_000n,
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

  async generateDust(): Promise<bigint> {
    if (!this.facade || !this.keystore || !this.shieldedSecretKeys || !this.dustSecretKey) {
      throw new Error('Wallet not initialized');
    }

    const state = await Rx.firstValueFrom(
      this.facade.state().pipe(Rx.filter((s: any) => s.isSynced)),
    );

    const currentDust = state.dust.balance(new Date());
    if (currentDust > 0n) {
      return currentDust;
    }

    const unregistered = state.unshielded.availableCoins.filter(
      (c: any) => !c.meta?.registeredForDustGeneration,
    );
    if (unregistered.length === 0) {
      throw new Error('No unregistered NIGHT UTXOs available for DUST generation');
    }

    const recipe = await this.facade.registerNightUtxosForDustGeneration(
      unregistered,
      this.keystore.getPublicKey(),
      (p) => this.keystore!.signData(p),
    );
    await this.facade.submitTransaction(await this.facade.finalizeRecipe(recipe));

    const newState = await Rx.firstValueFrom(
      this.facade.state().pipe(
        Rx.throttleTime(5000),
        Rx.filter((s: any) => s.isSynced),
        Rx.filter((s: any) => s.dust.balance(new Date()) > 0n),
      ),
    );

    return newState.dust.balance(new Date());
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
    if (!this.facade || !this.shieldedSecretKeys || !this.dustSecretKey) {
      throw new Error('Wallet not initialized');
    }
    const bytes = typeof tx === 'string' ? hexToBytes(tx) : tx;
    console.log(`[balanceTransaction] raw bytes (first 200): ${bytesToHex(bytes.slice(0, 100))}`);
    const ttl = new Date(Date.now() + 3_600_000);
    for (const [label, sig, proof, bind] of [
      ['finalized', 'signature', 'proof', 'binding'],
      ['unbound', 'signature', 'proof', 'no-binding'],
      ['unproven', 'signature', 'pre-proof', 'no-binding'],
    ] as [string, string, string, string][]) {
      let d: any;
      try {
        d = ledger.Transaction.deserialize(sig, proof, bind, bytes);
      } catch (e: any) {
        console.log(`[balanceTransaction] ${label} deserialize fail: ${e.message ?? e}`);
        continue;
      }
      try {
        if (label === 'finalized') {
          const r = await this.facade.balanceFinalizedTransaction(
            d, { shieldedSecretKeys: this.shieldedSecretKeys, dustSecretKey: this.dustSecretKey },
            { ttl, tokenKindsToBalance: 'all' },
          );
          return bytesToHex((await this.facade.finalizeRecipe(r)).serialize());
        }
        const r = await this.facade.balanceUnboundTransaction(
          d, { shieldedSecretKeys: this.shieldedSecretKeys, dustSecretKey: this.dustSecretKey },
          { ttl, tokenKindsToBalance: 'all' },
        );
        return bytesToHex((await this.facade.finalizeRecipe(r)).serialize());
      } catch (e: any) {
        console.log(`[balanceTransaction] ${label} balance fail: ${e.message ?? e}`);
      }
    }
    throw new Error('Could not deserialize or balance transaction with any known type');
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
