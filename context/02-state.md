# Current State

**Last updated:** 2026-06-12

## Overall Progress: ~60% (Phase 1 & 2 complete, Phase 2 fixes)

### Phase 1: WalletManager Extension ✅
- [x] `makeTransfer()` — wraps facade `transferTransaction` + sign + finalize + serialize
- [x] `makeIntent()` — wraps facade `initSwap` + sign + finalize + serialize
- [x] `balanceSealedTransaction()` — deserializes as sealed/unsealed + balance methods
- [x] `balanceUnsealedTransaction()` — tries 18 marker combos × 3 option combos
- [x] `balanceTransaction()` — tries 18 marker combos × 3 option combos, fallback for Insufficient Funds
- [x] `getTxHistory()` — reads `facade.state().unshielded.transactionHistory.getAll()` with pagination
- [x] `getConnectionStatus()` — returns `{ connected, synced, networkId }`
- [x] `ensureDustSetup()` — checks `registeredForDustGeneration`, only registers if unregistered
- [x] `generateDust()` — refactored to use `ensureDustSetup`, waits for DUST > 0
- [x] Types exported: `TxRecord` (amount: string), `DesiredOutput`, `DesiredInput`, `HistoryEntry`, `ConnectionStatus`

### Phase 2: Message Bridge + Inpage API ✅
- [x] Background message types for all ConnectedAPI methods + permission handlers
- [x] Content script method map + param routing for all new methods
- [x] Inpage `WalletAPI` extended with all 17 ConnectedAPI v4 methods
- [x] `connect()` with permission handshake (auto-approves for now)
- [x] Provider metadata: `apiVersion: '4.0.1'`, `rdns`, `walletName`
- [x] Builds clean (background.js + inpage.js)

### Phase 3: Permission System (pending)
- [ ] Pending request queue for async approvals
- [ ] Badge indicator for pending actions

### Phase 4: Popup UI (partial)
- [x] History tab uses facade `getTxHistory()` as fallback when indexer empty
- [x] Sync indicator `(syncing…)` in balance card
- [x] Seed import section (separate hex seed input)
- [x] `formatNight` null-safe (handles undefined/null)
- [ ] Connection approval dialog
- [ ] Tx confirmation dialog
- [ ] Permissions management in Settings tab

## Known Issues
- **DUST `additionalFeeOverhead`**: Was 300T (`300_000_000_000_000n`), blocking all txs with <300T DUST. Reduced to 10k. This is the wallet's reserved DUST buffer, not actual fee.
- **`ensureDustSetup` runs before every balance**: Checks `meta.registeredForDustGeneration` flag. Only submits registration tx if no UTXOs are registered yet.
- **Balance fallback handles "Insufficient Funds"**: When `balanceUnboundTransaction` fails with DUST error, falls through to `d.bind()` or `UNPROVEN_TRANSACTION` recipe + prove.
- **`TxRecord.amount` is `string`**: Changed from `bigint` because `chrome.storage.local` can't serialize BigInt. All writes now use strings.
- **History clears on startup**: Old corrupted data (from BigInt storage bug) is deleted via migration in background.ts init.
- **History scans 50 blocks**: `queryLatestTransactions` changed from single latest block to `latest-49` through `latest`.

## Current Focus
Debugging dApp deploy transaction submission — `balanceTransaction` now returns a hex (fallback binds or wraps), but `submitTransaction` fails on the network side.

## Key Decisions
- **`window.midnight` only** — no EIP-6963 provider discovery
- **No auth** — dev-only, wallet always unlocked
- **Network hardcoded** to `undeployed` (localnet)
- **`ensureDustSetup`** is a private method, called from all balance methods and `generateDust`
- **Balance opts tried**: `{ttl, all}` → `{ttl}` → `{ttl, [NIGHT]}` for each marker combo
- **Fee overhead**: `10_000n` (was `300_000_000_000_000n`)
