# Midnight Multi-Sig: Transfer Integration Guide

## Current Architecture

The multisig contract (`contract/src/multisig.compact`) is a **governance/approval layer only**. It manages:

- A set of `authorizedSigners` (hash-based identities)
- An approval `threshold`
- `activeProposals` — each recording a `destination`, `value`, and `calldata`
- `approvalRecords` — deduplication keys preventing double-approval

**The `execute` circuit marks a proposal as `executed = true` but does NOT move any tokens.** The destination/value/calldata fields on a proposal are records of intent — the contract only tracks whether enough signers agreed.

## The Gap

```
Propose(dest, value, calldata)
  → Approve × N (until approvalCount >= threshold)
    → Execute (marks executed=true, transfers nothing)
      → ??? tokens still sitting in the contract
```

To actually transfer tokens, you need to **bridge the proposal system to Midnight's token system**.

## Token Systems on Midnight

| System | What | Transfer Mechanism |
|--------|------|-------------------|
| **Native NIGHT** | Ledger token (like ETH) | `wallet.makeTransfer()` via Zswap (shielded) or direct UTXO (unshielded) |
| **Contract Token** | Application token (like ERC-20) | Circuit calls on a FungibleToken contract |
| **Native NFT** | Non-fungible token | `NonFungibleToken` contract from OpenZeppelin |

---

## Integration Approaches

### Approach 1: Off-Chain Relayer (No Contract Changes)

The simplest approach. The multisig contract stays as-is. An off-chain **executor service** watches for executed proposals and performs the corresponding transfer via the wallet SDK.

```
Contract:     Propose → Approve → Execute (marks done)
                                                ↓
Executor:     Polls contract state,
              reads executed proposals,
              calls wallet.makeTransfer(dest, value)
```

**Pros:** Zero contract changes. Works today.
**Cons:** Requires a trusted always-on relayer. Transfer happens outside the ZK consensus — the relayer is a single point of trust.

**Executor sketch:**

```typescript
// Off-chain relayer that watches for executed proposals and performs NIGHT transfers
import { unshieldedToken } from '@midnight-ntwrk/ledger-v8';

async function pollAndExecute(wallet, providers, contractAddress) {
  const state = await readLedger(contractAddress, providers.publicDataProvider);

  for (const [nonce, proposal] of state.activeProposals) {
    if (!proposal.executed) continue;

    // Check if already processed (use a local offset or secondary storage)
    if (alreadyProcessed(nonce)) continue;

    // Perform the actual NIGHT transfer via the wallet
    const transferRecipe = await wallet.makeTransfer([
      {
        value: proposal.value,
        tokenType: unshieldedToken().raw,
        receiverAddress: bytesToUnshieldedAddress(proposal.destination),
      },
    ]);
    const finalized = await wallet.finalizeRecipe(transferRecipe);
    await wallet.submitTransaction(finalized);

    markProcessed(nonce);
  }
}
```

---

### Approach 2: Embedded Token Contract (Single Contract)

Merge the multisig logic with a FungibleToken into one Compact contract. The `execute` circuit directly calls an internal `_transfer` operation.

```
contract MultisigToken {
  // Multisig state
  ledger threshold, authorizedSigners, activeProposals, ...

  // Token state
  ledger balances: Map<Bytes<32>, Uint<128>>;

  circuit propose(dest, value, calldata) { ... }
  circuit approve(nonce) { ... }

  circuit execute(nonce) {
    // Check approvals
    assert(prop.approvalCount >= threshold);
    // Execute the transfer directly
    _transfer(caller, prop.destination, prop.value);
    prop.executed = true;
  }

  circuit transfer(to, amount) {
    // Regular transfers still require multisig approval via proposals
    ...
  }
}
```

**Pros:** Atomic — approval and execution happen in one circuit. Fully verifiable on-chain.
**Cons:** Tight coupling. Changing token logic requires changing the multisig contract. Larger ZK circuits.

---

### Approach 3: Multi-Contract (Multisig Controls a Separate Token Contract)

Deploy two contracts:

1. **Multisig** (existing contract, unchanged) — records proposal approvals
2. **FungibleToken** (e.g., OpenZeppelin's) — holds the actual token balances

The token contract includes an access control check — only the multisig contract address can call administrative transfers.

```
Multisig Contract              FungibleToken Contract
┌─────────────────────┐        ┌──────────────────────────┐
│ Propose → Approve   │        │                          │
│         ↓           │  call  │  onlyMultisig transfer()  │
│ Execute (nonce)     │───────→│  onlyMultisig mint()      │
│         │           │        │  onlyMultisig burn()      │
│  emits event        │        │                          │
│  or sets flag       │        │  Public: balanceOf()      │
└─────────────────────┘        └──────────────────────────┘
```

**The token contract checks `callerAddress()` against the stored multisig address:**

```compact
witness callerAddress(): Bytes<32>;

export ledger multisigContract: Bytes<32>;

constructor(msAddress: Bytes<32>, name, symbol, decimals) {
  multisigContract = disclose(msAddress);
  ...
}

export circuit adminTransfer(from: Bytes<32>, to: Bytes<32>, amount: Uint<128>): [] {
  const caller = disclose(callerAddress());
  assert(caller == multisigContract, "only multisig can call");
  // perform transfer logic
}
```

The off-chain executor (or a `execute` variant) calls the token contract's `adminTransfer` after the multisig proposal is approved.

**Pros:** Clean separation of concerns. Token contract is reusable. Smaller circuits.
**Cons:** Two deployment transactions. Need a relayer or a cross-contract call mechanism.

---

### Approach 4: Native NIGHT Transfer via Multisig Wallet (Modified Contract)

Modify the contract to hold NIGHT tokens (via unshielded UTXOs at the contract address), then use `execute` to construct and approve a Zswap transfer output. This is the most **native** approach but requires the contract to handle UTXO state, which Compact contracts don't natively expose — you'd need the contract to authorize a transaction that an off-chain agent then assembles.

This is the most **complex** approach and essentially converges with Approach 1 (off-chain relayer) for NIGHT.

---

## Recommended Approach

### For NIGHT transfers (most common): **Approach 1 (Off-Chain Relayer)**

The existing contract is sufficient. Add an executor service that:

1. Subscribes to the contract via the Indexer GraphQL API
2. On each new `execute` circuit call, reads the proposal
3. Retrieves the wallet's NIGHT balance (the wallet that funds the transfers)
4. Calls `wallet.makeTransfer()` to send NIGHT to the proposal's `destination`
5. Emits a receipt transaction with the transfer txId

### For application tokens (governance token, stablecoin, etc.): **Approach 3 (Multi-Contract)**

Deploy a separate FungibleToken contract with an `onlyMultisig` guard. The multisig contract authorizes actions; a lightweight relayer forwards them to the token contract.

### For atomicity (approval + execution in one ZK proof): **Approach 2 (Embedded)**

If you need the approval and transfer to be indivisible in a single transaction, embed the token logic. This is the most secure but least flexible.

---

## Required Contract Changes Summary

| Approach | Contract Changes | Off-Chain Code | Security Model |
|----------|-----------------|----------------|----------------|
| 1 (Relayer) | None | Executor service | Trusted relayer |
| 2 (Embedded) | Merge token + multisig | None | ZK-guaranteed |
| 3 (Multi) | New token contract w/ guard | Forwarding relayer | ZK + access control |
| 4 (Native NIGHT) | None | Executor + wallet | Trusted relayer |

---

## Security Considerations

1. **Replay protection:** `approvalRecords` prevents double-approval of the same proposal. The `executed` flag prevents re-execution. No changes needed.

2. **Relayer trust (Approach 1 & 3):** The relayer has custody of the NIGHT tokens. Mitigate with:
   - Threshold signing (the relayer only triggers after `execute` is confirmed on-chain)
   - Separate hot wallet with limited balance for the relayer
   - Time-locks or rate limits on the executor

3. **Cross-contract reentrancy (Approach 2 & 3):** If the token contract calls back into the multisig contract, ensure state is committed before the external call. Compact's circuit model naturally prevents reentrancy (no mutable shared state during a circuit call), but the off-chain ordering matters.

4. **Front-running (Approach 2):** If `execute` transfers tokens, an observer could front-run the `execute` transaction with their own transfer. Mitigate with a commit-reveal pattern or by including a deadline in the proposal.

5. **DUST fees:** Every transaction (approve, execute, transfer) consumes DUST. For sponsored networks (preview/mainnet), 1AM ProofStation covers fees — no DUST needed. For preprod/local, ensure sufficient DUST is available before executing multi-step flows.

---

## Indexer: Reading Proposal State for Execution

The executor needs to read the contract state to find newly executed proposals:

```typescript
import { ContractState } from '@midnight-ntwrk/compact-runtime';
import { ledger as multisigLedger } from './lib/_contract';

async function fetchExecutedProposals(indexerUri: string, contractAddress: string) {
  const res = await fetch(indexerUri, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      query: `
        query($address: HexEncoded!) {
          contractAction(address: $address) { state }
        }
      `,
      variables: { address: contractAddress },
    }),
  });

  const { data } = await res.json();
  if (!data?.contractAction?.state) return [];

  const contractState = ContractState.deserialize(hexToBytes(data.contractAction.state));
  const ledgerState = multisigLedger(contractState.data);

  const executed: Array<{ nonce: bigint; destination: Uint8Array; value: bigint; calldata: Uint8Array }> = [];

  for (const [nonce, proposal] of ledgerState.activeProposals) {
    if (proposal.executed) {
      executed.push({ nonce, ...proposal });
    }
  }

  return executed;
}
```

---

## Summary

The current multisig contract is intentionally decoupled from token logic — it handles **who decides** (signers, approvals, threshold), not **what they decide** (transfers, mints, admin actions). This is a clean architectural boundary. Adding transfer capability means plugging in a token execution layer behind the proposal system, either as an off-chain service (simplest) or an on-chain token contract (most trustless).
