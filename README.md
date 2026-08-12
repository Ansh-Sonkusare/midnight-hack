# Midnight Wallet Extension

This project integrates with the Midnight Network.

A self-contained **Midnight** wallet as a browser extension (Manifest V3). It manages a wallet from a seed, sends and receives NIGHT, tracks transaction history, supports **multisig vaults** with on-chain approval, and exposes the **Midnight ConnectedAPI v4** to dApps via `window.midnight['midnight-wallet']`.

Works on Chrome and Firefox.

> **Highlight: Multi-sig Vaults** — deploy a threshold-signed vault directly in the extension, manage transfer proposals, and let the built-in executor settle them automatically once the threshold is met. See [Multi-sig Vaults](#multi-sig-vaults).

---

## Features

- **Wallet management** — seed import (BIP-39 mnemonic or 64-char hex seed), export, reset, generate-new, multi-account HD wallet
- **Send / Receive** — unshielded NIGHT transfers and shielded addresses, DUST balance display
- **Transaction history** — from the indexer (last 50 blocks) with fallback to the wallet facade's local history
- **DUST management** — automatic DUST registration and generation
- **dApp connector** — full ConnectedAPI v4.0.1 (`window.midnight['midnight-wallet']`), origin-based permissions, pending-request queue with approval popup
- **Vault multisig** — deploy/join a multisig vault contract, propose transfers, approve, execute; a background executor performs the real NIGHT transfer once a proposal is executed (see [below](#multi-sig-vaults))
- **Multi-network** — localnet (undeployed) plus preview, preprod, and mainnet presets (configurable)

## Popup

Five tabs: **Send**, **Receive**, **History**, **Vault**, **Settings** (seed import/export, account management, network config, dApp permission management).

## Multi-sig Vaults

The extension ships with a **multisig vault** built on a Compact contract (`src/contracts/multisig/`). The contract is a governance/approval layer: signers propose transfers and vote on them. It does **not** move tokens itself — once enough signers approve and `execute` is called, the extension's **background executor** detects the executed proposal and performs the real NIGHT transfer from the wallet.

```
Propose(dest, value)
  → Approve × N (until approvalCount >= threshold)
    → Execute (marks executed=true on-chain)
      → Executor polls contract state every 10s
        → wallet.sendNight(dest, value)   ← the actual transfer
```

### Vault tab

The **Vault** tab lets you:

- **Deploy a vault** — set a display name and signature `threshold` (default 2). The deployer's derived signer ID becomes the first signer.
- **Join an existing vault** — paste a contract address and give it a display name.
- Per vault: **Deposit**, **Propose** a transfer (destination + amount), **Add Signer**, **Approve**, **Execute**, view **State**, and **Remove**.

Each vault shows its live status as `threshold of signers`. The signer ID is derived from the wallet seed (`persistentHash` of a domain prefix + the witness key), so the same seed always maps to the same signer identity.

### Contract circuits

| Circuit | Effect |
|---|---|
| `deploy` | Creates the vault with `threshold` + first signer |
| `addSigner` / `removeSigner` | Add/remove an authorized signer |
| `changeThreshold` | Change the required approval count |
| `deposit` | Credit NIGHT into the vault balance |
| `propose` | Create a transfer request (`destination`, `value`, `calldata`) |
| `approve` | Cosign a proposal (nonce-deduplicated) |
| `execute` | Mark a proposal executed once the threshold is reached |

### Background executor

`src/lib/vault-executor.ts` polls each known vault's on-chain state (every 10s). When it finds an executed proposal it hasn't already settled, it calls `wallet.sendNight(destination, value)` and records the nonce in `chrome.storage.local` (per-vault, so restarts don't re-send). Executors start when vaults exist and stop on wallet reset/network switch.

### Implementation

- `src/lib/vault.ts` — provider wiring, contract deployment, `vaultCall`, signer-ID derivation, state decoding
- `src/lib/vault-zkassets.ts` — embedded BZKIR circuit data; prover/verifier keys served from the extension bundle
- Proving runs through the configured proof server (`httpClientProofProvider`); state reads use the indexer GraphQL provider

## Architecture

```
WEB PAGE (dApp)
    │ window.postMessage / window.midnight['midnight-wallet']
    ▼
CONTENT SCRIPT (src/content.ts) — injects inpage.js at document_start
    │ chrome.runtime.sendMessage
    ▼
SERVICE WORKER (src/background.ts) — WalletManager → WalletFacade → SDK
    │ WebSocket + HTTP + GraphQL
    ▼
MIDNIGHT NETWORK
    ├── midnight-node        (Substrate RPC / WS)
    ├── indexer              (GraphQL API v4)
    └── proof-server         (ZK proving)
```

The extension bundles the `@midnight-ntwrk/*` SDK with Vite + WASM support. Wallet state is re-created from the seed on each startup; keys and history persist in `chrome.storage.local`.

### Key modules

| File | Purpose |
|---|---|
| `src/background.ts` | Service worker: SDK lifecycle, message API, permission + pending-request queue, network config |
| `src/content.ts` | Injects `inpage.js`, bridges `postMessage` ↔ `chrome.runtime` |
| `src/inpage/inpage.ts` | `WalletAPI` (ConnectedAPI v4.0.1) exposed as `window.midnight['midnight-wallet']` |
| `src/lib/wallet.ts` | `WalletManager`: balances, transfers, intents, history, accounts, vaults |
| `src/lib/vault.ts` / `vault-executor.ts` | Multisig vault library + background executor for executed proposals |
| `src/lib/config.ts` | Network presets, storage keys, formatting |
| `src/popup/` | Vanilla HTML/CSS/JS UI (no framework) |
| `scripts/dev.js` | Dev watcher that rebuilds and reloads the unpacked extension |

### dApp Connector

dApps connect via:

```js
const wallet = window.midnight['midnight-wallet'];
const api = await wallet.connect('undeployed');
const { unshieldedAddress } = await api.getUnshieldedAddress();
const { tx } = await api.makeTransfer([
  { kind: 'unshielded', type: nativeToken(), recipient: 'addr...', value: 10n * 10n ** 6n },
]);
await api.submitTransaction(tx);
```

Metadata: `apiVersion '4.0.1'`, `rdns 'com.midnight.wallet'`, `walletName 'midnight-wallet'`. No auth (dev-mode, always unlocked). No event system — dApps poll for state changes.

## Requirements

- Node.js 20+
- A Midnight localnet stack for `undeployed` (node `:9944`, indexer `:8088`, proof server `:6300`) — or use a public preset (preview/preprod/mainnet)
- A dev seed with funds — `00000000…0001` has tNIGHT + DUST pre-loaded

## Build & Load

```bash
npm install
npm run build          # Chrome → dist/
npm run build:firefox  # Firefox → dist-firefox/
```

For development, `npm run dev` (or `npm run dev:firefox`) rebuilds on change.

**Chrome:** open `chrome://extensions`, enable Developer mode, "Load unpacked", select `dist/`.
**Firefox:** open `about:debugging#/runtime/this-firefox`, "Load Temporary Add-on", select `dist-firefox/manifest.json`.

Network endpoints can be overridden at build time via `VITE_INDEXER`, `VITE_INDEXER_WS`, `VITE_NODE`, `VITE_PROOF_SERVER`, `VITE_NETWORK_ID`.

## Release

Tagging a `v*` tag (or manually running the workflow) triggers `.github/workflows/release.yml`, which builds Chrome + Firefox, packages `midnight-wallet-chrome.zip`, `midnight-wallet-firefox.zip`, and `midnight-wallet-source.zip`, and uploads them as a GitHub release to `Ansh-Sonkusare/midnight-wallet-releases` using the `RELEASE_PAT` secret.

## Security notes

- **Dev-mode only**: no password lock; keys are stored as raw seed hex in `chrome.storage.local` (no encryption)
- DUST fee overhead is `10_000n` (a small reserve buffer, not the actual fee)
- dApp permissions are origin-based, never expire, and are revoked manually in Settings

## Acknowledgements

Built during an MLH-hosted hackathon using knowledge and resources from [MidSkills](https://github.com/midnightntwrk/midnight-awesome-dapps). Technical guidance and mentorship from [@tusharpamnani](https://github.com/tusharpamnani) helped shape the project and strengthen its integration with Midnight through the ConnectedAPI v4 DApp connector.
