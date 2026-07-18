# Vault MultiSig — Implementation Plan

## Concept

The multisig contract acts as a **vault wallet**. Proposals are transfer requests. When enough signers approve and `execute` is called, the **executor** (background poller) performs the real NIGHT transfer via `wallet.sendNight()`.

```
Propose(dest, value, calldata)
  → Approve (signer 1)
  → Approve (signer 2)  ← threshold reached
    → Execute (marks executed=true)
      → Executor detects execution
        → wallet.sendNight(dest, value)  ← real transfer
```

## Source Contract

The multisig contract lives at `~/code/midnight-multi-sig`:
- **Contract source:** `contract/src/multisig.compact`
- **Compiled artifacts:** `contract/managed/multisig/` (Contract class, prover/verifier keys, zkir)
- **SDK wrapper:** `src/sdk.ts` (lower-level, uses `@midnight-ntwrk/midnight-js-contracts`)
- **Client lib:** `client/lib/multisig.ts` (frontend wrapper using `submitCallTxAsync`)
- **Client UI:** `client/app/multisig/MultisigClient.tsx` (React reference)
- **Client midnight lib:** `client/lib/midnight.ts` (providers, indexer queries, session)

## Contract Circuits

| Circuit | Args | Effect |
|---------|------|--------|
| `deploy` | `threshold, deployerSignerId` | Creates vault with first signer |
| `addSigner` | `newSignerId` | Adds signer (caller must be existing signer) |
| `removeSigner` | `signerToRemove` | Removes signer |
| `changeThreshold` | `newThreshold` | Changes approval threshold |
| `propose` | `destination, value, calldata` | Creates transfer request |
| `approve` | `nonce` | Cosigns a proposal |
| `execute` | `nonce` | Marks executed (real transfer happens off-chain) |

## Implementation Phases

### Phase 1: Contract Artifacts & Dependencies

1. Copy `contract/managed/multisig/` → extension as `src/contracts/multisig/`
2. Add npm deps: `@midnight-ntwrk/compact-js`, `@midnight-ntwrk/midnight-js-contracts`, `@midnight-ntwrk/compact-runtime`, `@midnight-ntwrk/midnight-js-indexer-public-data-provider`, `@midnight-ntwrk/midnight-js-http-client-proof-provider`, `@midnight-ntwrk/midnight-js-node-zk-config-provider`, `@midnight-ntwrk/midnight-js-level-private-state-provider`
3. Configure Vite to serve/copy ZK assets

### Phase 2: Vault Library (`src/lib/vault.ts`)

| Function | Purpose |
|----------|---------|
| `genSignerId(secretKey)` | Hash secret key with domain → signerId |
| `makeCompiledContract(appKey)` | Build `CompiledContract` with witnesses + ZK assets |
| `decodeVaultState(stateHex)` | Deserialize indexer state → `{threshold, signers, proposals, proposalNonce, approvalRecords}` |
| `getVaultState(address)` | Query indexer → decoded state |
| `deployVault(threshold, appKey)` | Deploy multisig → contract address |
| `joinVault(address)` | Set private state for existing vault |
| `proposeTransfer(address, dest, value, calldata, appKey)` | Propose transfer |
| `approveTransfer(address, nonce, appKey)` | Cosign |
| `executeTransfer(address, nonce, appKey)` | Mark executed |

Provider wiring (from existing WalletManager):
- `privateStateProvider`: In-memory Map
- `publicDataProvider`: Patched `indexerPublicDataProvider` for raw `queryContractState`
- `zkConfigProvider`: `NodeZkConfigProvider` pointing to bundled ZK assets
- `proofProvider`: `httpClientProofProvider` to configured proof server
- `walletProvider`: Bridges to `wallet.balanceTransaction()`, shielded keys, etc.
- `midnightProvider`: Bridges to `wallet.submitTransaction()`

### Phase 3: Executor (`src/lib/vault-executor.ts`)

Background poller:
1. Polls contract state every N seconds (e.g., 10s)
2. Finds proposals where `executed=true` AND not yet processed
3. Calls `wallet.sendNight(proposal.destination, proposal.value)`
4. Records processed nonces in `chrome.storage.local`
5. Started/stopped with vault lifecycle

### Phase 4: WalletManager Methods (`src/lib/wallet.ts`)

Add:
- `wallet.multisigDeploy(threshold)` → address
- `wallet.multisigGetState(address)` → VaultState
- `wallet.multisigPropose(address, dest, value, calldata)`
- `wallet.multisigApprove(address, nonce)`
- `wallet.multisigExecute(address, nonce)`

### Phase 5: Background Handlers (`src/background.ts`)

Message types:
- `VAULT_DEPLOY { threshold }`
- `VAULT_JOIN { address }`
- `VAULT_GET_STATE { address }`
- `VAULT_PROPOSE { address, destination, value, calldata }`
- `VAULT_APPROVE { address, nonce }`
- `VAULT_EXECUTE { address, nonce }`
- `VAULT_LIST` — stored vaults per network
- `VAULT_BALANCE` — wallet NIGHT balance

Executor lifecycle:
- Start on `initWalletFromStorage` if vaults exist
- Stop on wallet reset/network switch

### Phase 6: Popup UI (`src/popup/`)

**Tab:** "Vault" (5th tab in action bar, between History and Settings)

**Views:**
- **Vault selector:** Deploy (with threshold input) or join existing (paste address)
- **Vault balance:** Available NIGHT, pending transfer totals
- **Transfer requests:**
  - Form: destination address + amount → "Request Transfer"
  - List of proposals with status (Open / Executed — transfer sent)
  - Approve button (if signer and not yet approved)
  - Execute badge with approval count
- **Status:** "Executed — Transfer sent" when executor completes

**No signer management UI in v1** (signers set at deploy via derived keys).
**No threshold change UI in v1**.

### Phase 7: Storage (`src/lib/config.ts`)

Add `STORAGE_KEYS.VAULTS` — stores per-network array of:
```
{ address: string, label?: string, threshold: bigint, signerCount: number }
```

## Implementation Order

| # | Files | Description |
|---|-------|-------------|
| 1 | `package.json` | Add midnight-js deps |
| 2 | Copy artifacts | `contract/managed/multisig/` → `src/contracts/multisig/` |
| 3 | `vite.config.ts` | Bundle ZK assets |
| 4 | `src/lib/vault.ts` | Core library (deploy, join, propose, approve, execute, state queries) |
| 5 | `src/lib/vault-executor.ts` | Background poller for real transfers |
| 6 | `src/lib/wallet.ts` | `WalletManager.multisig*` methods |
| 7 | `src/background.ts` | Message types + handlers + executor lifecycle |
| 8 | `src/lib/config.ts` | `VAULTS` storage key |
| 9 | `src/popup/popup.html` | Vault tab button + view section |
| 10 | `src/popup/popup.js` | Event handlers, render, polling |
| 11 | `src/popup/popup.css` | Vault styles |
