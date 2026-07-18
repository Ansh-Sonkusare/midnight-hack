import { resolveConfig, STORAGE_KEYS } from './config';
import type { TxRecord } from './wallet';

const SYNC_VERSION = 2;
const SYNC_VERSION_KEY = 'sync_cache_version';
const BATCH_SIZE = 500;
const BATCH_DELAY = 2000;
const POLL_DELAY = 15000;

let syncTimer: ReturnType<typeof setTimeout> | null = null;
let syncingAddress: string | null = null;
let isPaused = false;

interface AddressState {
  scannedUpTo: number;   // highest block scanned INCLUSIVE, decreases from totalBlocks to 0
  totalBlocks: number;   // latest chain height when checked
  txs: TxRecord[];
}

interface SyncStore {
  [address: string]: AddressState;
}

export interface SyncProgress {
  scannedUpTo: number;
  totalBlocks: number;
  txCount: number;
  complete: boolean;
}

export async function getLatestBlockHeight(): Promise<number | undefined> {
  const res = await fetch(resolveConfig().indexer, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ query: '{ block { height } }' }),
    signal: AbortSignal.timeout(5000),
  });
  if (!res.ok) return undefined;
  const json = await res.json();
  return json.data?.block?.height;
}

async function loadStore(): Promise<SyncStore> {
  const stored = await chrome.storage.local.get(STORAGE_KEYS.SYNC_STATE);
  return stored[STORAGE_KEYS.SYNC_STATE] ?? {};
}

async function saveStore(store: SyncStore): Promise<void> {
  await chrome.storage.local.set({ [STORAGE_KEYS.SYNC_STATE]: store });
}

export async function getSyncProgress(address: string): Promise<SyncProgress | null> {
  const store = await loadStore();
  const s = store[address];
  if (!s) return null;
  const complete = s.totalBlocks > 0 && s.scannedUpTo <= 0;
  return { scannedUpTo: s.scannedUpTo, totalBlocks: s.totalBlocks, txCount: s.txs.length, complete };
}

export async function getCachedTxs(address: string, limit = 50): Promise<TxRecord[]> {
  const store = await loadStore();
  const s = store[address];
  if (!s || s.txs.length === 0) return [];
  const normAddr = normalizeAddress(address);
  const cleaned = s.txs.filter((tx) => !(tx.type === 'received' && normalizeAddress(tx.counterparty) === normAddr));
  if (cleaned.length !== s.txs.length) {
    s.txs = cleaned;
    store[address] = s;
    await saveStore(store);
  }
  const sorted = [...cleaned].sort((a, b) => b.timestamp - a.timestamp);
  return sorted.slice(0, limit);
}

export async function startBackgroundSync(address: string): Promise<void> {
  if (syncTimer) {
    clearTimeout(syncTimer);
    syncTimer = null;
  }
  const { [SYNC_VERSION_KEY]: stored } = await chrome.storage.local.get(SYNC_VERSION_KEY);
  if (stored !== SYNC_VERSION) {
    console.log(`[Sync] cache version mismatch (${stored ?? 'none'} -> ${SYNC_VERSION}), clearing`);
    await chrome.storage.local.remove([STORAGE_KEYS.SYNC_STATE, STORAGE_KEYS.TX_HISTORY]);
    await chrome.storage.local.set({ [SYNC_VERSION_KEY]: SYNC_VERSION });
  }
  syncingAddress = address;
  isPaused = false;
  scheduleBatch(address);
}

export function stopBackgroundSync(): void {
  if (syncTimer) {
    clearTimeout(syncTimer);
    syncTimer = null;
  }
  syncingAddress = null;
}

function scheduleBatch(address: string): void {
  if (isPaused || syncingAddress !== address) return;
  syncTimer = setTimeout(() => runBatch(address), BATCH_DELAY);
}

function normalizeState(raw: any): AddressState {
  const s: AddressState = { scannedUpTo: 0, totalBlocks: 0, txs: [] };
  if (!raw) return s;
  if (typeof raw.scannedUpTo === 'number') s.scannedUpTo = raw.scannedUpTo;
  else if (typeof raw.lastScannedBlock === 'number') s.scannedUpTo = raw.lastScannedBlock;
  if (typeof raw.totalBlocks === 'number') s.totalBlocks = raw.totalBlocks;
  if (Array.isArray(raw.txs)) s.txs = raw.txs;
  return s;
}

