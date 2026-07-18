import { Buffer } from 'buffer';
globalThis.Buffer = Buffer;

import { parseCoinPublicKeyToHex, parseEncPublicKeyToHex } from '@midnight-ntwrk/midnight-js-utils';
import { createCheckPayload, createProvingPayload, parseCheckResult } from '@midnight-ntwrk/midnight-js-protocol/ledger';
import { zkConfigToProvingKeyMaterial } from '@midnight-ntwrk/midnight-js-types';
import { WalletManager } from './lib/wallet';
import {
  fetchUnshieldedHistory,
  startBackgroundSync,
  stopBackgroundSync,
  getSyncProgress,
} from './lib/indexer';
import {
  DEV_SEED,
  STORAGE_KEYS,
  NETWORK_ID,
  loadConfigOverrides,
  saveConfigOverrides,
  resolveConfig,
} from './lib/config';

const DAPP_PERMISSIONS_KEY = 'dapp_permissions';

interface PendingRequestResolve {
  id: string;
  type: 'CONNECT_DAPP' | 'CONFIRM_TRANSFER' | 'CONFIRM_INTENT' | 'CONFIRM_SIGN' | 'CONFIRM_BALANCE' | 'CONFIRM_SUBMIT';
  origin: string;
  data: Record<string, unknown>;
  timestamp: number;
  resolve: (approved: boolean) => void;
  reject: (err: Error) => void;
}

const pendingRequests = new Map<string, PendingRequestResolve>();

