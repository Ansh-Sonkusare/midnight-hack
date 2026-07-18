# Issues & Things to Keep in Mind

## Architecture & Design Constraints

### 1. No Auth / Dev-Only Mode
- Wallet has no password lock. `isLocked()` always returns false.
- `connect()` skips all auth checks.
- This is fine for localnet dev but means no realistic security testing.
- **If adding auth later**: the `authenticator.haveAccess()` / `requestAccess()` flow from ConnectedAPI spec must be wired.

### 2. Network is Hardcoded to localnet
- `networkId` is always `'undeployed'`.
- `connect(networkId)` ignores the param — always connects to localnet.
- No network switching support.
- **If adding multi-network later**: add configs from `docs/arch/06-network-config.md`, wire `wallet_switchEthereumChain`-like flow.

### 3. No Event System
- Pure method-based ConnectedAPI v4. No `on()`/`removeListener()`.
- dApps must poll for state changes.
- **If adding events later**: pattern is `api.on('disconnect', cb)` storing callbacks, triggered by background messages.

### 4. Async Confirmation Flow is Tricky
- Background `onMessage` handler returns a Promise that stays pending until user resolves via popup.
- Chrome MV3 keeps SW alive while Promise is pending, but:
  - Popup can only be opened by user click on extension icon
  - We cannot programmatically open the popup from SW
  - We rely on badge indicator to prompt user
- Pending queue is in-memory only — lost if SW is killed.
- Consider using `chrome.storage.session` as a fallback persistence layer for pending items.

### 5. Popup Lifecycle
- Popup is ephemeral — created on click, destroyed on close.
- On open: popup must fetch pending confirmations from background via message.
- On confirm/reject: popup sends message to background, which resolves the pending Promise.
- Popup must clean up UI state if user navigates away without acting.

### 6. Content Script ↔ Background Message Size Limits
- `chrome.runtime.sendMessage` has a ~64KB message size limit.
- Transaction hex strings for `makeTransfer`/`balanceTransaction` could approach this with large outputs.
- **Mitigation**: use `chrome.runtime.connect()` (long-lived port) for large payloads if needed, or chunk the data.
- Current implementation doesn't handle this — be aware.

### 7. makeIntent / Atomic Swap Complexity
- `initSwap` takes `CombinedSwapInputs` which has both shielded and unshielded input amounts.
- The ConnectedAPI v4 spec has `DesiredInput[]` and `DesiredOutput[]` parameters.
- We need to map between these formats carefully.
- Shielded transfers require the full `shieldedSecretKeys` and `dustSecretKey`.

### 8. Transaction Deserialization
- `balanceSealedTransaction` and `balanceUnsealedTransaction` need to deserialize the incoming tx hex correctly.
- Current `ledger.Transaction.deserialize()` patterns:
  - Sealed (has proof + binding): `deserialize('signature', 'proof', 'binding', bytes)`
  - Unsealed (has proof + PreBinding): `deserialize('signature', 'proof', 'pre-binding', bytes)`
- `balanceTransaction` tries all 18 marker combos in order, plus 3 option combos each.

### 9. DUST Fee Overhead
- `additionalFeeOverhead` in wallet config was `300_000_000_000_000n` (300 trillion DUST).
- This meant any wallet with <300T DUST would fail all balance calls with "Insufficient Funds: could not balance dust".
- **FIXED**: Reduced to `10_000n`. This is a reserve buffer, not actual fee amount.
- If DUST balance exceeds `additionalFeeOverhead + tx_fee`, balances should succeed.

### 10. DUST UTXO Registration
- `ensureDustSetup()` checks `state.unshielded.availableCoins[].meta.registeredForDustGeneration`.
- Only submits a registration tx if NO UTXOs are registered yet.
- Called from all balance methods and `generateDust()`.
- Once registered, DUST accrues automatically and should be spendable.

### 11. TxRecord.amount is string
- Was `bigint` originally, but `chrome.storage.local` throws DataCloneError on BigInt.
- **FIXED** to `string` in all storage paths (SEND_NIGHT handler, fetchUnshieldedHistory).
- Read-side: `formatNight` handles string input (calls `BigInt(amount)` internally).
- Null guard added to `formatNight` for corrupt/cached entries.

### 12. History Source
- `GET_HISTORY` handler: tries indexer first (scans last 50 blocks), falls back to facade `getTxHistory()`.
- `fetchUnshieldedHistory` no longer stores BigInt amounts.
- Local cache is filtered for entries with valid string amounts.
- Old corrupted data cleared on extension startup.

### 13. Balance Fallback for "Insufficient Funds"
- When `balanceUnboundTransaction` throws "Insufficient Funds: could not balance dust", the balance methods now enter the fallback path (bind → `d.bind()` → serialize, or `UNPROVEN_TRANSACTION` recipe + prove).
- This gets past the balance step but the returned transaction might not have DUST fees, causing `submitTransaction` to fail on the network.

### 14. Balance Option Combos
Each deserialized transaction is balanced with 3 option combinations:
1. `{ ttl, tokenKindsToBalance: 'all' }` — balance all token types including DUST
2. `{ ttl }` — SDK default (may also balance all)
3. `{ ttl, tokenKindsToBalance: [unshieldedToken().raw] }` — NIGHT only, skip DUST

### 15. Permission Model
- No auth means anyone can approve any dApp if they have popup access.
- Permission is origin-based (full URL origin, not page-specific).
- Revocation is manual via Settings UI.
- No expiration on permissions.
- Method-level scoping: we could restrict which methods a dApp can call, but for v1 all methods are allowed once connected.

### 16. Badge Indicator
- `chrome.action.setBadgeText({ text: count > 0 ? String(count) : '' })`
- `chrome.action.setBadgeBackgroundColor({ color: '#FF0000' })`
- Must clear badge when all pending items resolved.
- Must handle SW restart (re-read pending from storage on init).

### 17. Testing Strategy
- Testing dApp connector requires a real browser or Playwright.
- Manual testing: open extension + dApp page side by side.
- Consider adding a test dApp HTML page in `tests/` for end-to-end verification.
- Background logic can be unit tested with mocked `chrome.*` APIs.

## SDK Version Constraints
- `@midnight-ntwrk/ledger-v8` 8.0.3 → 8.1.0 (upgraded to fix createCheckPayload)
- `@midnight-ntwrk/wallet-sdk-facade` 3.0.0 — `transferTransaction`, `initSwap`, `balanceFinalizedTransaction`
- `@midnight-ntwrk/wallet-sdk-shielded` 2.1.0 — shielded address types
- `@midnight-ntwrk/wallet-sdk-unshielded-wallet` 2.1.0 — `createKeystore`, `InMemoryTransactionHistoryStorage`
- The SDK uses RxJS Observables for all transaction operations. Use `Rx.firstValueFrom()` to convert to promises.
