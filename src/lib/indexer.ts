import { CONFIG, STORAGE_KEYS } from './config';
import type { TxRecord } from './wallet';

export async function fetchUnshieldedHistory(
  address: string,
  limit: number = 50,
): Promise<TxRecord[]> {
  const stored = await chrome.storage.local.get(STORAGE_KEYS.TX_HISTORY);
  const txs: TxRecord[] = (stored[STORAGE_KEYS.TX_HISTORY] ?? []).filter(
    (tx: any) => tx != null && typeof tx.amount === 'string',
  );

  try {
    const data = await queryLatestTransactions(address);
    const merged = mergeTransactions(txs, data);
    await chrome.storage.local.set({
      [STORAGE_KEYS.TX_HISTORY]: merged.slice(0, 100),
    });
    return merged.slice(0, limit);
  } catch {
    return txs.slice(0, limit);
  }
}

interface IndexerUnshieldedOutput {
  owner: string;
  value: string;
  tokenType: string;
  intentHash: string;
  outputIndex: number;
}

interface IndexerTx {
  hash: string;
  block: { height: number } | null;
  unshieldedCreatedOutputs: IndexerUnshieldedOutput[];
  unshieldedSpentOutputs: IndexerUnshieldedOutput[];
}

const LATEST_BLOCK_QUERY = `
query {
  block {
    height
  }
}`;

const BLOCK_TRANSACTIONS_QUERY = `
query BlockTransactions($height: Int!) {
  block(offset: { height: $height }) {
    transactions {
      id
      hash
      block { height }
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
  return addr.startsWith('0x') ? addr.slice(2) : addr;
}

function mergeTransactions(
  local: TxRecord[],
  incoming: TxRecord[],
): TxRecord[] {
  const seen = new Set(local.map((tx) => tx.hash));
  const merged = [...local];
  for (const tx of incoming) {
    if (!seen.has(tx.hash)) {
      merged.push(tx);
      seen.add(tx.hash);
    }
  }
  merged.sort((a, b) => b.timestamp - a.timestamp);
  return merged;
}

async function queryBlockTransactions(
  height: number,
): Promise<IndexerTx[]> {
  const res = await fetch(CONFIG.indexer, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      query: BLOCK_TRANSACTIONS_QUERY,
      variables: { height },
    }),
  });

  if (!res.ok) {
    throw new Error(`Indexer request failed: ${res.statusText}`);
  }

  const json = await res.json();
  if (json.errors) {
    return [];
  }

  return json.data?.block?.transactions ?? [];
}

async function queryLatestTransactions(
  address: string,
): Promise<TxRecord[]> {
  const heightRes = await fetch(CONFIG.indexer, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ query: LATEST_BLOCK_QUERY }),
  });

  if (!heightRes.ok) {
    throw new Error(`Indexer request failed: ${heightRes.statusText}`);
  }

  const heightJson = await heightRes.json();
  if (heightJson.errors) {
    throw new Error(`Indexer error: ${heightJson.errors[0].message}`);
  }

  const latestHeight: number | undefined = heightJson.data?.block?.height;
  if (latestHeight == null) {
    return [];
  }

  const start = Math.max(1, latestHeight - 49);
  const heights: number[] = [];
  for (let h = start; h <= latestHeight; h++) heights.push(h);

  const results = await Promise.all(heights.map(queryBlockTransactions));

  const normalizedAddr = normalizeAddress(address);
  const records: TxRecord[] = [];
  const seenHashes = new Set<string>();

  for (const txs of results) {
    for (const tx of txs) {
      if (seenHashes.has(tx.hash)) continue;
      seenHashes.add(tx.hash);

      const incoming = tx.unshieldedCreatedOutputs?.find(
        (o) => normalizeAddress(o.owner) === normalizedAddr,
      );
      const outgoing = tx.unshieldedSpentOutputs?.find(
        (o) => normalizeAddress(o.owner) === normalizedAddr,
      );

      if (incoming) {
        records.push({
          hash: tx.hash,
          type: 'received',
          amount: incoming.value,
          counterparty: incoming.owner,
          timestamp: Date.now(),
        });
      }

      if (outgoing) {
        records.push({
          hash: tx.hash,
          type: 'sent',
          amount: outgoing.value,
          counterparty: outgoing.owner,
          timestamp: Date.now(),
        });
      }
    }
  }

  return records;
}
