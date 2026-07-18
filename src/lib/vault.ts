import * as ledger from '@midnight-ntwrk/ledger-v8';
import {
  type ContractAddress,
  type CoinPublicKey,
  type ContractState,
  sampleSigningKey,
  encodeContractAddress,
  decodeContractAddress,
  persistentHash,
  CompactTypeBytes,
  CompactTypeVector,
} from '@midnight-ntwrk/compact-runtime';
import {
  type Contract,
  type CompiledContract,
  CompiledContract as CompiledContract_,
} from '@midnight-ntwrk/compact-js';
import {
  type PublicDataProvider,
  type UnshieldedBalances,
  type ProverKey,
  type VerifierKey,
  type ZKIR,
  type ProofProvider,
  type WalletProvider,
  type MidnightProvider,
  type MidnightProviders,
  type PrivateStateProvider,
  ZKConfigProvider,
  createProverKey,
  createVerifierKey,
  createZKIR,
} from '@midnight-ntwrk/midnight-js-types';
import { deployContract, submitCallTx } from '@midnight-ntwrk/midnight-js-contracts';
import { httpClientProofProvider } from '@midnight-ntwrk/midnight-js-http-client-proof-provider';
import { graphqlPublicDataProvider } from './graphql-public-data-provider';
import { type VaultCircuitId, BZKIR_DATA } from './vault-zkassets';

export type { VaultCircuitId } from './vault-zkassets';

export interface VaultMeta {
  contractAddress: string;
  threshold: number;
  signers: string[];
  name: string;
  createdAt: number;
  networkId: string;
}

export interface VaultState {
  threshold: bigint;
  authorizedSigners: Uint8Array[];
  proposalNonce: bigint;
  balance: bigint;
  proposals: Array<{
    nonce: bigint;
    destination: Uint8Array;
    value: bigint;
    executed: boolean;
    approvalCount: number;
  }>;
}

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

function sha256(bytes: Uint8Array): Uint8Array {
  const rightRotate = (value: number, amount: number) => (value >>> amount) | (value << (32 - amount));
  const k = new Uint32Array([
    0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
    0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
    0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
    0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
    0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
    0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
    0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
    0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
  ]);
  const h = new Uint32Array([0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19]);
  const bitLength = bytes.length * 8;
  const padded = new Uint8Array(((bytes.length + 9 + 63) >> 6) << 6);
  padded.set(bytes);
  padded[bytes.length] = 0x80;
  new DataView(padded.buffer).setUint32(padded.length - 4, bitLength, false);
  const w = new Uint32Array(64);
  for (let i = 0; i < padded.length; i += 64) {
    const view = new DataView(padded.buffer, i, 64);
    for (let j = 0; j < 16; j++) w[j] = view.getUint32(j * 4, false);
    for (let j = 16; j < 64; j++) {
      const s0 = rightRotate(w[j - 15], 7) ^ rightRotate(w[j - 15], 18) ^ (w[j - 15] >>> 3);
      const s1 = rightRotate(w[j - 2], 17) ^ rightRotate(w[j - 2], 19) ^ (w[j - 2] >>> 10);
      w[j] = (w[j - 16] + s0 + w[j - 7] + s1) >>> 0;
    }
    let [a, b, c, d, e, f, g, hh] = h;
    for (let j = 0; j < 64; j++) {
      const s1 = rightRotate(e, 6) ^ rightRotate(e, 11) ^ rightRotate(e, 25);
      const ch = (e & f) ^ (~e & g);
      const temp1 = (hh + s1 + ch + k[j] + w[j]) >>> 0;
      const s0 = rightRotate(a, 2) ^ rightRotate(a, 13) ^ rightRotate(a, 22);
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const temp2 = (s0 + maj) >>> 0;
      hh = g; g = f; f = e; e = (d + temp1) >>> 0; d = c; c = b; b = a; a = (temp1 + temp2) >>> 0;
    }
    h[0] = (h[0] + a) >>> 0; h[1] = (h[1] + b) >>> 0; h[2] = (h[2] + c) >>> 0; h[3] = (h[3] + d) >>> 0;
    h[4] = (h[4] + e) >>> 0; h[5] = (h[5] + f) >>> 0; h[6] = (h[6] + g) >>> 0; h[7] = (h[7] + hh) >>> 0;
  }
  const out = new Uint8Array(32);
  const view = new DataView(out.buffer);
  for (let i = 0; i < 8; i++) view.setUint32(i * 4, h[i], false);
  return out;
}

