# Current State

**Last updated:** 2026-06-11

## Overall Progress: 55% (Phase 1 & 2 complete, Phase 2 fixes)

### Phase 1: WalletManager Extension ✅
- [x] `makeTransfer()` — wraps facade `transferTransaction` + sign + finalize + serialize
- [x] `makeIntent()` — wraps facade `initSwap` + sign + finalize + serialize
- [x] `balanceSealedTransaction()` — deserializes as sealed/unsealed + `balanceFinalizedTransaction`/`balanceUnboundTransaction`
- [x] `balanceUnsealedTransaction()` — deserializes as `proof+pre-binding` → `balanceUnboundTransaction` (per Lace ConnectedAPI spec)
- [x] `getTxHistory()` — reads `facade.state().unshielded.transactionHistory.getAll()` with pagination
- [x] `getConnectionStatus()` — returns `{ connected, synced, networkId }`
- [x] Types exported: `DesiredOutput`, `DesiredInput`, `HistoryEntry`, `ConnectionStatus`

### Phase 2: Message Bridge + Inpage API ✅
- [x] Background message types for all ConnectedAPI methods + permission handlers
- [x] Content script method map + param routing for all new methods
- [x] `balanceUnsealedTransaction` properly mapped to `BALANCE_UNSEALED_TRANSACTION` (separate from generic `balanceTransaction`)
- [x] `submitTransaction` added to content script method map
- [x] Inpage `WalletAPI` extended with all 17 ConnectedAPI v4 methods
- [x] `connect()` with permission handshake (auto-approves for now)
- [x] Provider metadata: `apiVersion: '4.0.1'`, `rdns`, `walletName`
- [x] Builds clean (background.js + inpage.js)

### Phase 3: Permission System (pending)
- [ ] Pending request queue for async approvals (background holds Promise until popup resolves)
- [ ] Badge indicator for pending actions

### Phase 4: Popup UI (pending)
- [ ] Connection approval dialog
- [ ] Tx confirmation dialog
- [ ] Permissions management in Settings tab

## Known Issues
- **createCheckPayload error**: When `finalizeRecipe` calls `finalizeTransaction` on the balancing transaction, the
  proving service calls `ledger.createCheckPayload()`. If this function is undefined (ESM/CJS interop or WASM loading
  issue), the entire balance operation fails. This is a wallet SDK infrastructure issue, not a logic bug.
- **`balanceSealedTransaction` fallback** tries `proof+binding` first (`balanceFinalizedTransaction`), then `proof+pre-binding`
  (`balanceUnboundTransaction`). Lace always uses specific format per method.
- **No custom signIntents workaround** — facade's `signRecipe` correctly dispatches by recipe type.

## Current Focus
Debugging balance flow issues with the dApp connector.
