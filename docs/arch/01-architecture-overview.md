# Architecture Overview

## Monorepo Layout (Lace)

```
lace/
├── apps/
│   └── lace-extension/         # Chrome MV3 extension
│       ├── assets/manifest.json
│       └── src/
│           ├── sw-script/      # Service worker
│           ├── App.tsx         # React 19 UI
│           └── feature-flags.ts
├── packages/
│   ├── contract/
│   │   └── midnight-context/   # Types, value objects, store slice
│   ├── module/
│   │   ├── blockchain-midnight/ # Wallet lifecycle, side effects, UI
│   │   └── dapp-connector-midnight/ # window.midnight injection
│   └── lib/                    # Shared UI toolkit, utils
└── scripts/                    # Build patches for SDK
```

## Our Standalone Extension

```
midnight-wallet-extension/
├── src/
│   ├── background.ts       # Service worker — SDK + message handling
│   ├── content.ts          # Injects inpage.js, bridges messages
│   ├── lib/
│   │   ├── config.ts       # Network endpoints
│   │   ├── wallet.ts       # WalletManager (WalletFacade wrapper)
│   │   └── indexer.ts      # Indexer GraphQL queries
│   └── popup/              # Vanilla HTML/CSS/JS UI
├── manifest.json
├── vite.config.ts
└── PRD.md
```

## Key Differences: Lace vs Our Extension

| Concern | Lace | Ours |
|---|---|---|
| State | Redux + rxJS + persist | chrome.storage.local |
| Module system | Contract/DI pattern | Direct SDK calls |
| UI framework | React 19 / Expo | Vanilla JS |
| Build | Nx + Webpack | Vite |
| Key storage | Encrypted + auth secret | Raw hex in storage |
| dApp connector | Full ConnectedAPI | Minimal message bridge |

## Data Flow Architecture

```
WEB PAGE (dApp)
    │ window.postMessage / window.midnight
    ▼
CONTENT SCRIPT (content.ts)
    │ chrome.runtime.sendMessage
    ▼
SERVICE WORKER (background.ts)
    │ WalletManager → WalletFacade → SDK
    ▼
MIDNIGHT LOCALNET
    ├── midnight-node :9944
    ├── indexer :8088
    └── proof-server :6300
```

## Module System (Lace Contract Pattern)

Contracts define capabilities. Modules implement them. Addons lazy-load.

```
midnightContextStoreContract  → Redux slice for Midnight state
midnightDependencyContract    → Wallet lifecycle (start/stop/get)
inMemoryIntegrationAddon      → In-memory wallet creation
signerFactoryAddonContract    → Midnight signers
txExecutorImplementation      → Transaction execution
```

Feature flags gate module loading at the `willLoad` check:

```typescript
willLoad: featureFlags =>
  featureFlags.some(flag => flag.key === 'BLOCKCHAIN_MIDNIGHT'),
```