function encodeAddressKey(address: ContractAddress): string {
  return typeof address === 'string' ? address : bytesToHex(encodeContractAddress(address));
}

// Domain prefix used by the contract's _signerId_0 function.
// This is "midnight:multisig:signer:v1" zero-padded to 32 bytes
// (matches the byte array in contract/index.js line 645).
const SIGNER_DOMAIN_PREFIX = new Uint8Array([
  109,105,100,110,105,103,104,116,58,109,117,108,116,105,115,105,103,58,115,105,103,110,101,114,58,118,49,0,0,0,0,0
]);

// The type used by _persistentHash_0 in the contract: Vector<2, Bytes<32>>
const _signerIdType = new (CompactTypeVector as any)(2, new (CompactTypeBytes as any)(32));

/**
 * Derive the witness secret key from a seed.
 * This is the raw secret key returned by the localSecretKey witness.
 */
export function genWitnessSk(seedHex: string): Uint8Array {
  const enc = new TextEncoder();
  const domainBytes = enc.encode('midnight:multisig:witness:sk');
  const seedBytes = hexToBytes(seedHex);
  const combined = new Uint8Array(domainBytes.length + seedBytes.length);
  combined.set(domainBytes);
  combined.set(seedBytes, domainBytes.length);
  return sha256(combined);
}

/**
 * Compute the on-chain signer ID from a witness secret key.
 * This replicates the contract's _signerId_0(sk) function exactly:
 *   persistentHash(Vector<2, Bytes<32>>, [SIGNER_DOMAIN_PREFIX, sk])
 */
export function computeSignerId(witnessSk: Uint8Array): Uint8Array {
  return persistentHash(_signerIdType, [SIGNER_DOMAIN_PREFIX, witnessSk]);
}

/**
 * Derive the signer ID for a given seed.
 * Used for VAULT_DEPLOY (as the initial authorized signer)
 * and in the localSecretKey witness (via genWitnessSk).
 */
export function genSignerId(seedHex: string): Uint8Array {
  const sk = genWitnessSk(seedHex);
  return computeSignerId(sk);
}

export class ExtensionZkConfigProvider<K extends string> extends ZKConfigProvider<K> {
  private readonly baseURL: string;

  constructor(baseURL: string) {
    super();
    this.baseURL = baseURL.replace(/\/+$/, '');
  }

  private async fetchBytes(url: string): Promise<Uint8Array> {
    console.log(`[fetchBytes] Fetching URL: ${url}`);
    try {
      const response = await fetch(url);
      if (!response.ok) {
        throw new Error(`Failed to fetch ZK artifact: ${response.status} ${response.statusText}`);
      }
      const buf = await response.arrayBuffer();
      console.log(`[fetchBytes] Successfully fetched ${buf.byteLength} bytes from ${url}`);
      return new Uint8Array(buf);
    } catch (e: any) {
      console.error(`[fetchBytes] Error fetching URL: ${url}`, e);
      throw e;
    }
  }

  async getProverKey(circuitId: K): Promise<ProverKey> {
    const url = `${this.baseURL}/keys/${String(circuitId)}.prover`;
    console.log(`[ExtensionZkConfigProvider] getProverKey for ${String(circuitId)} from ${url}`);
    return createProverKey(await this.fetchBytes(url));
  }