async function runBatch(address: string): Promise<void> {
  if (isPaused || syncingAddress !== address) return;

  const store = await loadStore();
  const raw = store[address];
  const s: AddressState = raw
    ? normalizeState(raw)
    : { scannedUpTo: 0, totalBlocks: 0, txs: [] };

  const latestHeight = await getLatestBlockHeight();
  if (latestHeight == null) {
    console.warn('[Sync] cannot get latest block height, retrying...');
    scheduleBatch(address);
    return;
  }

  // First run for this address: start from the tip
  if (s.totalBlocks === 0 && !raw) {
    s.totalBlocks = latestHeight;
    s.scannedUpTo = latestHeight;
  } else if (s.totalBlocks < latestHeight) {
    const oldTotal = s.totalBlocks;
    s.totalBlocks = latestHeight;
    if (s.scannedUpTo <= 0 && oldTotal > 0) {
      // Was fully synced — scan ONLY the new blocks, then return to polling
      const newStart = oldTotal + 1;
      const heights: number[] = [];
      for (let h = newStart; h <= latestHeight; h++) heights.push(h);
      try {
        const results = await Promise.all(heights.map(queryBlockTransactions));
        const normalizedAddr = normalizeAddress(address);
        const seen = new Set(s.txs.map((t) => t.hash));
        let newCount = 0;
        for (const r of results) {
          newCount += txsFromBlockResult(r, normalizedAddr, seen, s.txs);
        }
        console.log(`[Sync] new blocks ${newStart}-${latestHeight}, ${newCount} new txs, ${s.txs.length} total`);
      } catch (e: any) {
        console.warn(`[Sync] new blocks ${newStart}-${latestHeight} failed:`, e.message);
      }
      store[address] = s;
      await saveStore(store);
      syncTimer = setTimeout(() => runBatch(address), POLL_DELAY);
      return;
    }
    // Mid-sync, chain grew — update total, keep scanning
  }

  if (s.scannedUpTo <= 0) {
    // Fully synced. Poll for new blocks later.
    store[address] = s;
    await saveStore(store);
    syncTimer = setTimeout(() => runBatch(address), POLL_DELAY);
    return;
  }

  // Scan from top down: batchStart..batchEnd inclusive
  const batchEnd = s.scannedUpTo;
  const batchStart = Math.max(1, batchEnd - BATCH_SIZE + 1);
  const heights: number[] = [];
  for (let h = batchStart; h <= batchEnd; h++) heights.push(h);

  try {
    const results = await Promise.all(heights.map(queryBlockTransactions));
    const normalizedAddr = normalizeAddress(address);
    const seen = new Set(s.txs.map((t) => t.hash));
    let newCount = 0;

    for (const r of results) {
      newCount += txsFromBlockResult(r, normalizedAddr, seen, s.txs);
    }

    s.scannedUpTo = batchStart - 1;
    store[address] = s;
    await saveStore(store);
    console.log(`[Sync] scanned blocks ${batchStart}-${batchEnd} (${s.totalBlocks - s.scannedUpTo}/${s.totalBlocks}), ${newCount} new txs, ${s.txs.length} total`);
  } catch (e: any) {
    console.warn(`[Sync] batch ${batchStart}-${batchEnd} failed:`, e.message);
  }

  scheduleBatch(address);
}

interface IndexerUnshieldedOutput {
  owner: string;
  value: string;
  tokenType: string;
  intentHash: string;
  outputIndex: number;
}

interface IndexerBlockResult {
  txs: IndexerTx[];
  timestamp: number; // ms
}

interface IndexerTx {
  hash: string;
  block: { height: number; timestamp?: string } | null;
  unshieldedCreatedOutputs: IndexerUnshieldedOutput[];
  unshieldedSpentOutputs: IndexerUnshieldedOutput[];
}

const BLOCK_TRANSACTIONS_QUERY = `
query BlockTransactions($height: Int!) {
  block(offset: { height: $height }) {
    height
    timestamp
    transactions {
      id
      hash
      block { height timestamp }
      unshieldedCreatedOutputs {
        owner value tokenType intentHash outputIndex
      }
      unshieldedSpentOutputs {
        owner value tokenType intentHash outputIndex
      }
    }
  }
}`;

function normalizeAddress(addr: string): string {
  const s = addr.startsWith('0x') ? addr.slice(2) : addr;
  return s.toLowerCase();
}

function txsFromBlockResult(result: IndexerBlockResult, normalizedAddr: string, seen: Set<string>, txs: TxRecord[]): number {
  let newCount = 0;
  for (const tx of result.txs) {
    if (seen.has(tx.hash)) continue;
    seen.add(tx.hash);
    const spending = (tx.unshieldedSpentOutputs ?? []).filter(
      (o) => normalizeAddress(o.owner) === normalizedAddr,
    );
    const receiving = (tx.unshieldedCreatedOutputs ?? []).filter(
      (o) => normalizeAddress(o.owner) === normalizedAddr,
    );
    if (spending.length > 0) {
      const totalSpent = spending.reduce((s, o) => s + BigInt(o.value), 0n);
      const changeBack = receiving.reduce((s, o) => s + BigInt(o.value), 0n);
      const net = totalSpent - changeBack;
      if (net > 0n) {
        txs.push({ hash: tx.hash, type: 'sent', amount: net.toString(), counterparty: spending[0].owner, timestamp: result.timestamp });
        newCount++;
      }
    }
    if (receiving.length > 0 && spending.length === 0) {
      for (const inc of receiving) {
        txs.push({ hash: tx.hash, type: 'received', amount: inc.value, counterparty: inc.owner, timestamp: result.timestamp });
        newCount++;
      }
    }
  }
  return newCount;
}

async function queryBlockTransactions(height: number): Promise<IndexerBlockResult> {
  const res = await fetch(resolveConfig().indexer, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      query: BLOCK_TRANSACTIONS_QUERY,
      variables: { height },
    }),
    signal: AbortSignal.timeout(10000),
  });

  if (!res.ok) {
    throw new Error(`Indexer request failed: ${res.statusText}`);
  }

  const json = await res.json();
  if (json.errors) return { txs: [], timestamp: Date.now() };
  const block = json.data?.block;
  if (!block) return { txs: [], timestamp: Date.now() };
  const ts = block.timestamp ? new Date(block.timestamp).getTime() : Date.now();
  return { txs: block.transactions ?? [], timestamp: isNaN(ts) ? Date.now() : ts };
}

export async function fetchUnshieldedHistory(
  address: string,
  limit: number = 50,
): Promise<TxRecord[]> {
  const cached = await getCachedTxs(address, limit);
  return cached;
}
