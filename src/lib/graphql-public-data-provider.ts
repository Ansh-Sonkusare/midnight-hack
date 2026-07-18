import { ContractState } from '@midnight-ntwrk/compact-runtime';
import { LedgerParameters, Transaction, ZswapChainState } from '@midnight-ntwrk/ledger-v8';
import {
  type PublicDataProvider,
  type UnshieldedBalances,
  type FinalizedTxData,
  type ContractStateObservableConfig,
  type BlockHeightConfig,
  type BlockHashConfig,
  type TxStatus,
  FailEntirely,
  FailFallible,
  SucceedEntirely,
} from '@midnight-ntwrk/midnight-js-types';
import { type Observable, type ContractAddress, type TransactionId } from '@midnight-ntwrk/midnight-js-types';
import { Subject, Observable as RxObservable } from 'rxjs';

const hexToBytes = (hex: string): Uint8Array => {
  const h = hex.startsWith('0x') ? hex.slice(2) : hex;
  const bytes = new Uint8Array(h.length / 2);
  for (let i = 0; i < h.length; i += 2) bytes[i / 2] = parseInt(h.substring(i, i + 2), 16);
  return bytes;
};

const bytesToHex = (bytes: Uint8Array): string => {
  let hex = '';
  for (const b of bytes) hex += b.toString(16).padStart(2, '0');
  return hex;
};

const encodeAddress = (addr: ContractAddress): string => {
  if (typeof addr === 'string') return addr;
  if (addr instanceof Uint8Array) return bytesToHex(addr);
  if (addr && typeof (addr as any).bytes === 'function') return bytesToHex((addr as any).bytes());
  if (addr && typeof (addr as any).toBytes === 'function') return bytesToHex((addr as any).toBytes());
  return String(addr);
};

const POLL_INTERVAL = 2000;

const CONTRACT_STATE_QUERY = `query CONTRACT_STATE_QUERY($address: HexEncoded!, $offset: ContractActionOffset) {
  contractAction(address: $address, offset: $offset) { state }
}`;

const BOTH_STATE_QUERY = `query BOTH_STATE_QUERY($address: HexEncoded!, $offset: ContractActionOffset) {
  contractAction(address: $address, offset: $offset) { state zswapState transaction { block { ledgerParameters } } }
}`;

const DEPLOY_CONTRACT_STATE_QUERY = `query DEPLOY_CONTRACT_STATE_TX_QUERY($address: HexEncoded!) {
  contractAction(address: $address) {
    ... on ContractDeploy { state }
    ... on ContractUpdate { state }
    ... on ContractCall { deploy { transaction { contractActions { address state } } } }
  }
}`;

const DEPLOY_TX_QUERY = `query DEPLOY_TX_QUERY($address: HexEncoded!) {
  contractAction(address: $address) {
    ... on ContractDeploy { transaction { id protocolVersion raw hash contractActions { address } block { height hash author timestamp } unshieldedCreatedOutputs { owner intentHash tokenType value } unshieldedSpentOutputs { owner intentHash tokenType value } ... on RegularTransaction { identifiers fees { estimatedFees paidFees } transactionResult { status segments { id success } } } } }
    ... on ContractUpdate { transaction { id protocolVersion raw hash contractActions { address } block { height hash author timestamp } unshieldedCreatedOutputs { owner intentHash tokenType value } unshieldedSpentOutputs { owner intentHash tokenType value } ... on RegularTransaction { identifiers fees { estimatedFees paidFees } transactionResult { status segments { id success } } } } }
    ... on ContractCall { deploy { transaction { id protocolVersion raw hash contractActions { address } block { height hash author timestamp } unshieldedCreatedOutputs { owner intentHash tokenType value } unshieldedSpentOutputs { owner intentHash tokenType value } ... on RegularTransaction { identifiers fees { estimatedFees paidFees } transactionResult { status segments { id success } } } } } }
  }
}`;

const TX_ID_QUERY = `query TX_ID_QUERY($offset: TransactionOffset!) {
  transactions(offset: $offset) {
    id protocolVersion raw hash unshieldedCreatedOutputs { owner intentHash tokenType value } unshieldedSpentOutputs { owner intentHash tokenType value } block { height hash author timestamp }
    ... on RegularTransaction { identifiers fees { estimatedFees paidFees } transactionResult { status segments { id success } } }
  }
}`;

