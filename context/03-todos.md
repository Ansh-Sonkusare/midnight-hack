# TODO List

## Phase 1 — WalletManager (`src/lib/wallet.ts`)

### makeTransfer
- [ ] Add `DesiredOutput` and `TransferOptions` types
- [ ] Implement `makeTransfer()` wrapping `transferTransaction` + sign + finalize + serialize
- [ ] Handle both shielded and unshielded output types
- [ ] Auto-generate DUST if balance is zero
- [ ] Return `{ tx: string }` hex

### makeIntent
- [ ] Add `DesiredInput`, `DesiredOutput`, `IntentOptions` types
- [ ] Implement `makeIntent()` wrapping `initSwap` + sign + finalize + serialize
- [ ] Handle combined shielded+unshielded inputs/outputs
- [ ] Return `{ tx: string }` hex

### balanceSealedTransaction
- [ ] Implement wrapping `balanceFinalizedTransaction`
- [ ] Handle deserialization with 'binding' type params
- [ ] Return `{ tx: string }` hex

### getTxHistory
- [ ] Use facade `transactionHistory$` observable
- [ ] Support pagination (page, size)
- [ ] Map to `HistoryEntry[]` format

### getConnectionStatus
- [ ] Read facade state for sync status
- [ ] Return `{ connected: boolean, synced: boolean, networkId: string }`

## Phase 2 — Permission System

- [ ] Design storage schema for origin permissions
- [ ] Implement permission check interceptor
- [ ] Add `CONNECT_DAPP` flow
- [ ] Add pending request queue (in-memory Map)
- [ ] Add badge indicator
- [ ] Add `DISCONNECT_DAPP`, `REVOKE_DAPP`, `LIST_DAPP_PERMISSIONS` handlers

## Phase 3 — Inpage + Content

- [ ] Rewrite inpage.ts with full `ConnectedAPI` class
- [ ] Add all 17 methods as proxy functions
- [ ] Update content.ts method map
- [ ] Implement `connect()` with permission check

## Phase 4 — Popup UI

- [ ] Connection approval HTML/CSS/JS
- [ ] Tx confirmation HTML/CSS/JS
- [ ] Permissions management section in Settings
- [ ] Badge count display logic

## Known Issues (To Track)
- [ ] makeIntent requires understanding `CombinedSwapInputs` format from SDK
- [ ] Transaction history requires `@midnight-ntwrk/wallet-sdk-unshielded-wallet` types for history entries
- [ ] Async confirmation flow needs careful Promise management to avoid leaks
- [ ] Popup must refresh pending items on every open
