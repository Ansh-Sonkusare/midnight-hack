import { Buffer } from 'buffer';
globalThis.Buffer = Buffer;

import { WalletManager } from './lib/wallet';
import { fetchUnshieldedHistory } from './lib/indexer';
import { CONFIG, DEV_SEED, STORAGE_KEYS, NETWORK_ID } from './lib/config';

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
  | { type: 'SUBMIT_TRANSACTION'; tx: string };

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
  | { type: 'TX_SUBMITTED'; txHash: string };

const wallet = new WalletManager();

async function initWalletFromStorage(): Promise<boolean> {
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