const UNSHIELDED_BALANCE_QUERY = `query UNSHIELDED_BALANCE_QUERY($address: HexEncoded!) {
  contractAction(address: $address) {
    ... on ContractDeploy { unshieldedBalances { tokenType amount } }
    ... on ContractUpdate { unshieldedBalances { tokenType amount } }
    ... on ContractCall { deploy { unshieldedBalances { tokenType amount } } }
  }
}`;

async function graphqlQuery(url: string, query: string, variables: Record<string, any>): Promise<any> {
  const response = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ query, variables }),
  });
  if (!response.ok) throw new Error(`GraphQL error: ${response.status} ${response.statusText}`);
  const json = await response.json();
  if (json.errors) throw new Error(`GraphQL errors: ${JSON.stringify(json.errors)}`);
  return json.data;
}

function toTxStatus(status: string): TxStatus {
  const map: Record<string, TxStatus> = { FAILURE: FailEntirely, PARTIAL_SUCCESS: FailFallible, SUCCESS: SucceedEntirely };
  if (status in map) return map[status];
  throw new Error(`Unexpected status: ${status}`);
}

function isRegularTransaction(tx: any): boolean {
  return tx.transactionResult !== undefined;
}

function deserializeTransaction(raw: string): Transaction<any, any, any> {
  return Transaction.deserialize('signature', 'proof', 'binding', hexToBytes(raw));
}

async function pollForResult<T>(
  url: string,
  query: string,
  variables: Record<string, any>,
  check: (data: any) => T | null,
  interval: number = POLL_INTERVAL,
  timeout: number = 120000,
): Promise<T> {
  const start = Date.now();
  while (Date.now() - start < timeout) {
    const data = await graphqlQuery(url, query, variables);
    const result = check(data);
    if (result !== null) return result;
    await new Promise((r) => setTimeout(r, interval));
  }
  throw new Error('Polling timed out');
}

