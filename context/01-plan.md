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

## Implementation Phases

### Phase 1: WalletManager (`src/lib/wallet.ts`)
- `makeTransfer(outputs, opts)` → wraps `transferTransaction` + sign + finalize + serialize
- `makeIntent(inputs, outputs, opts)` → wraps `initSwap` + sign + finalize + serialize
- `balanceSealedTransaction(tx, opts)` → wraps `balanceFinalizedTransaction`
- `getTxHistory(page, size)` → uses facade `transactionHistory$`
- All return hex-serialized transactions

### Phase 2: Permission System (`src/background.ts`)
- Storage schema: `{ [origin]: { approvedAt, methods[] } }` in `chrome.storage.local`
- Messages: `CONNECT_DAPP`, `DISCONNECT_DAPP`, `REVOKE_DAPP`, `LIST_DAPP_PERMISSIONS`
- On `connect()`: check origin → if not approved, queue + return pending → wait popup → resolve
- Badge text when pending confirmations exist
- Pending request queue: in-memory `Map<id, {resolve,reject}>`, popup resolves via message

### Phase 3: Content + Inpage (`src/content.ts`, `src/inpage/inpage.ts`)
- New `ConnectedAPI` class with all 17 methods + `apiVersion = '4.0.1'`
- Full `DesiredOutput` format for `makeTransfer`/`makeIntent`
- Each method proxies through postMessage → content → background
- `connect(networkId)` checks permission, returns `ConnectedAPI` instance
- No event system
- Content script maps all new methods to background message types

### Phase 4: Popup UI (`src/popup/`)
- Connection dialog: origin URL, Approve/Reject
- Tx confirmation dialog: amount, recipient, fee, Confirm/Reject
- dApp permission management in Settings tab
- Badge count for pending actions

## ConnectedAPI v4 Method Reference

| Method | Signature | Status |
|---|---|---|
| `getUnshieldedBalances()` | `() => Promise<Record<TokenType, bigint>>` | ✅ Exists |
| `getShieldedBalances()` | `() => Promise<Record<TokenType, bigint>>` | ✅ Exists |
| `getDustBalance()` | `() => Promise<{ cap, balance }>` | ✅ Exists |
| `getShieldedAddresses()` | `() => Promise<ShieldedAddresses>` | ✅ Exists |
| `getUnshieldedAddress()` | `() => Promise<{ unshieldedAddress }>` | ✅ Exists |
| `getConfiguration()` | `() => Promise<Configuration>` | ✅ Exists |
| `getProvingProvider(kmp)` | `(KMP) => Promise<ProvingProvider>` | ✅ Exists |
| `balanceUnsealedTransaction(tx, opts?)` | `(string, opts?) => Promise<{ tx }>` | ✅ Exists |
| `balanceSealedTransaction(tx, opts?)` | `(string, opts?) => Promise<{ tx }>` | ❌ Needs impl |
| `getUnshieldedAddress()` | alias for `getAddress` | ✅ Exists |
| `submitTransaction(tx)` | `(string) => Promise<void>` | ✅ Exists |
| `signData(data, opts)` | `(string, opts) => Promise<Signature>` | ✅ Exists |
| `makeTransfer(outputs, opts?)` | `(DesiredOutput[], opts?) => Promise<{ tx }>` | ❌ Needs impl |
| `makeIntent(inputs, outputs, opts)` | `(DesiredInput[], DesiredOutput[], opts) => Promise<{ tx }>` | ❌ Needs impl |
| `getTxHistory(page, size)` | `(number, number) => Promise<HistoryEntry[]>` | ❌ Needs impl |
| `getConnectionStatus()` | `() => Promise<ConnectionStatus>` | ❌ Needs impl |
| `hintUsage(methodNames)` | `(string[]) => Promise<void>` | ❌ Not impl (noop) |
| `disconnect()` | `() => Promise<void>` | ✅ Exists |