  async getVerifierKey(circuitId: K): Promise<VerifierKey> {
    const url = `${this.baseURL}/keys/${String(circuitId)}.verifier`;
    console.log(`[ExtensionZkConfigProvider] getVerifierKey for ${String(circuitId)} from ${url}`);
    return createVerifierKey(await this.fetchBytes(url));
  }

  async getZKIR(circuitId: K): Promise<ZKIR> {
    const embedded = BZKIR_DATA[circuitId as VaultCircuitId];
    if (embedded) {
      console.log(`[ExtensionZkConfigProvider] getZKIR for ${String(circuitId)} using embedded data`);
      return createZKIR(embedded);
    }
    const url = `${this.baseURL}/zkir/${String(circuitId)}.bzkir`;
    console.log(`[ExtensionZkConfigProvider] getZKIR for ${String(circuitId)} from ${url}`);
    return createZKIR(await this.fetchBytes(url));
  }
}

export class MapPrivateStateProvider implements PrivateStateProvider<string, any> {
  private store = new Map<string, any>();
  private signingKeys = new Map<string, unknown>();

  setContractAddress(address: ContractAddress): void {
    // No-op to match the reference DApp client and prevent scoping mismatches during proof checks.
  }

  async set(privateStateId: string, state: any): Promise<void> {
    this.store.set(privateStateId, state);
  }

  async get(privateStateId: string): Promise<any | null> {
    return this.store.get(privateStateId) ?? null;
  }

  async remove(privateStateId: string): Promise<void> {
    this.store.delete(privateStateId);
  }

  async clear(): Promise<void> {
    this.store.clear();
  }

  async setSigningKey(contractAddress: ContractAddress, signingKey: unknown): Promise<void> {
    this.signingKeys.set(encodeAddressKey(contractAddress), signingKey);
  }

  async getSigningKey(contractAddress: ContractAddress): Promise<unknown | null> {
    return this.signingKeys.get(encodeAddressKey(contractAddress)) ?? null;
  }

  async removeSigningKey(contractAddress: ContractAddress): Promise<void> {
    this.signingKeys.delete(encodeAddressKey(contractAddress));
  }

  async clearSigningKeys(): Promise<void> {
    this.signingKeys.clear();
  }

  async exportPrivateStates(): Promise<never> { throw new Error('Not implemented.'); }
  async importPrivateStates(): Promise<never> { throw new Error('Not implemented.'); }
  async exportSigningKeys(): Promise<never> { throw new Error('Not implemented.'); }
  async importSigningKeys(): Promise<never> { throw new Error('Not implemented.'); }
}

// ExtensionProvingProvider has been replaced by the standard httpClientProofProvider.

type WalletLike = {
  balanceTransaction(tx: string | Uint8Array): Promise<string>;
  submitTransaction(tx: string | Uint8Array): Promise<string>;
  shieldedCoinPublicKey: string;
  shieldedEncryptionPublicKey: string;
};

export function makeWalletProvider(wallet: WalletLike): WalletProvider {
  return {
    async balanceTx(tx: ledger.UnboundTransaction, _ttl?: Date): Promise<ledger.FinalizedTransaction> {
      const serialized = tx.serialize();
      const balancedHex = await wallet.balanceTransaction(serialized);
      return ledger.Transaction.deserialize('signature', 'proof', 'binding', hexToBytes(balancedHex));
    },
    getCoinPublicKey(): CoinPublicKey {
      return wallet.shieldedCoinPublicKey as CoinPublicKey;
    },
    getEncryptionPublicKey(): ledger.EncPublicKey {
      return wallet.shieldedEncryptionPublicKey as unknown as ledger.EncPublicKey;
    },
  };
}

export function makeMidnightProvider(wallet: WalletLike): MidnightProvider {
  return {
    async submitTx(tx: ledger.FinalizedTransaction): Promise<string> {
      const serialized = tx.serialize();
      return wallet.submitTransaction(serialized);
    },
  };
}