export function graphqlPublicDataProvider(indexerUrl: string): PublicDataProvider {
  const url = indexerUrl;

  return {
    async queryContractState(
      contractAddress: ContractAddress,
      config?: BlockHeightConfig | BlockHashConfig,
    ): Promise<ContractState | null> {
      const variables: any = { address: encodeAddress(contractAddress) };
      if (config) {
        variables.offset = config.type === 'blockHeight'
          ? { blockOffset: { height: config.blockHeight } }
          : { blockOffset: { hash: config.blockHash } };
      }
      const data = await graphqlQuery(url, CONTRACT_STATE_QUERY, variables);
      const raw = data?.contractAction?.state;
      return raw != null ? ContractState.deserialize(hexToBytes(raw)) : null;
    },

    async queryZSwapAndContractState(
      contractAddress: ContractAddress,
      config?: BlockHeightConfig | BlockHashConfig,
    ): Promise<[any, ContractState, any] | null> {
      const variables: any = { address: encodeAddress(contractAddress) };
      if (config) {
        variables.offset = config.type === 'blockHeight'
          ? { blockOffset: { height: config.blockHeight } }
          : { blockOffset: { hash: config.blockHash } };
      }
      const data = await graphqlQuery(url, BOTH_STATE_QUERY, variables);
      const action = data?.contractAction;
      if (!action) return null;
      const zswapState = action.zswapState ? ZswapChainState.deserialize(hexToBytes(action.zswapState)) : null;
      const contractState = action.state ? ContractState.deserialize(hexToBytes(action.state)) : null;
      const ledgerParams = action.transaction?.block?.ledgerParameters
        ? LedgerParameters.deserialize(hexToBytes(action.transaction.block.ledgerParameters))
        : LedgerParameters.initialParameters();
      if (!zswapState || !contractState) return null;
      return [zswapState, contractState, ledgerParams];
    },

    async queryDeployContractState(contractAddress: ContractAddress): Promise<ContractState | null> {
      const data = await graphqlQuery(url, DEPLOY_CONTRACT_STATE_QUERY, { address: encodeAddress(contractAddress) });
      const action = data?.contractAction;
      if (!action) return null;
      let raw: string | undefined;
      if (action.state) {
        raw = action.state;
      } else if (action.deploy?.transaction?.contractActions?.length > 0) {
        raw = action.deploy.transaction.contractActions[0].state;
      }
      return raw != null ? ContractState.deserialize(hexToBytes(raw)) : null;
    },

    async queryUnshieldedBalances(
      contractAddress: ContractAddress,
      _config?: BlockHeightConfig | BlockHashConfig,
    ): Promise<UnshieldedBalances | null> {
      const data = await graphqlQuery(url, UNSHIELDED_BALANCE_QUERY, { address: encodeAddress(contractAddress) });
      const action = data?.contractAction;
      if (!action) return null;
      const balances = action.unshieldedBalances || action.deploy?.unshieldedBalances;
      if (!balances) return [];
      return balances.map((b: any) => ({ balance: BigInt(b.amount), tokenType: b.tokenType }));
    },

    async watchForDeployTxData(contractAddress: ContractAddress): Promise<FinalizedTxData> {
      return pollForResult(url, DEPLOY_TX_QUERY, { address: encodeAddress(contractAddress) }, (data) => {
        const action = data?.contractAction;
        if (!action) return null;
        const transaction = action.deploy ? action.deploy.transaction : action.transaction;
        if (!transaction || !isRegularTransaction(transaction)) return null;
        return {
          tx: deserializeTransaction(transaction.raw),
          status: toTxStatus(transaction.transactionResult.status),
          txId: transaction.identifiers[0],
          identifiers: transaction.identifiers,
          txHash: transaction.hash,
          blockHeight: transaction.block.height,
          blockHash: transaction.block.hash,
          blockTimestamp: transaction.block.timestamp,
          blockAuthor: transaction.block.author,
        };
      });
    },

    async watchForTxData(txId: TransactionId): Promise<FinalizedTxData> {
      return pollForResult(
        url,
        TX_ID_QUERY,
        { offset: { identifier: txId } },
        (data) => {
          const txs = data?.transactions;
          if (!txs || txs.length === 0) return null;
          const tx = txs[0];
          if (!isRegularTransaction(tx)) return null;
          return {
            tx: deserializeTransaction(tx.raw),
            status: toTxStatus(tx.transactionResult.status),
            txId,
            identifiers: tx.identifiers,
            txHash: tx.hash,
            blockHeight: tx.block.height,
            blockHash: tx.block.hash,
            blockTimestamp: tx.block.timestamp,
            blockAuthor: tx.block.author,
          };
        },
      );
    },

    async watchForContractState(contractAddress: ContractAddress): Promise<ContractState> {
      const state = await pollForResult(url, CONTRACT_STATE_QUERY, { address: encodeAddress(contractAddress) }, (data) => {
        const raw = data?.contractAction?.state;
        return raw != null ? ContractState.deserialize(hexToBytes(raw)) : null;
      });
      return state!;
    },

    async watchForUnshieldedBalances(contractAddress: ContractAddress): Promise<UnshieldedBalances> {
      const balances = await pollForResult(url, UNSHIELDED_BALANCE_QUERY, { address: encodeAddress(contractAddress) }, (data) => {
        const action = data?.contractAction;
        if (!action) return null;
        const b = action.unshieldedBalances || action.deploy?.unshieldedBalances;
        if (!b) return [];
        return b.map((x: any) => ({ balance: BigInt(x.amount), tokenType: x.tokenType }));
      });
      return balances!;
    },

    contractStateObservable(
      contractAddress: ContractAddress,
      _config: ContractStateObservableConfig,
    ): Observable<ContractState> {
      return new RxObservable<ContractState>((observer) => {
        let lastState: string | undefined;
        const id = setInterval(async () => {
          try {
            const data = await graphqlQuery(url, CONTRACT_STATE_QUERY, { address: encodeAddress(contractAddress) });
            const raw = data?.contractAction?.state;
            if (raw && raw !== lastState) {
              lastState = raw;
              observer.next(ContractState.deserialize(hexToBytes(raw)));
            }
          } catch { }
        }, POLL_INTERVAL);
        return () => clearInterval(id);
      });
    },

    unshieldedBalancesObservable(
      contractAddress: ContractAddress,
      _config: ContractStateObservableConfig,
    ): Observable<UnshieldedBalances> {
      return new RxObservable<UnshieldedBalances>((observer) => {
        let lastBal: string | undefined;
        const id = setInterval(async () => {
          try {
            const data = await graphqlQuery(url, UNSHIELDED_BALANCE_QUERY, { address: encodeAddress(contractAddress) });
            const action = data?.contractAction;
            if (!action) return;
            const b = action.unshieldedBalances || action.deploy?.unshieldedBalances;
            if (!b) return;
            const key = JSON.stringify(b);
            if (key !== lastBal) {
              lastBal = key;
              observer.next(b.map((x: any) => ({ balance: BigInt(x.amount), tokenType: x.tokenType })));
            }
          } catch { }
        }, POLL_INTERVAL);
        return () => clearInterval(id);
      });
    },
  };
}
