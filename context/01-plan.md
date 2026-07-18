# Feature Plan: Full ConnectedAPI v4 Wallet + dApp Connector

## Goal
Extend `window.midnight['midnight-wallet']` injection to implement the full Midnight ConnectedAPI v4 interface (Lace-compatible), with connection approval popup, transaction confirmation UI, and origin-based permission management.

## Design Decisions

| Decision | Choice |
|---|---|
| API standard | Midnight ConnectedAPI v4 (dedicated methods) |
| Connection UX | Popup + permission list with revoke |
| Network | Hardcoded localnet only (no change) |
| Tx confirmation | Popup for all outbound txs |
| Auth | None (dev-mode, always unlocked) |
| Permission storage | `chrome.storage.local` |
| makeIntent | Yes, full ConnectedAPI |
| Discovery | `window.midnight` only (no EIP-6963) |
| Popup comms | Badge + popup reads pending on open |
| Events | None (pure method-based API) |
| Tx history source | Wallet facade `transactionHistory.getAll()` (not indexer) |
| DUST fee overhead | `10_000n` (was `300_000_000_000_000n` — was blocking all txs) |

## Implementation Phases

### Phase 1: WalletManager (`src/lib/wallet.ts`)
- `makeTransfer(outputs, opts)` → wraps `transferTransaction` + sign + finalize + serialize
- `makeIntent(inputs, outputs, opts)` → wraps `initSwap` + sign + finalize + serialize
- `balanceTransaction(tx)` → tries 18 marker combos × 3 option combos, fallback for Insufficient Funds
- `balanceSealedTransaction(tx, opts)` → deserializes as sealed/unsealed + balance methods
- `balanceUnsealedTransaction(tx, opts)` → tries 18 marker combos × 3 option combos
- `ensureDustSetup()` → checks `registeredForDustGeneration` flag, registers if needed
- `getTxHistory(page, size)` → uses facade `transactionHistory$`
- `TxRecord.amount` is `string` (chrome.storage can't store BigInt)
- All return hex-serialized transactions

### Phase 2: Permission System (`src/background.ts`)
- Storage schema: `{ [origin]: { approvedAt, methods[] } }` in `chrome.storage.local`
- Messages: `CONNECT_DAPP`, `DISCONNECT_DAPP`, `REVOKE_DAPP`, `LIST_DAPP_PERMISSIONS`
- On `connect()`: check origin → if not approved, queue + return pending → wait popup → resolve
- Badge text when pending confirmations exist
- Pending request queue: in-memory `Map<id, {resolve,reject}>`, popup resolves via message

### Phase 3: Content + Inpage (`src/content.ts`, `src/inpage/inpage.ts`)
- Full `WalletAPI` class with all 17 methods + `apiVersion = '4.0.1'`
- Full `DesiredOutput` format for `makeTransfer`/`makeIntent`
- Each method proxies through postMessage → content → background
- `connect(networkId)` checks permission, returns `WalletAPI` instance
- No event system
- Content script maps all methods to background message types

### Phase 4: Popup UI (`src/popup/`)
- [x] History tab uses facade `getTxHistory()` fallback
- [x] Sync indicator `(syncing…)` in balance card
- [x] Seed import section (separate hex seed input)
- [x] `formatNight` null-safe
- [ ] Connection approval dialog
- [ ] Tx confirmation dialog
- [ ] dApp permission management in Settings tab
- [ ] Badge count for pending actions

## ConnectedAPI v4 Method Reference

| Method | Signature | Status |
|---|---|---|
| `getUnshieldedBalances()` | `() => Promise<Record<TokenType, bigint>>` | ✅ |
| `getShieldedBalances()` | `() => Promise<Record<TokenType, bigint>>` | ✅ |
| `getDustBalance()` | `() => Promise<{ cap, balance }>` | ✅ |
| `getShieldedAddresses()` | `() => Promise<ShieldedAddresses>` | ✅ |
| `getUnshieldedAddress()` | `() => Promise<{ unshieldedAddress }>` | ✅ |
| `getConfiguration()` | `() => Promise<Configuration>` | ✅ |
| `getProvingProvider(kmp)` | `(KMP) => Promise<ProvingProvider>` | ✅ |
| `balanceUnsealedTransaction(tx, opts?)` | `(string, opts?) => Promise<{ tx }>` | ✅ |
| `balanceSealedTransaction(tx, opts?)` | `(string, opts?) => Promise<{ tx }>` | ✅ |
| `submitTransaction(tx)` | `(string) => Promise<void>` | ✅ |
| `signData(data, opts)` | `(string, opts) => Promise<Signature>` | ✅ |
| `makeTransfer(outputs, opts?)` | `(DesiredOutput[], opts?) => Promise<{ tx }>` | ✅ |
| `makeIntent(inputs, outputs, opts)` | `(DesiredInput[], DesiredOutput[], opts) => Promise<{ tx }>` | ✅ |
| `getTxHistory(page, size)` | `(number, number) => Promise<HistoryEntry[]>` | ✅ |
| `getConnectionStatus()` | `() => Promise<ConnectionStatus>` | ✅ |
| `hintUsage(methodNames)` | `(string[]) => Promise<void>` | ❌ Not impl (noop) |
| `disconnect()` | `() => Promise<void>` | ✅ |