export function decodeVaultState(state: any): VaultState {
  // The compiled ledger() function expects a ChargedState or StateValue,
  // not a raw ContractState. ContractState wraps ChargedState in its .data property.
  console.log('[decodeVaultState] Input state type:', typeof state, '| has .data:', !!state?.data, '| constructor:', state?.constructor?.name);
  const ledgerInput = state?.data ?? state;
  console.log('[decodeVaultState] ledgerInput constructor:', ledgerInput?.constructor?.name);
  const l = Contract_.ledger(ledgerInput);
  console.log('[decodeVaultState] ledger() succeeded');

  // authorizedSigners is a lazy set-like object with [Symbol.iterator].
  // Eagerly spread it here to catch any iteration errors at decode time.
  let signers: Uint8Array[] = [];
  try {
    signers = [...l.authorizedSigners];
    console.log('[decodeVaultState] authorizedSigners count:', signers.length);
  } catch (iterErr) {
    console.warn('[decodeVaultState] Could not iterate authorizedSigners:', iterErr);
  }

  // Read active proposals (nonce → proposal) map.
  const proposals: VaultState['proposals'] = [];
  try {
    for (const [nonce, proposal] of l.activeProposals) {
      console.log('[decodeVaultState] proposal nonce:', nonce?.toString(), 'approvals:', Number(proposal.approvalCount), 'executed:', proposal.executed);
      proposals.push({
        nonce,
        destination: proposal.destination,
        value: proposal.value,
        executed: proposal.executed,
        approvalCount: Number(proposal.approvalCount),
      });
    }
    console.log('[decodeVaultState] activeProposals count:', proposals.length);
  } catch (propErr) {
    console.warn('[decodeVaultState] Could not read activeProposals:', propErr);
  }

  const result = {
    threshold: l.threshold,
    authorizedSigners: signers,
    proposalNonce: l.proposalNonce,
    balance: l.balance,
    proposals,
  };
  console.log('[decodeVaultState] Result: threshold=', result.threshold?.toString(), 'proposalNonce=', result.proposalNonce?.toString());
  return result;
}

export function makeCompiledContract(seedHex: string): CompiledContract.CompiledContract<any, any> {
  const witnessSk = genWitnessSk(seedHex);
  const expectedSignerId = computeSignerId(witnessSk);
  console.log('[makeCompiledContract] witness sk (first 8 bytes):', bytesToHex(witnessSk).slice(0, 16));
  console.log('[makeCompiledContract] derived signerId (first 8 bytes):', bytesToHex(expectedSignerId).slice(0, 16));

  const witnesses = {
    localSecretKey(context: any) {
      return [{}, witnessSk];
    },
  };
  return CompiledContract_.make('multisig', Contract_.Contract)
    .pipe(CompiledContract_.withWitnesses(witnesses));
}

const globalPrivateStateProvider = new MapPrivateStateProvider();

export function makeContractProviders(
  wallet: WalletLike,
  indexerUrl: string,
  proofServerUrl: string,
): MidnightProviders<string, string, any> {
  const publicDataProvider = graphqlPublicDataProvider(indexerUrl);
  const zkConfigProvider = new ExtensionZkConfigProvider(chrome.runtime.getURL('contracts/multisig'));
  const proofProvider = httpClientProofProvider(proofServerUrl, zkConfigProvider);
  const walletProvider = makeWalletProvider(wallet);
  const midnightProvider = makeMidnightProvider(wallet);

  return {
    privateStateProvider: globalPrivateStateProvider,
    publicDataProvider,
    zkConfigProvider,
    proofProvider,
    walletProvider,
    midnightProvider,
  };
}

