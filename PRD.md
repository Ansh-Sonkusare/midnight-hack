# Midnight Wallet Extension
## PRD — Chrome Extension for Localnet Send/Receive/History

**Target:** Undeployed (local Docker stack)
**Network:** midnight-node 0.22.3, indexer-standalone 4.0.1, proof-server 8.0.3
**Scope:** Unshielded NIGHT transfers only. No shielded, no contract calls, no DUST management.

---

## 1. What We're Building

A self-contained Chrome extension (Manifest V3) that manages a Midnight wallet on a local undeployed network. Users can send unshielded NIGHT tokens, receive NIGHT (by sharing their address), and view recent transaction history.

This is a **standalone wallet extension** — it does not depend on 1AM, Lace, or any other wallet. The seed is managed inside the extension.

---

## 2. Why a Standalone Extension (Not 1AM/Lace)

| Issue | Resolution |
|---|---|
| Lace v2 uses non-standard HD derivation (PBKDF2[:32] vs raw entropy) making seed-based wallet access incompatible | Extension uses SDK's standard HD derivation (`HDWallet.fromSeed()`) — works with dev seed and any bip39 mnemonic |
| 1AM wallet doesn't support local undeployed network configuration | Extension hardcodes localnet endpoints |
| Need full wallet control (seed import/export, multiple accounts) | Self-contained — no dependency on external wallet extensions |
| Transaction history requires indexer queries | Extension queries the local indexer directly |

---

## 3. Core User Flow

```
User opens extension popup
        ↓
Shows wallet address + unshielded NIGHT balance
        ↓
[Send tab]  →  Enter recipient address + amount  →  Submit →  Tx hash displayed
[Receive tab]  →  Shows wallet address (copy button)
[History tab]  →  List of recent transactions (in/out) from indexer
        ↓
Balance refreshes after each send
```

---

## 4. Scope — v1

| Feature | In v1 |
|---|---|
| Send unshielded NIGHT | ✅ |
| Show wallet address (receive) | ✅ |
| Copy address to clipboard | ✅ |
| Unshielded NIGHT balance | ✅ |
| Transaction history (unshielded) | ✅ |
| Seed-based wallet from chrome.storage | ✅ |
| Mnemonic/seed import on first run (BIP-39 mnemonic or 64-char hex seed) | ✅ |
| Auto-connect to localnet on startup | ✅ |
| DUST balance display | ✅ |
| Connection status indicator | ✅ |
| Error display (failed tx, offline, etc.) | ✅ |
| Mnemonic/seed export (BIP-39 mnemonic phrase) | ✅ |
| Multiple accounts / account switching | ❌ |
| Shielded transfers | ❌ |
| DUST generation | ❌ |
| Contract interactions | ❌ |
| Mainnet / preprod support | ❌ |
| Password lock | ❌ v2 |
| Network switching (local/preprod/preview) | ❌ v2 |
| Fiat conversion display | ❌ |

---

## 5. Architecture

```
┌──────────────────────────────────────────────────────────┐
│                  CHROME EXTENSION POPUP                   │
│  send.html / receive.html / history.html (or SPA)         │
│  Vanilla HTML/CSS/JS — no framework                       │
│  Communicates with background via chrome.runtime messages  │
└───────────────────────────┬──────────────────────────────┘
                            │ chrome.runtime.sendMessage()
┌───────────────────────────▼──────────────────────────────┐
│              BACKGROUND SERVICE WORKER                     │
│  Built with Vite + vite-plugin-wasm                       │
│  Imports @midnight-ntwrk/* SDK packages                   │
│  Manages WalletFacade (shielded + unshielded + DUST)       │
│  Keeps seed in chrome.storage.local                       │
│  Handles message API:                                     │
│    • CONNECT / DISCONNECT                                  │
│    • GET_BALANCE                                           │
│    • GET_ADDRESS                                           │
│    • SEND_NIGHT { to, amount }                             │
│    • GET_HISTORY                                           │
│    • GET_STATUS                                            │
└───────────────────────────┬──────────────────────────────┘
                            │ WebSocket + HTTP + GraphQL
┌───────────────────────────▼──────────────────────────────┐
│                   LOCALNET DOCKER STACK                    │
│  midnight-node :9944    (RPC + WS)                        │
│  indexer :8088           (GraphQL API v4)                 │
│  proof-server :6300      (ZK proving)                     │
└──────────────────────────────────────────────────────────┘
```

