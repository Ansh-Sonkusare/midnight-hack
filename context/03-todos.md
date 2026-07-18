# TODO List

## Balance Flow Fixes (Current)
- [x] `ensureDustSetup` — new private method, checks `registeredForDustGeneration`, only registers if not
- [x] `generateDust` — refactored to use `ensureDustSetup`, no longer short-circuits on `currentDust > 0`
- [x] Balance opts: tries `{ttl, all}` → `{ttl}` → `{ttl, [NIGHT]}` for each marker combo
- [x] Insufficient Funds fallback in balanceTransaction and balanceUnsealedTransaction
- [x] `additionalFeeOverhead` reduced from 300T to 10k
- [ ] Fix submitTransaction after balance fallback (transaction still rejects on network)

## TxRecord / chrome.storage BigInt Fix
- [x] `TxRecord.amount` changed from `bigint`→`string`
- [x] `fetchUnshieldedHistory` stores raw string (not `BigInt(incoming.value)`)
- [x] History filter in fetchUnshieldedHistory: drops entries without string amounts
- [x] Startup migration: clears old corrupted TX history
- [x] `formatNight` null-safe guard

## Indexer History Fix
- [x] `queryLatestTransactions` → scans last 50 blocks instead of 1
- [x] History tab falls back to facade `getTxHistory()` when indexer returns nothing

## Popup UI Improvements
- [x] Seed import section (separate hex seed input + validation)
- [x] Sync status indicator `(syncing…)` with pulse animation
- [x] `formatNight` null-safe

## Backlog
- [ ] Pending request queue for async approvals (Phase 3)
- [ ] Badge indicator for pending actions (Phase 3)
- [ ] Connection approval dialog (Phase 4)
- [ ] Tx confirmation dialog (Phase 4)
- [ ] Permissions management in Settings tab (Phase 4)
- [ ] `hintUsage(methodNames)` — noop stub for ConnectedAPI compliance