export async function deployVault(
  providers: MidnightProviders<string, string, any>,
  threshold: bigint,
  deployerSignerId: Uint8Array,
  seedHex: string,
): Promise<{ contractAddress: string; deployTxData: any }> {
  console.log('[deployVault] Starting deployment. threshold:', threshold.toString(), 'signerIdHex:', bytesToHex(deployerSignerId));
  const compiledContract = makeCompiledContract(seedHex);
  console.log('[deployVault] Compiled contract ready, calling deployContract...');
  const result = await (deployContract as any)(providers, {
    compiledContract,
    args: [threshold, deployerSignerId],
    privateStateId: 'multisigPrivateState',
    initialPrivateState: {},
    signingKey: sampleSigningKey(),
  });
  console.log('[deployVault] deployContract completed. Raw contractAddress:', result?.deployTxData?.public?.contractAddress);
  const contractAddress = result.deployTxData.public.contractAddress;
  const addrBytes = typeof contractAddress === 'string'
    ? hexToBytes(contractAddress)
    : encodeContractAddress(contractAddress);
  const finalAddress = bytesToHex(addrBytes);
  console.log('[deployVault] Final contract address:', finalAddress);

  const decodedAddress = decodeContractAddress(addrBytes);
  providers.privateStateProvider.setContractAddress(decodedAddress);
  await providers.privateStateProvider.set('multisigPrivateState', {});
  await providers.privateStateProvider.setSigningKey(decodedAddress, result.deployTxData.private?.signingKey ?? sampleSigningKey());

  return {
    contractAddress: finalAddress,
    deployTxData: result.deployTxData,
  };
}

export async function vaultCall(
  providers: MidnightProviders<string, string, any>,
  circuitId: string,
  args: any[],
  contractAddressHex: string,
  seedHex: string,
): Promise<any> {
  console.log(`[vaultCall] circuit='${circuitId}' contractAddress=${contractAddressHex}`);
  const compiledContract = makeCompiledContract(seedHex);
  const addrBytes = hexToBytes(contractAddressHex);
  const contractAddress = decodeContractAddress(addrBytes);

  // Initialize private state and signing key for this contract address if not present.
  // This ensures calls like propose/approve have a valid ZK state and transaction signing key.
  providers.privateStateProvider.setContractAddress(contractAddress);
  const privateState = await providers.privateStateProvider.get('multisigPrivateState');
  if (privateState === null) {
    console.log('[vaultCall] Initializing empty private state for contract');
    await providers.privateStateProvider.set('multisigPrivateState', {});
  }
  const signingKey = await providers.privateStateProvider.getSigningKey(contractAddress);
  if (signingKey === null) {
    console.log('[vaultCall] Initializing sample signing key for contract');
    await providers.privateStateProvider.setSigningKey(contractAddress, sampleSigningKey());
  }

  console.log(`[vaultCall] Calling submitCallTx for '${circuitId}'...`);
  const result = await (submitCallTx as any)(providers, {
    compiledContract,
    contractAddress,
    circuitId,
    args,
    privateStateId: 'multisigPrivateState',
  });
  const txHash = result?.public?.txHash ?? result?.public?.txId ?? 'unknown';
  console.log(`[vaultCall] '${circuitId}' tx result:`, { txHash, public: result?.public });
  return {
    ...result,
    txHash,
  };
}

export async function queryContractState(
  providers: MidnightProviders<string, string, any>,
  contractAddressHex: string,
): Promise<ContractState | null> {
  console.log('[queryContractState] Querying:', contractAddressHex);
  const addrBytes = hexToBytes(contractAddressHex);
  const contractAddress = decodeContractAddress(addrBytes);
  try {
    const state = await providers.publicDataProvider.queryContractState(contractAddress);
    console.log('[queryContractState] Got state:', state ? `ContractState (data type: ${state?.data?.constructor?.name})` : 'null');
    return state;
  } catch (e) {
    console.warn('[queryContractState] Failed, returning null. Error:', e);
    return null;
  }
}

import * as Contract_ from '../contracts/multisig/contract/index.js';