### 5.1 Wallet Model

The extension uses the same wallet setup as `fund.ts`:

- **Seed**: 64-char hex seed stored in `chrome.storage.local`. On import, both BIP-39 mnemonics and 64-char hex seeds are accepted — the mnemonic is converted to its 64-byte hex entropy for storage.
- **Mnemonic preservation**: The original BIP-39 mnemonic phrase is stored alongside the hex seed in `chrome.storage.local` for re-display on export.
- **Dev seed fallback**: `00000000...0001` (has 230k tNIGHT + DUST pre-loaded). Also available as a mnemonic for dev convenience.
- **Key derivation**: `HDWallet.fromSeed()` → account 0 → NightExternal/Zswap/Dust roles
- **Wallet facade**: `WalletFacade.init()` with shielded, unshielded, and DUST wallets
- **DUST**: Pre-generated on dev seed — no DUST generation needed initially

### 5.2 Transaction History

Transaction history uses two sources:
1. **Sent transactions**: Tracked locally in `chrome.storage.local` as they're submitted
2. **All transactions (in/out)**: Queried from the indexer GraphQL endpoint

## 6. Message API (Background ↔ Popup)

### Requests

```typescript
// Wallet lifecycle
{ type: 'INIT', seed?: string }                // Init with optional hex seed
{ type: 'GET_STATUS' }                          // Connection + sync status
{ type: 'IMPORT_SEED', seed: string }           // Import seed (BIP-39 mnemonic or 64-char hex). Replaces existing.
{ type: 'EXPORT_SEED' }                         // Return saved mnemonic phrase
{ type: 'RESET_WALLET' }                        // Clear all wallet data from storage (for re-import)

// Wallet info
{ type: 'GET_BALANCE' }                        // NIGHT + DUST balance
{ type: 'GET_ADDRESS' }                        // Unshielded address
{ type: 'GET_HISTORY', limit?: number }        // Recent transactions

// Actions
{ type: 'SEND_NIGHT', to: string, amount: bigint }  // Send unshielded NIGHT
```

### Responses

```typescript
{ type: 'STATUS', connected: boolean, synced: boolean, networkId: string }
{ type: 'BALANCE', night: string, dust: string }
{ type: 'ADDRESS', unshielded: string }
{ type: 'HISTORY', txs: Tx[] }
{ type: 'TX_RESULT', txHash: string }
{ type: 'SEED_EXPORTED', mnemonic: string }    // Mnemonic phrase for current wallet
{ type: 'SEED_IMPORTED' }                       // Wallet re-initialized with new seed
{ type: 'ERROR', message: string }
```

---

## 7. Popup UI

### 7.1 Layout

Four-tab layout:
- **Send** — form: recipient address (text input), amount (number input), send button
- **Receive** — wallet address (display + copy button), QR code (nice-to-have)
- **History** — scrollable list of transactions
- **Settings** — seed import, seed export, wallet reset, connection info

### 7.2 Design Constraints

- Popup width: 400px max (Chrome extension popup limit)
- Minimum viable design: functional, clean, dark theme
- No framework (vanilla JS) to keep bundle small
- CSS loaded from a single stylesheet
- Inline icons or simple unicode/emoji (no icon dependencies)

### 7.3 States Per Tab

**Send tab:**
- Idle (form ready)
- Validating (checking address format)
- Sending (waiting for tx submission)
- Success (tx hash displayed)
- Error (reason shown)

**Receive tab:**
- Address loaded
- Address copied (brief confirmation)
- Not connected

**History tab:**
- Loading
- Empty ("No transactions yet")
- List loaded
- Error fetching

**Settings tab:**
- Seed import (text area for mnemonic or hex seed)
- Seed export (reveal mnemonic phrase, copy to clipboard)
- Wallet reset ("Clear wallet & re-import" button)
- Import success / error feedback
- Confirm before overwriting existing wallet

**Global header:**
- Wallet address (truncated)
- Balance (NIGHT + DUST)
- Connection indicator (green dot = synced, yellow = syncing, red = disconnected)

---

## 8. Build & Development

### 8.1 Stack