function addPendingRequest(req: Omit<PendingRequestResolve, 'id' | 'timestamp'>): string {
  const id = `pr_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  pendingRequests.set(id, { ...req, id, timestamp: Date.now() });
  updateBadge();
  return id;
}

function removePendingRequest(id: string): void {
  pendingRequests.delete(id);
  updateBadge();
}

function updateBadge(): void {
  const count = pendingRequests.size;
  chrome.action.setBadgeText({ text: count > 0 ? String(count) : '' });
  if (count > 0) {
    chrome.action.setBadgeBackgroundColor({ color: '#E53935' });
  }
}

function getPendingRequestInfo(): Array<{
  id: string;
  type: string;
  origin: string;
  data: Record<string, unknown>;
  timestamp: number;
}> {
  const info: Array<{
    id: string;
    type: string;
    origin: string;
    data: Record<string, unknown>;
    timestamp: number;
  }> = [];
  for (const [id, req] of pendingRequests) {
    info.push({
      id,
      type: req.type,
      origin: req.origin,
      data: req.data,
      timestamp: req.timestamp,
    });
  }
  return info;
}

type Message =
  | { type: 'GET_STATUS' }
  | { type: 'GET_BALANCE' }
  | { type: 'GET_ADDRESS' }
  | { type: 'GET_HISTORY'; limit?: number }
  | { type: 'SEND_NIGHT'; to: string; amount: string }
  | { type: 'GENERATE_DUST' }
  | { type: 'IMPORT_SEED'; seed: string }
  | { type: 'EXPORT_SEED' }
  | { type: 'RESET_WALLET' }
  | { type: 'GENERATE_WALLET' }
  | { type: 'GET_CONFIGURATION' }
  | { type: 'GET_SHIELDED_ADDRESSES' }
  | { type: 'SIGN_DATA'; data: string }
  | { type: 'BALANCE_TRANSACTION'; tx: string }
  | { type: 'BALANCE_UNSEALED_TRANSACTION'; tx: string; options?: { ttl?: number } }
  | { type: 'SUBMIT_TRANSACTION'; tx: string }
  | { type: 'MAKE_TRANSFER'; outputs: import('./lib/wallet').DesiredOutput[]; options?: { ttl?: number } }
  | { type: 'MAKE_INTENT'; inputs: import('./lib/wallet').DesiredInput[]; outputs: import('./lib/wallet').DesiredOutput[]; options?: { ttl?: number } }
  | { type: 'BALANCE_SEALED_TRANSACTION'; tx: string; options?: { ttl?: number } }
  | { type: 'GET_TX_HISTORY'; page: number; size: number }
  | { type: 'GET_CONNECTION_STATUS' }
  | { type: 'CONNECT_DAPP'; origin: string }
  | { type: 'DISCONNECT_DAPP'; origin: string }
  | { type: 'LIST_DAPP_PERMISSIONS' }
  | { type: 'REVOKE_DAPP_PERMISSION'; origin: string }
  | { type: 'APPROVE_DAPP_ORIGIN'; origin: string }
  | { type: 'LIST_PENDING_REQUESTS' }
  | { type: 'APPROVE_PENDING_REQUEST'; id: string }
  | { type: 'REJECT_PENDING_REQUEST'; id: string }
  | { type: 'GET_NETWORK_CONFIG' }
  | { type: 'UPDATE_CONFIG'; config: { indexer: string; indexerWS: string; node: string; proofServer: string; networkId: string } }
  | { type: 'GET_SYNC_PROGRESS' }
  | { type: 'LIST_ACCOUNTS' }
  | { type: 'GET_ACTIVE_ACCOUNT' }
  | { type: 'SWITCH_ACCOUNT'; index: number }
  | { type: 'CREATE_ACCOUNT'; name?: string }
  | { type: 'RENAME_ACCOUNT'; index: number; name: string }
  | { type: 'REMOVE_ACCOUNT'; index: number }
  | { type: 'PROVING_CHECK'; serializedPreimage: number[]; keyLocation: string; zkConfig: { proverKey: number[]; verifierKey: number[]; zkir: number[] } | null }
  | { type: 'PROVING_PROVE'; serializedPreimage: number[]; keyLocation: string; overwriteBindingInput?: string; zkConfig: { proverKey: number[]; verifierKey: number[]; zkir: number[] } | null };

type Response =
  | { type: 'STATUS'; connected: boolean; synced: boolean; networkId: string }
  | { type: 'BALANCE'; night: string; dust: string }
  | { type: 'ADDRESS'; unshielded: string }
  | { type: 'HISTORY'; txs: any[] }
  | { type: 'TX_RESULT'; txHash: string }
  | { type: 'DUST_GENERATED'; dustBalance: string }
  | { type: 'SEED_EXPORTED'; mnemonic: string }
  | { type: 'SEED_IMPORTED' }
  | { type: 'WALLET_RESET' }
  | { type: 'WALLET_GENERATED' }
  | { type: 'ERROR'; message: string }
  | { type: 'CONFIGURATION'; networkId: string; indexerUri: string; indexerWsUri: string; proverServerUri: string; substrateNodeUri: string }
  | { type: 'SHIELDED_ADDRESSES'; coinPublicKey: string; encryptionPublicKey: string }
  | { type: 'DATA_SIGNED'; signature: string; publicKey: string }
  | { type: 'TX_BALANCED'; tx: string }
  | { type: 'TX_SUBMITTED'; txHash: string }
  | { type: 'TX_CREATED'; tx: string }
  | { type: 'TX_HISTORY'; entries: import('./lib/wallet').HistoryEntry[] }
  | { type: 'CONNECTION_STATUS'; connected: boolean; synced: boolean; networkId: string }
  | { type: 'DAPP_CONNECTED'; apiVersion: string }
  | { type: 'DAPP_DISCONNECTED' }
  | { type: 'DAPP_PERMISSIONS'; origins: string[] }
  | { type: 'DAPP_ACCESS_DENIED'; origin: string }
  | { type: 'PENDING_REQUESTS'; requests: Array<{ id: string; type: string; origin: string; data: Record<string, unknown>; timestamp: number }> }
  | { type: 'NETWORK_CONFIG'; config: { indexer: string; indexerWS: string; node: string; proofServer: string; networkId: string } }
  | { type: 'CONFIG_UPDATED' }
  | { type: 'ACCOUNTS_LIST'; accounts: import('./lib/config').AccountMeta[]; activeIndex: number }
  | { type: 'SYNC_PROGRESS'; progress: import('./lib/indexer').SyncProgress | null }
  | { type: 'ACCOUNT_CREATED'; account: import('./lib/config').AccountMeta }
  | { type: 'ACCOUNT_SWITCHED'; index: number }
  | { type: 'ACCOUNT_RENAMED' }
  | { type: 'ACCOUNT_REMOVED' }
  | { type: 'PROVING_CHECK_RESULT'; result: (string | undefined)[] }
  | { type: 'PROVING_PROVE_RESULT'; result: number[] };

const wallet = new WalletManager();

self.addEventListener('error', (e) => {
  const msg = e.message ?? e.error?.toString?.() ?? '';
  if (msg.includes('Wallet.Sync') || msg.includes('CloseEvent')) {
    e.preventDefault();
  }
});
self.addEventListener('unhandledrejection', (e) => {
  const msg = e.reason?.toString?.() ?? '';
  if (msg.includes('Wallet.Sync') || msg.includes('CloseEvent')) {
    e.preventDefault();
  }
});

async function initWalletFromStorage(): Promise<boolean> {
  await loadConfigOverrides();
  // Clear any corrupted tx history from old BigInt storage bug
  await chrome.storage.local.remove(STORAGE_KEYS.TX_HISTORY);

  await wallet.ensureDefaultAccount();

  const result = await chrome.storage.local.get([STORAGE_KEYS.SEED, STORAGE_KEYS.ACTIVE_ACCOUNT]);
  const seed: string | undefined = result[STORAGE_KEYS.SEED];
  const activeIndex: number = (result[STORAGE_KEYS.ACTIVE_ACCOUNT] as number) ?? 0;

  if (!seed) {
    return false;
  }

  try {
    await wallet.initFromSeed(seed, activeIndex);
    await startBackgroundSync(wallet.address);
    return true;
  } catch (e) {
    console.error('Failed to init wallet from storage:', e);
    return false;
  }
}

async function getApprovedOrigins(): Promise<string[]> {
  const result = await chrome.storage.local.get(DAPP_PERMISSIONS_KEY);
  return (result[DAPP_PERMISSIONS_KEY] as string[]) ?? [];
}

async function approveDAppOrigin(origin: string): Promise<void> {
  const origins = await getApprovedOrigins();
  if (!origins.includes(origin)) {
    origins.push(origin);
    await chrome.storage.local.set({ [DAPP_PERMISSIONS_KEY]: origins });
  }
}

async function revokeDAppPermission(origin: string): Promise<void> {
  const origins = await getApprovedOrigins();
  const filtered = origins.filter(o => o !== origin);
  await chrome.storage.local.set({ [DAPP_PERMISSIONS_KEY]: filtered });
}

function parseTxInfo(txHex: string): { type: string; circuit?: string; details: string } {
  try {
    const decoded = Buffer.from(txHex, 'hex').toString('utf-8');
    const txMatch = decoded.match(/^midnight:transaction\[v\d+\]\(([^)]+)\)/);
    if (txMatch) {
      const types = txMatch[1].split(',').map((t) => t.trim());
      const circuitMatch = decoded.match(/circuit\s*:\s*"([^"]+)"/);
      const ledgerMatch = decoded.match(/ledger\s*:\s*"([^"]+)"/);
      const fnMatch = decoded.match(/fn\s*:\s*"([^"]+)"/);
      if (fnMatch) {
        return { type: 'Contract call', circuit: fnMatch[1], details: `Calling ${fnMatch[1]} on contract` };
      }
      if (circuitMatch) {
        return { type: 'Contract call', circuit: circuitMatch[1], details: `Circuit: ${circuitMatch[1]}` };
      }
      return { type: types.join(', '), details: `Transaction with types: ${types.join(', ')}` };
    }
    if (decoded.includes('deploy') || decoded.includes('contract')) {
      return { type: 'Contract deployment', details: 'Contract deployment transaction' };
    }
    return { type: 'Unknown', details: `Raw transaction (${txHex.length} bytes)` };
  } catch {
    return { type: 'Unknown', details: `Raw transaction (${txHex.length} bytes)` };
  }
}

function getOrigin(sender?: chrome.runtime.MessageSender): string {
  if (sender?.url) {
    try { return new URL(sender.url).origin; } catch {}
  }
  return 'dapp';
}

async function handleMessage(msg: Message, _sender?: chrome.runtime.MessageSender): Promise<Response> {
  switch (msg.type) {
    case 'GET_STATUS': {
      return {
        type: 'STATUS',
        connected: wallet.isInitialized,
        synced: wallet.isInitialized,
        networkId: 'undeployed',
      };
    }

    case 'GET_BALANCE': {
      if (!wallet.isInitialized) {
        return { type: 'ERROR', message: 'Wallet not initialized' };
      }
      try {
        const balance = await wallet.getBalance();
        return { type: 'BALANCE', night: balance.night.toString(), dust: balance.dust.toString() };
      } catch (e: any) {
        return { type: 'ERROR', message: e.message ?? 'Failed to get balance' };
      }
    }

    case 'GET_ADDRESS': {
      if (!wallet.isInitialized) {
        return { type: 'ERROR', message: 'Wallet not initialized' };
      }
      return { type: 'ADDRESS', unshielded: wallet.address };
    }

    case 'GET_SYNC_PROGRESS': {
      if (!wallet.isInitialized) {
        return { type: 'ERROR', message: 'Wallet not initialized' };
      }
      try {
        const progress = await getSyncProgress(wallet.address);
        return { type: 'SYNC_PROGRESS', progress };
      } catch (e: any) {
        return { type: 'ERROR', message: e.message ?? 'Failed to get sync progress' };
      }
    }

    case 'GET_HISTORY': {
      if (!wallet.isInitialized) {
        return { type: 'ERROR', message: 'Wallet not initialized' };
      }
      const mergedTxs: TxRecord[] = [];
      const seen = new Set<string>();
      const normHash = (h: string) => h.replace(/^0x/, '').toLowerCase();
      const normAddr = (a: string) => a.toLowerCase().replace(/^0x/, '');
      const selfAddr = normAddr(wallet.address);

      try {
        const unshielded = await fetchUnshieldedHistory(wallet.address, msg.limit);
        for (const tx of unshielded) {
          const h = normHash(tx.hash);
          if (!seen.has(h)) {
            seen.add(h);
            mergedTxs.push(tx);
          }
        }
      } catch {}

      try {
        const entries = await Promise.race([
          wallet.getTxHistory(0, msg.limit ?? 50),
          new Promise<never>((_, rej) => setTimeout(() => rej(new Error('getTxHistory timed out')), 8000)),
        ]);
        for (const e of entries) {
          const h = normHash(e.hash);
          if (seen.has(h)) continue;
          seen.add(h);

          const selfCreated = e.createdUtxos.filter((u) => normAddr(u.owner) === selfAddr);
          const selfSpent = e.spentUtxos.filter((u) => normAddr(u.owner) === selfAddr);
          const selfNet = selfSpent.reduce((s, u) => s + u.value, 0n) - selfCreated.reduce((s, u) => s + u.value, 0n);
          if (selfNet === 0n && selfSpent.length > 0 && selfCreated.length > 0) continue;

          const utxo = e.spentUtxos[0] ?? e.createdUtxos[0];
          mergedTxs.push({
            hash: e.hash,
            type: (e.spentUtxos.length > 0 ? 'sent' : 'received') as 'sent' | 'received',
            amount: utxo?.value?.toString() ?? e.fees?.toString() ?? '0',
            counterparty: utxo?.owner ?? '',
            timestamp: e.timestamp.getTime(),
          });
        }
      } catch (e: any) {
        if (mergedTxs.length === 0) {
          return { type: 'ERROR', message: e.message ?? 'Failed to fetch history' };
        }
      }

      mergedTxs.sort((a, b) => b.timestamp - a.timestamp);
      return { type: 'HISTORY', txs: mergedTxs.slice(0, msg.limit ?? 50) };
    }

    case 'SEND_NIGHT': {
      if (!wallet.isInitialized) {
        console.error('[BG] SEND_NIGHT: wallet not initialized');
        return { type: 'ERROR', message: 'Wallet not initialized' };
      }
      try {
        console.log('[BG] SEND_NIGHT: starting send...');
        const txHash = await wallet.sendNight(msg.to, BigInt(msg.amount));
        console.log('[BG] SEND_NIGHT: success, txHash=' + txHash);
        return { type: 'TX_RESULT', txHash };
      } catch (e: any) {
        console.error('[BG] SEND_NIGHT failed:', e);
        return { type: 'ERROR', message: e.message ?? 'Transaction failed' };
      }
    }

    case 'GENERATE_DUST': {
      if (!wallet.isInitialized) {
        return { type: 'ERROR', message: 'Wallet not initialized' };
      }
      try {
        const dustBalance = await wallet.generateDust();
        return { type: 'DUST_GENERATED', dustBalance: dustBalance.toString() };
      } catch (e: any) {
        return { type: 'ERROR', message: e.message ?? 'Failed to generate DUST' };
      }
    }

    case 'IMPORT_SEED': {
      try {
        let seedHex: string;
        let mnemonic: string | undefined;

        if (WalletManager.isValidMnemonic(msg.seed)) {
          mnemonic = msg.seed.trim();
          seedHex = WalletManager.seedFromMnemonic(mnemonic);
        } else if (WalletManager.isValidHexSeed(msg.seed)) {
          seedHex = msg.seed.trim();
        } else {
          return { type: 'ERROR', message: 'Invalid seed: provide a 12/24-word BIP-39 mnemonic or a 64-char hex seed' };
        }

        await wallet.initFromSeed(seedHex);
        await wallet.waitForSync();

        const toStore: Record<string, string> = { [STORAGE_KEYS.SEED]: seedHex };
        if (mnemonic) {
          toStore[STORAGE_KEYS.MNEMONIC] = mnemonic;
        }
        await chrome.storage.local.set(toStore);

        return { type: 'SEED_IMPORTED' };
      } catch (e: any) {
        return { type: 'ERROR', message: e.message ?? 'Failed to import seed' };
      }
    }

    case 'EXPORT_SEED': {
      const result = await chrome.storage.local.get(STORAGE_KEYS.MNEMONIC);
      const mnemonic: string | undefined = result[STORAGE_KEYS.MNEMONIC];

      if (!mnemonic) {
        return {
          type: 'ERROR',
          message: 'No mnemonic available — this wallet was imported from a hex seed',
        };
      }

      return { type: 'SEED_EXPORTED', mnemonic };
    }

    case 'GENERATE_WALLET': {
      try {
        const mnemonic = WalletManager.generateMnemonic(128);
        const seedHex = WalletManager.seedFromMnemonic(mnemonic);

        await wallet.destroy();
        stopBackgroundSync();
        await chrome.storage.local.remove([
          STORAGE_KEYS.SEED,
          STORAGE_KEYS.MNEMONIC,
          STORAGE_KEYS.TX_HISTORY,
          STORAGE_KEYS.ACCOUNTS,
          STORAGE_KEYS.ACTIVE_ACCOUNT,
          STORAGE_KEYS.SYNC_STATE,
          DAPP_PERMISSIONS_KEY,
          'sync_cache_version',
        ]);

        await wallet.ensureDefaultAccount();
        await wallet.initFromSeed(seedHex);
        await wallet.waitForSync();

        await chrome.storage.local.set({
          [STORAGE_KEYS.SEED]: seedHex,
          [STORAGE_KEYS.MNEMONIC]: mnemonic,
        });

        await startBackgroundSync(wallet.address);
        return { type: 'WALLET_GENERATED', mnemonic };
      } catch (e: any) {
        return { type: 'ERROR', message: e.message ?? 'Failed to generate wallet' };
      }
    }

    case 'RESET_WALLET': {
      await wallet.destroy();
      stopBackgroundSync();
      await chrome.storage.local.remove([
        STORAGE_KEYS.SEED,
        STORAGE_KEYS.MNEMONIC,
        STORAGE_KEYS.TX_HISTORY,
        STORAGE_KEYS.ACCOUNTS,
        STORAGE_KEYS.ACTIVE_ACCOUNT,
        STORAGE_KEYS.SYNC_STATE,
        DAPP_PERMISSIONS_KEY,
        'sync_cache_version',
      ]);
      return { type: 'WALLET_RESET' };
    }

    case 'GET_CONFIGURATION': {
      const cfg = resolveConfig();
      return {
        type: 'CONFIGURATION',
        networkId: cfg.networkId,
        indexerUri: cfg.indexer,
        indexerWsUri: cfg.indexerWS,
        proverServerUri: cfg.proofServer,
        substrateNodeUri: cfg.node,
      };
    }

    case 'GET_NETWORK_CONFIG': {
      const netCfg = resolveConfig();
      return {
        type: 'NETWORK_CONFIG',
        config: {
          indexer: netCfg.indexer,
          indexerWS: netCfg.indexerWS,
          node: netCfg.node,
          proofServer: netCfg.proofServer,
          networkId: netCfg.networkId,
        },
      };
    }

    case 'UPDATE_CONFIG': {
      await saveConfigOverrides(msg.config);
      if (wallet.isInitialized) {
        await wallet.destroy();
        await initWalletFromStorage();
      }
      return { type: 'CONFIG_UPDATED' };
    }

    case 'GET_SHIELDED_ADDRESSES': {
      if (!wallet.isInitialized) {
        return { type: 'ERROR', message: 'Wallet not initialized' };
      }
      const cfg = resolveConfig();
      const nid = cfg.networkId;
      return {
        type: 'SHIELDED_ADDRESSES',
        coinPublicKey: parseCoinPublicKeyToHex(wallet.shieldedCoinPublicKey, nid),
        encryptionPublicKey: parseEncPublicKeyToHex(wallet.shieldedEncryptionPublicKey, nid),
      };
    }

    case 'SIGN_DATA': {
      if (!wallet.isInitialized) {
        return { type: 'ERROR', message: 'Wallet not initialized' };
      }
      const signOrigin = getOrigin(_sender);
      return new Promise<Response>((outerResolve) => {
        const preview = msg.data.length > 80 ? msg.data.slice(0, 80) + '…' : msg.data;
        addPendingRequest({
          type: 'CONFIRM_SIGN',
          origin: signOrigin,
          data: { dataPreview: preview, dataLength: msg.data.length },
          resolve: async (approved: boolean) => {
            if (!approved) {
              outerResolve({ type: 'ERROR', message: 'Signing rejected by user' });
              return;
            }
            try {
              const signature = await wallet.signData(Buffer.from(msg.data, 'utf-8'));
              outerResolve({
                type: 'DATA_SIGNED',
                signature,
                publicKey: wallet.address,
              });
            } catch (e: any) {
              outerResolve({ type: 'ERROR', message: e.message ?? 'Signing failed' });
            }
          },
          reject: (err: Error) => {
            outerResolve({ type: 'ERROR', message: err.message ?? 'Sign request cancelled' });
          },
        });
      });
    }

    case 'BALANCE_TRANSACTION': {
      if (!wallet.isInitialized) {
        return { type: 'ERROR', message: 'Wallet not initialized' };
      }
      const origin = getOrigin(_sender);
      const txInfo = parseTxInfo(msg.tx);
      return new Promise<Response>((outerResolve) => {
        addPendingRequest({
          type: 'CONFIRM_BALANCE',
          origin,
          data: { action: 'balance', txInfo, txLength: msg.tx.length },
          resolve: async (approved: boolean) => {
            if (!approved) {
              outerResolve({ type: 'ERROR', message: 'Balance rejected by user' });
              return;
            }
            try {
              const tx = await wallet.balanceTransaction(msg.tx);
              outerResolve({ type: 'TX_BALANCED', tx });
            } catch (e: any) {
              outerResolve({ type: 'ERROR', message: e.message ?? 'Balance failed' });
            }
          },
          reject: (err: Error) => {
            outerResolve({ type: 'ERROR', message: err.message ?? 'Balance request cancelled' });
          },
        });
      });
    }

    case 'BALANCE_UNSEALED_TRANSACTION': {
      if (!wallet.isInitialized) {
        return { type: 'ERROR', message: 'Wallet not initialized' };
      }
      const origin2 = getOrigin(_sender);
      const txInfo2 = parseTxInfo(msg.tx);
      return new Promise<Response>((outerResolve) => {
        addPendingRequest({
          type: 'CONFIRM_BALANCE',
          origin: origin2,
          data: { action: 'balanceUnsealed', txInfo: txInfo2, txLength: msg.tx.length },
          resolve: async (approved: boolean) => {
            if (!approved) {
              outerResolve({ type: 'ERROR', message: 'Balance rejected by user' });
              return;
            }
            try {
              const ttl = msg.options?.ttl ? new Date(msg.options.ttl) : undefined;
              const result = await wallet.balanceUnsealedTransaction(msg.tx, ttl ? { ttl } : undefined);
              outerResolve({ type: 'TX_BALANCED', tx: result.tx });
            } catch (e: any) {
              outerResolve({ type: 'ERROR', message: e.message ?? 'Balance failed' });
            }
          },
          reject: (err: Error) => {
            outerResolve({ type: 'ERROR', message: err.message ?? 'Balance request cancelled' });
          },
        });
      });
    }

    case 'SUBMIT_TRANSACTION': {
      if (!wallet.isInitialized) {
        return { type: 'ERROR', message: 'Wallet not initialized' };
      }
      const origin6 = getOrigin(_sender);
      const txInfo6 = parseTxInfo(msg.tx);
      return new Promise<Response>((outerResolve) => {
        addPendingRequest({
          type: 'CONFIRM_SUBMIT',
          origin: origin6,
          data: { txInfo: txInfo6, txLength: msg.tx.length },
          resolve: async (approved: boolean) => {
            if (!approved) {
              outerResolve({ type: 'ERROR', message: 'Submit rejected by user' });
              return;
            }
            try {
              const txHash = await wallet.submitTransaction(msg.tx);
              outerResolve({ type: 'TX_SUBMITTED', txHash });
            } catch (e: any) {
              outerResolve({ type: 'ERROR', message: e.message ?? 'Submit failed' });
            }
          },
          reject: (err: Error) => {
            outerResolve({ type: 'ERROR', message: err.message ?? 'Submit request cancelled' });
          },
        });
      });
    }

    case 'MAKE_TRANSFER': {
      if (!wallet.isInitialized) {
        return { type: 'ERROR', message: 'Wallet not initialized' };
      }
      const origin4 = getOrigin(_sender);
      return new Promise<Response>((outerResolve) => {
        addPendingRequest({
          type: 'CONFIRM_TRANSFER',
          origin: origin4,
          data: {
            summary: msg.outputs.map((o) => ({
              kind: o.kind,
              type: o.type,
              recipient: o.recipient,
              value: o.value.toString(),
            })),
          },
          resolve: async (approved: boolean) => {
            if (!approved) {
              outerResolve({ type: 'ERROR', message: 'Transaction rejected by user' });
              return;
            }
            try {
              const ttl = msg.options?.ttl ? new Date(msg.options.ttl) : undefined;
              const result = await wallet.makeTransfer(msg.outputs, ttl ? { ttl } : undefined);
              outerResolve({ type: 'TX_CREATED', tx: result.tx });
            } catch (e: any) {
              outerResolve({ type: 'ERROR', message: e.message ?? 'Transfer failed' });
            }
          },
          reject: (err: Error) => {
            outerResolve({ type: 'ERROR', message: err.message ?? 'Transfer request cancelled' });
          },
        });
      });
    }

    case 'MAKE_INTENT': {
      if (!wallet.isInitialized) {
        return { type: 'ERROR', message: 'Wallet not initialized' };
      }
      const origin5 = getOrigin(_sender);
      return new Promise<Response>((outerResolve) => {
        addPendingRequest({
          type: 'CONFIRM_INTENT',
          origin: origin5,
          data: {
            inputs: msg.inputs.map((i) => ({ kind: i.kind, type: i.type, value: i.value.toString() })),
            outputs: msg.outputs.map((o) => ({
              kind: o.kind,
              type: o.type,
              recipient: o.recipient,
              value: o.value.toString(),
            })),
          },
          resolve: async (approved: boolean) => {
            if (!approved) {
              outerResolve({ type: 'ERROR', message: 'Intent rejected by user' });
              return;
            }
            try {
              const ttl = msg.options?.ttl ? new Date(msg.options.ttl) : undefined;
              const result = await wallet.makeIntent(msg.inputs, msg.outputs, ttl ? { ttl } : undefined);
              outerResolve({ type: 'TX_CREATED', tx: result.tx });
            } catch (e: any) {
              outerResolve({ type: 'ERROR', message: e.message ?? 'Intent failed' });
            }
          },
          reject: (err: Error) => {
            outerResolve({ type: 'ERROR', message: err.message ?? 'Intent request cancelled' });
          },
        });
      });
    }

    case 'BALANCE_SEALED_TRANSACTION': {
      if (!wallet.isInitialized) {
        return { type: 'ERROR', message: 'Wallet not initialized' };
      }
      const origin3 = getOrigin(_sender);
      const txInfo3 = parseTxInfo(msg.tx);
      return new Promise<Response>((outerResolve) => {
        addPendingRequest({
          type: 'CONFIRM_BALANCE',
          origin: origin3,
          data: { action: 'balanceSealed', txInfo: txInfo3, txLength: msg.tx.length },
          resolve: async (approved: boolean) => {
            if (!approved) {
              outerResolve({ type: 'ERROR', message: 'Balance rejected by user' });
              return;
            }
            try {
              const ttl = msg.options?.ttl ? new Date(msg.options.ttl) : undefined;
              const result = await wallet.balanceSealedTransaction(msg.tx, ttl ? { ttl } : undefined);
              outerResolve({ type: 'TX_BALANCED', tx: result.tx });
            } catch (e: any) {
              outerResolve({ type: 'ERROR', message: e.message ?? 'Balance failed' });
            }
          },
          reject: (err: Error) => {
            outerResolve({ type: 'ERROR', message: err.message ?? 'Balance request cancelled' });
          },
        });
      });
    }

    case 'GET_TX_HISTORY': {
      if (!wallet.isInitialized) {
        return { type: 'ERROR', message: 'Wallet not initialized' };
      }
      try {
        const entries = await wallet.getTxHistory(msg.page, msg.size);
        return { type: 'TX_HISTORY', entries };
      } catch (e: any) {
        return { type: 'ERROR', message: e.message ?? 'Failed to get history' };
      }
    }

    case 'GET_CONNECTION_STATUS': {
      return { type: 'CONNECTION_STATUS', ...wallet.getConnectionStatus() };
    }

    case 'CONNECT_DAPP': {
      if (!wallet.isInitialized) {
        return { type: 'ERROR', message: 'Wallet not initialized' };
      }
      const dappOrigin = msg.origin || getOrigin(_sender);
      const origins = await getApprovedOrigins();
      if (origins.includes(dappOrigin)) {
        return { type: 'DAPP_CONNECTED', apiVersion: '4.0.1' };
      }
      return new Promise<Response>((outerResolve) => {
        addPendingRequest({
          type: 'CONNECT_DAPP',
          origin: dappOrigin,
          data: { origin: dappOrigin },
          resolve: (approved: boolean) => {
            if (approved) {
              approveDAppOrigin(dappOrigin).then(() => {
                outerResolve({ type: 'DAPP_CONNECTED', apiVersion: '4.0.1' });
              });
            } else {
              outerResolve({ type: 'DAPP_ACCESS_DENIED', origin: dappOrigin });
            }
          },
          reject: (err: Error) => {
            outerResolve({ type: 'ERROR', message: err.message ?? 'Connection request cancelled' });
          },
        });
      });
    }

    case 'DISCONNECT_DAPP': {
      try {
        await revokeDAppPermission(msg.origin);
        return { type: 'DAPP_DISCONNECTED' };
      } catch (e: any) {
        return { type: 'ERROR', message: e.message ?? 'Disconnect failed' };
      }
    }

    case 'LIST_DAPP_PERMISSIONS': {
      try {
        const origins = await getApprovedOrigins();
        return { type: 'DAPP_PERMISSIONS', origins };
      } catch (e: any) {
        return { type: 'ERROR', message: e.message ?? 'Failed to list permissions' };
      }
    }

    case 'REVOKE_DAPP_PERMISSION': {
      try {
        await revokeDAppPermission(msg.origin);
        return { type: 'DAPP_DISCONNECTED' };
      } catch (e: any) {
        return { type: 'ERROR', message: e.message ?? 'Revoke failed' };
      }
    }

    case 'APPROVE_DAPP_ORIGIN': {
      try {
        await approveDAppOrigin(msg.origin);
        return { type: 'DAPP_CONNECTED', apiVersion: '4.0.1' };
      } catch (e: any) {
        return { type: 'ERROR', message: e.message ?? 'Approval failed' };
      }
    }

    case 'LIST_PENDING_REQUESTS': {
      return { type: 'PENDING_REQUESTS', requests: getPendingRequestInfo() };
    }

    case 'APPROVE_PENDING_REQUEST': {
      const pr = pendingRequests.get(msg.id);
      if (!pr) {
        return { type: 'ERROR', message: 'Pending request not found or already resolved' };
      }
      removePendingRequest(msg.id);
      pr.resolve(true);
      return { type: 'STATUS', connected: true, synced: true, networkId: 'undeployed' };
    }

    case 'REJECT_PENDING_REQUEST': {
      const pr2 = pendingRequests.get(msg.id);
      if (!pr2) {
        return { type: 'ERROR', message: 'Pending request not found or already resolved' };
      }
      removePendingRequest(msg.id);
      pr2.reject(new Error('Request rejected by user'));
      return { type: 'STATUS', connected: true, synced: true, networkId: 'undeployed' };
    }

    case 'LIST_ACCOUNTS': {
      const accounts = await WalletManager.listStoredAccounts();
      const activeIndex = await WalletManager.getActiveAccountIndex();
      return { type: 'ACCOUNTS_LIST', accounts, activeIndex };
    }

    case 'GET_ACTIVE_ACCOUNT': {
      const accs = await WalletManager.listStoredAccounts();
      const active = await WalletManager.getActiveAccountIndex();
      const current = accs.find((a) => a.index === active);
      return { type: 'ACCOUNTS_LIST', accounts: accs, activeIndex: active };
    }

    case 'SWITCH_ACCOUNT': {
      if (!wallet.isInitialized) {
        return { type: 'ERROR', message: 'Wallet not initialized' };
      }
      try {
        await wallet.switchAccount(msg.index);
        await startBackgroundSync(wallet.address);
        return { type: 'ACCOUNT_SWITCHED', index: msg.index };
      } catch (e: any) {
        return { type: 'ERROR', message: e.message ?? 'Failed to switch account' };
      }
    }

    case 'CREATE_ACCOUNT': {
      if (!wallet.isInitialized) {
        return { type: 'ERROR', message: 'Wallet not initialized' };
      }
      try {
        const account = await wallet.createAccount(msg.name);
        return { type: 'ACCOUNT_CREATED', account };
      } catch (e: any) {
        return { type: 'ERROR', message: e.message ?? 'Failed to create account' };
      }
    }

    case 'RENAME_ACCOUNT': {
      try {
        await wallet.renameAccount(msg.index, msg.name);
        return { type: 'ACCOUNT_RENAMED' };
      } catch (e: any) {
        return { type: 'ERROR', message: e.message ?? 'Failed to rename account' };
      }
    }

    case 'REMOVE_ACCOUNT': {
      try {
        await wallet.removeAccount(msg.index);
        return { type: 'ACCOUNT_REMOVED' };
      } catch (e: any) {
        return { type: 'ERROR', message: e.message ?? 'Failed to remove account' };
      }
    }

    case 'PROVING_CHECK': {
      try {
        const serialized = new Uint8Array(msg.serializedPreimage);
        const keyMaterial = msg.zkConfig
          ? zkConfigToProvingKeyMaterial({
              circuitId: msg.keyLocation,
              proverKey: new Uint8Array(msg.zkConfig.proverKey),
              verifierKey: new Uint8Array(msg.zkConfig.verifierKey),
              zkir: new Uint8Array(msg.zkConfig.zkir),
            })
          : undefined;

        const payload = createCheckPayload(serialized, keyMaterial?.ir);

        const cfg = resolveConfig();
        const checkUrl = cfg.proofServer.replace(/\/$/, '') + '/check';
        const response = await fetch(checkUrl, {
          method: 'POST',
          body: new Uint8Array(payload),
          headers: { 'Content-Type': 'application/octet-stream' },
          signal: AbortSignal.timeout(300000),
        });
        if (!response.ok) {
          throw new Error(`Proof server check failed: ${response.status} ${response.statusText}`);
        }
        const buf = await response.arrayBuffer();
        const parsed = parseCheckResult(new Uint8Array(buf));

        return {
          type: 'PROVING_CHECK_RESULT',
          result: parsed.map((v: bigint | undefined) => (v !== undefined ? v.toString() : undefined)),
        };
      } catch (e: any) {
        return { type: 'ERROR', message: `Proving check failed: ${e.message}` };
      }
    }

    case 'PROVING_PROVE': {
      try {
        const serialized = new Uint8Array(msg.serializedPreimage);
        const keyMaterial = msg.zkConfig
          ? zkConfigToProvingKeyMaterial({
              circuitId: msg.keyLocation,
              proverKey: new Uint8Array(msg.zkConfig.proverKey),
              verifierKey: new Uint8Array(msg.zkConfig.verifierKey),
              zkir: new Uint8Array(msg.zkConfig.zkir),
            })
          : undefined;

        const overwriteBindingInput = msg.overwriteBindingInput ? BigInt(msg.overwriteBindingInput) : undefined;
        const payload = createProvingPayload(serialized, overwriteBindingInput, keyMaterial);

        const cfg = resolveConfig();
        const proveUrl = cfg.proofServer.replace(/\/$/, '') + '/prove';
        const response = await fetch(proveUrl, {
          method: 'POST',
          body: new Uint8Array(payload),
          headers: { 'Content-Type': 'application/octet-stream' },
          signal: AbortSignal.timeout(300000),
        });
        if (!response.ok) {
          throw new Error(`Proof server prove failed: ${response.status} ${response.statusText}`);
        }
        const buf = await response.arrayBuffer();

        return {
          type: 'PROVING_PROVE_RESULT',
          result: Array.from(new Uint8Array(buf)),
        };
      } catch (e: any) {
        return { type: 'ERROR', message: `Proving failed: ${e.message}` };
      }
    }
  }
}

initWalletFromStorage();

chrome.alarms.create('keepAlive', { periodInMinutes: 0.4 });
chrome.alarms.onAlarm.addListener(() => {});

chrome.runtime.onStartup.addListener(async () => {
  await initWalletFromStorage();
});

chrome.runtime.onMessage.addListener(
  (msg: Message, _sender: chrome.runtime.MessageSender, sendResponse: (res: Response) => void) => {
    handleMessage(msg, _sender).then(sendResponse);
    return true;
  },
);

chrome.runtime.onConnect.addListener((port) => {
  if (port.name === 'popup') {
    port.onDisconnect.addListener(() => {});
  }
});
