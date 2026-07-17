import { Buffer } from 'buffer';
globalThis.Buffer = Buffer;

import { WalletManager } from './lib/wallet';
import { fetchUnshieldedHistory } from './lib/indexer';
import { CONFIG, DEV_SEED, STORAGE_KEYS, NETWORK_ID } from './lib/config';

const DAPP_PERMISSIONS_KEY = 'dapp_permissions';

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
  | { type: 'APPROVE_DAPP_ORIGIN'; origin: string };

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
  | { type: 'DAPP_ACCESS_DENIED'; origin: string };

const wallet = new WalletManager();

async function initWalletFromStorage(): Promise<boolean> {
  // Clear any corrupted tx history from old BigInt storage bug
  await chrome.storage.local.remove(STORAGE_KEYS.TX_HISTORY);

  const result = await chrome.storage.local.get(STORAGE_KEYS.SEED);
  const seed: string | undefined = result[STORAGE_KEYS.SEED];

  if (!seed) {
    return false;
  }

  try {
    await wallet.initFromSeed(seed);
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

async function handleMessage(msg: Message): Promise<Response> {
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

    case 'GET_HISTORY': {
      if (!wallet.isInitialized) {
        return { type: 'ERROR', message: 'Wallet not initialized' };
      }
      try {
        const txs = await fetchUnshieldedHistory(wallet.address, msg.limit);
        if (txs.length > 0) return { type: 'HISTORY', txs };
      } catch {}
      try {
        const entries = await wallet.getTxHistory(0, msg.limit ?? 50);
        const txs = entries.map((e) => {
          const utxo = e.spentUtxos[0] ?? e.createdUtxos[0];
          return {
            hash: e.hash,
            type: (e.spentUtxos.length > 0 ? 'sent' : 'received') as 'sent' | 'received',
            amount: utxo?.value?.toString() ?? e.fees?.toString() ?? '0',
            counterparty: utxo?.owner ?? '',
            timestamp: e.timestamp.getTime(),
          };
        });
        return { type: 'HISTORY', txs };
      } catch (e: any) {
        return { type: 'ERROR', message: e.message ?? 'Failed to fetch history' };
      }
    }

    case 'SEND_NIGHT': {
      if (!wallet.isInitialized) {
        return { type: 'ERROR', message: 'Wallet not initialized' };
      }
      try {
        const txHash = await wallet.sendNight(msg.to, BigInt(msg.amount));
        const stored = await chrome.storage.local.get(STORAGE_KEYS.TX_HISTORY);
        const history: any[] = stored[STORAGE_KEYS.TX_HISTORY] ?? [];
        history.unshift({
          hash: txHash,
          type: 'sent',
          amount: msg.amount,
          counterparty: msg.to,
          timestamp: Date.now(),
        });
        await chrome.storage.local.set({ [STORAGE_KEYS.TX_HISTORY]: history.slice(0, 100) });
        return { type: 'TX_RESULT', txHash };
      } catch (e: any) {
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

    case 'RESET_WALLET': {
      await wallet.destroy();
      await chrome.storage.local.remove([STORAGE_KEYS.SEED, STORAGE_KEYS.MNEMONIC, STORAGE_KEYS.TX_HISTORY]);
      return { type: 'WALLET_RESET' };
    }

    case 'GET_CONFIGURATION': {
      return {
        type: 'CONFIGURATION',
        networkId: NETWORK_ID,
        indexerUri: CONFIG.indexer,
        indexerWsUri: CONFIG.indexerWS,
        proverServerUri: CONFIG.proofServer,
        substrateNodeUri: CONFIG.node,
      };
    }

    case 'GET_SHIELDED_ADDRESSES': {
      if (!wallet.isInitialized) {
        return { type: 'ERROR', message: 'Wallet not initialized' };
      }
      return {
        type: 'SHIELDED_ADDRESSES',
        coinPublicKey: wallet.shieldedCoinPublicKey,
        encryptionPublicKey: wallet.shieldedEncryptionPublicKey,
      };
    }

    case 'SIGN_DATA': {
      if (!wallet.isInitialized) {
        return { type: 'ERROR', message: 'Wallet not initialized' };
      }
      try {
        const signature = await wallet.signData(Buffer.from(msg.data, 'utf-8'));
        return {
          type: 'DATA_SIGNED',
          signature,
          publicKey: wallet.address,
        };
      } catch (e: any) {
        return { type: 'ERROR', message: e.message ?? 'Signing failed' };
      }
    }

    case 'BALANCE_TRANSACTION': {
      if (!wallet.isInitialized) {
        return { type: 'ERROR', message: 'Wallet not initialized' };
      }
      try {
        const tx = await wallet.balanceTransaction(msg.tx);
        return { type: 'TX_BALANCED', tx };
      } catch (e: any) {
        return { type: 'ERROR', message: e.message ?? 'Balance failed' };
      }
    }

    case 'BALANCE_UNSEALED_TRANSACTION': {
      if (!wallet.isInitialized) {
        return { type: 'ERROR', message: 'Wallet not initialized' };
      }
      try {
        const ttl = msg.options?.ttl ? new Date(msg.options.ttl) : undefined;
        const result = await wallet.balanceUnsealedTransaction(msg.tx, ttl ? { ttl } : undefined);
        return { type: 'TX_BALANCED', tx: result.tx };
      } catch (e: any) {
        return { type: 'ERROR', message: e.message ?? 'Balance failed' };
      }
    }

    case 'SUBMIT_TRANSACTION': {
      if (!wallet.isInitialized) {
        return { type: 'ERROR', message: 'Wallet not initialized' };
      }
      try {
        const txHash = await wallet.submitTransaction(msg.tx);
        return { type: 'TX_SUBMITTED', txHash };
      } catch (e: any) {
        return { type: 'ERROR', message: e.message ?? 'Submit failed' };
      }
    }

    case 'MAKE_TRANSFER': {
      if (!wallet.isInitialized) {
        return { type: 'ERROR', message: 'Wallet not initialized' };
      }
      try {
        const ttl = msg.options?.ttl ? new Date(msg.options.ttl) : undefined;
        const result = await wallet.makeTransfer(msg.outputs, ttl ? { ttl } : undefined);
        return { type: 'TX_CREATED', tx: result.tx };
      } catch (e: any) {
        return { type: 'ERROR', message: e.message ?? 'Transfer failed' };
      }
    }

    case 'MAKE_INTENT': {
      if (!wallet.isInitialized) {
        return { type: 'ERROR', message: 'Wallet not initialized' };
      }
      try {
        const ttl = msg.options?.ttl ? new Date(msg.options.ttl) : undefined;
        const result = await wallet.makeIntent(msg.inputs, msg.outputs, ttl ? { ttl } : undefined);
        return { type: 'TX_CREATED', tx: result.tx };
      } catch (e: any) {
        return { type: 'ERROR', message: e.message ?? 'Intent failed' };
      }
    }

    case 'BALANCE_SEALED_TRANSACTION': {
      if (!wallet.isInitialized) {
        return { type: 'ERROR', message: 'Wallet not initialized' };
      }
      try {
        const ttl = msg.options?.ttl ? new Date(msg.options.ttl) : undefined;
        const result = await wallet.balanceSealedTransaction(msg.tx, ttl ? { ttl } : undefined);
        return { type: 'TX_BALANCED', tx: result.tx };
      } catch (e: any) {
        return { type: 'ERROR', message: e.message ?? 'Balance failed' };
      }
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
      try {
        await approveDAppOrigin(msg.origin);
        return { type: 'DAPP_CONNECTED', apiVersion: '4.0.1' };
      } catch (e: any) {
        return { type: 'ERROR', message: e.message ?? 'Connect failed' };
      }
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
    handleMessage(msg).then(sendResponse);
    return true;
  },
);
