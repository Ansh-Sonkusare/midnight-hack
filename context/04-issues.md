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
- See `docs/arch/04-transaction-flows.md` for reference implementation.

### 8. Transaction Deserialization
- `balanceSealedTransaction` and `balanceUnsealedTransaction` need to deserialize the incoming tx hex correctly.
- Current `ledger.Transaction.deserialize()` patterns:
  - Sealed (has proof + binding): `deserialize('signature', 'proof', 'binding', bytes)`
  - Unsealed (has proof + PreBinding): `deserialize('signature', 'proof', 'pre-binding', bytes)`
  - See the "try each variant" pattern in `wallet.ts:278-308`

### 8a. Lace Wallet Pattern for balance Methods (from midnight-wallet SDK research)
- `balanceUnsealedTransaction` → `Transaction<Signature, Proof, PreBinding>` (UnboundTransaction)
  - Deserialize as `('signature', 'proof', 'pre-binding')`
  - Call `facade.balanceUnboundTransaction(d, sk, opts)`
- `balanceSealedTransaction` → `Transaction<Signature, Proof, Binding>` (FinalizedTransaction)
  - Deserialize as `('signature', 'proof', 'binding')`
  - Call `facade.balanceFinalizedTransaction(d, sk, opts)`
- Both use standard `signRecipe` + `finalizeRecipe` flow — no manual intent signing workaround.
- `signRecipe` correctly dispatches by recipe type:
  - `UNBOUND_TRANSACTION`: calls `signUnboundTransaction` (uses `proof` marker) for base tx
  - `UNPROVEN_TRANSACTION`: calls `signUnprovenTransaction` (uses `pre-proof` marker) for tx
  - `FINALIZED_TRANSACTION`: calls `signUnprovenTransaction` for balancing tx only
- No need for a custom signIntents workaround — facade handles marker dispatch correctly.

### 8b. createCheckPayload Error During finalizeTransaction
- When `finalizeTransaction` is called on the balancing transaction (an `UnprovenTransaction`),
  `provingService.prove(tx)` is called, which internally calls `transaction.prove(provider, costModel)`.
- This iterates intents and calls the proof provider's `check`/`prove` methods.
- The `HttpProverClient` (from `wallet-sdk-capabilities/proving`) calls `ledger.createCheckPayload(serializedPreimage)`
  in its `check` method.
- Error `Cannot read properties of undefined (reading 'createCheckPayload')` may occur if:
  - `ledger` namespace import is undefined (ESM/CJS interop issue in bundled code)
  - WASM module loading fails for the ledger package
- This is a known area of fragility — the proving service is called for EVERY balancing tx,
  even simple shielded transfers. If proving fails, the entire `balanceUnsealedTransaction` fails.

### 9. DUST Auto-Generation in makeTransfer
- `makeTransfer` needs DUST to pay fees.
- Current `sendNight()` checks DUST balance and auto-generates if zero (wallet.ts:235-237).
- Same pattern must be replicated in `makeTransfer()`.
- Edge case: DUST generation takes time (multiple blocks) — may need to poll or delay.

### 10. Permission Model
- No auth means anyone can approve any dApp if they have popup access.
- Permission is origin-based (full URL origin, not page-specific).
- Revocation is manual via Settings UI.
- No expiration on permissions.
- Method-level scoping: we could restrict which methods a dApp can call, but for v1 all methods are allowed once connected.

### 11. Badge Indicator
- `chrome.action.setBadgeText({ text: count > 0 ? String(count) : '' })`
- `chrome.action.setBadgeBackgroundColor({ color: '#FF0000' })`
- Must clear badge when all pending items resolved.
- Must handle SW restart (re-read pending from storage on init).

### 12. Testing Strategy
- Testing dApp connector requires a real browser or Playwright.
- Manual testing: open extension + dApp page side by side.
- Consider adding a test dApp HTML page in `tests/` for end-to-end verification.
- Background logic can be unit tested with mocked `chrome.*` APIs.

## SDK Version Constraints
- `@midnight-ntwrk/ledger-v8` 8.0.3 — transaction building
- `@midnight-ntwrk/wallet-sdk-facade` 3.0.0 — `transferTransaction`, `initSwap`, `balanceFinalizedTransaction`
- `@midnight-ntwrk/wallet-sdk-shielded` 2.1.0 — shielded address types
- `@midnight-ntwrk/wallet-sdk-unshielded-wallet` 2.1.0 — `createKeystore`, `InMemoryTransactionHistoryStorage`
- The SDK uses RxJS Observables for all transaction operations. Use `Rx.firstValueFrom()` to convert to promises.