| Layer | Technology |
|---|---|
| Extension framework | Manifest V3 |
| Background bundler | Vite + `vite-plugin-wasm` + `vite-plugin-top-level-await` |
| Popup | Vanilla HTML/CSS/JS (no build) |
| SDK | `@midnight-ntwrk/*` packages (same versions as bonding-curve-ui) |

### 8.2 Directory Structure

```
midnight-wallet-extension/
├── PRD.md
├── manifest.json
├── vite.config.ts
├── package.json
├── tsconfig.json
├── src/
│   ├── background.ts          # Service worker (Vite build entry)
│   ├── lib/
│   │   ├── config.ts          # Localnet endpoints
│   │   ├── wallet.ts          # Wallet init, send, balance
│   │   └── indexer.ts         # Indexer queries for history
│   └── popup/
│       ├── popup.html         # Popup UI
│       ├── popup.js           # Popup logic
│       └── popup.css          # Popup styles
└── dist/                      # Built extension (load in Chrome)
```

### 8.3 Build Pipeline

1. `npm run build:bg` — Vite bundles `src/background.ts` → `dist/background.js` (with WASM inlined)
2. Copy `src/popup/` → `dist/popup/`
3. Copy `manifest.json` → `dist/manifest.json`

### 8.4 Loading in Chrome

1. Go to `chrome://extensions`
2. Enable "Developer mode"
3. Load unpacked → select `dist/` directory

---

## 9. Dependencies

| Package | Version | Purpose |
|---|---|---|
| `@midnight-ntwrk/ledger-v8` | 8.0.3 | Core ledger types, transaction building |
| `@midnight-ntwrk/wallet-sdk-facade` | 3.0.0 | Wallet management facade |
| `@midnight-ntwrk/wallet-sdk-hd` | 3.0.1 | HD key derivation from seed |
| `@midnight-ntwrk/wallet-sdk-unshielded-wallet` | 2.1.0 | Unshielded NIGHT operations |
| `@midnight-ntwrk/wallet-sdk-shielded` | 2.1.0 | Shielded key/signing |
| `@midnight-ntwrk/wallet-sdk-dust-wallet` | 3.0.0 | DUST balance |
| `@midnight-ntwrk/wallet-sdk-address-format` | 3.1.0 | Bech32 address parsing |
| `@midnight-ntwrk/midnight-js-network-id` | 4.1.1 | Network ID setup |
| `@midnight-ntwrk/midnight-js-types` | 4.1.1 | SDK type definitions |
| `vite` | ^6.x | Build tool |
| `vite-plugin-wasm` | latest | WASM import support |
| `vite-plugin-top-level-await` | latest | Top-level await for WASM init |
| `typescript` | ^5.x | TypeScript compilation |

---

## 10. Risks & Mitigations

| Risk | Likelihood | Impact | Mitigation |
|---|---|---|---|
| WASM bundling fails in service worker context | Medium | High | Test vite-plugin-wasm with extension build early. Fallback: use offscreen document for WASM ops |
| chrome.storage.local size limit (10MB) | Low | Low | Seeds are tiny (64 bytes). Balance/tx cache small |
| Indexer v4 API doesn't expose unshielded tx history | Medium | Medium | Track sent txs locally. For incoming, poll block data or use node RPC `chain_getBlock` |
| Service worker lifecycle (Chrome may kill idle workers) | Medium | Medium | Use `chrome.runtime.onStartup` to re-init. Persist wallet state. Use `storage.session` for hot state |
| ledger-v8 WASM too large for extension bundle | Low | Medium | WASM is ~2MB. Under Chrome's per-extension limit (10MB recommended) |
| Seed.txt from bonding-curve-ui may not match Lace wallet derivation | Already known | Low | Extension uses SDK's standard HD derivation, not Lace's non-standard one |
| CSP restrictions block WASM in extension pages | Low | High | Set `"wasm-unsafe-eval"` in manifest CSP. Already confirmed working in MV3 |

---

## 11. Feature Plan: Multi-Account & Import Methods (v2)

### 11.1 Multi-Account HD Wallet

Replace the single-keypair wallet with a full HD wallet that derives multiple accounts from one seed.

| Aspect | Design |
|---|---|
| Derivation | BIP-44 path `m/44'/917'/{account}'/0/0` — coin type 917 for Midnight |
| Account 0 | Current default account; backwards-compatible with existing stored seed |
| Account storage | Indexed list in `chrome.storage.local`: `{ name, derivationIndex, lastUsed }` |
| Account switching | Dropdown in the status bar showing current account name + address pill; click to switch |
| Account management | New tab or sub-view: list accounts, create new, rename, delete (if empty) |
| Per-account state | Each account has its own balance, address, tx history |
| Single seed backup | One BIP-39 mnemonic backs up all accounts (standard HD) |

**Wallet manager changes:**
```
WalletManager
  .initFromSeed(seed)
  .createAccount(name?)       → new derivation at next unused index
  .switchAccount(index)       → re-init facade with new keypair
  .listAccounts()             → [{index, name, address, balance}]
  .renameAccount(index, name)
  .removeAccount(index)       → only if balance == 0
```

**Background message API additions:**
```
{ type: 'LIST_ACCOUNTS' }
{ type: 'CREATE_ACCOUNT', name?: string }
{ type: 'SWITCH_ACCOUNT', index: number }
{ type: 'RENAME_ACCOUNT', index: number, name: string }
{ type: 'REMOVE_ACCOUNT', index: number }
```

### 11.2 Additional Import Methods

| Method | Flow | UX |
|---|---|---|
| **BIP-39 mnemonic** (existing) | Validate wordlist, convert to entropy hex | Current textarea |
| **Hex seed** (existing) | Validate 64 hex chars, use as-is | Same textarea, auto-detect |
| **Raw private key** | Accept 64-char hex private key, derive public key + address | New "Private Key" tab in import dialog |
| **JSON keystore** | Parse `crypto` params, derive key from password, decrypt private key | File picker + password field |
| **Generate new wallet** | `crypto.getRandomValues` → 256-bit entropy → BIP-39 mnemonic | "Create new wallet" button (replaces import on first run) |
| **Import from file** | Drag-and-drop or file picker for plaintext mnemonic/hex | "Import from file" button |

### 11.3 Import UI Redesign

Replace the single textarea import view with a multi-method import screen:

```
┌──────────────────────────────┐
│   Import Wallet              │
│                              │
│   [Mnemonic/Seed] [Private Key] [Keystore]  │  ← tab bar
│                              │
│   (content changes per tab)  │
│                              │
│   ─── or ───                │
│                              │
│   [Create new wallet]        │
│   [Use dev seed]             │
└──────────────────────────────┘
```

### 11.4 Account & Import UI

```
┌──────────────────────────────┐
│  ● undeployed       [acct ▼] │  ← status bar with account selector
├──────────────────────────────┤
│  Balance                     │
│  1,234.56 NIGHT              │
│  DUST: 100,000               │
│  ┌──────────────────┐ [cpy] │
│  │ mn_addr_undepl…abc│       │
│  └──────────────────┘       │
├──────────────────────────────┤
│  [Send] [Receive] [History] [Settings]
```

Account dropdown:
```
┌──────────────────────┐
│  ○ Account 1 (default)│
│  ○ Account 2 - dev   │
│  ○ Account 3 - test  │
│  ─────────────────── │
│  + Create account    │
│  Manage accounts...  │
└──────────────────────┘
```

### 11.5 Implementation Order

1. Refactor `WalletManager` to support multiple keypairs from one seed via BIP-44
2. Add account CRUD operations to background message API
3. Add account selector dropdown to status bar in popup
4. Add account management view (create, rename, delete)
5. Redesign import view with tabs (mnemonic, private key, keystore)
6. Add "Create new wallet" flow (generate + display mnemonic)
7. Add file import support

---

## 12. Open Questions

- [x] Should the extension auto-generate a seed on first install, or require import?
- [ ] Decided: require import on first run. User provides their dev seed (hex or mnemonic). Auto-generate can be added later.
- [ ] Should the extension generate a fresh BIP-39 mnemonic at install instead of requiring import?
- [ ] Can add later — for v1, import-only keeps the dev seed workflow simple.
- [ ] Should we support multiple networks (add preprod/preview as a setting)?
- [ ] Initial answer: no — localnet only in v1.
- [ ] How to handle DUST if the imported seed has zero DUST balance?
- [ ] Initial answer: document that user should use the dev seed (which has DUST) for v1.
