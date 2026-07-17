# UI Components

## Account Display

### AccountCardMidnight

From `packages/module/blockchain-midnight/src/components/AccountCardMidnight.tsx`:

```
┌──────────────────────────────────────────┐
│  Midnight Account                        │
│  ● Synced                                │
│                                          │
│  NIGHT Balance                           │
│  1,234.56  NIGHT                         │
│                                          │
│  DUST: 100,000                           │
│  ████████░░░░░░░░ 45%                    │
│                                          │
│  [Send]  [Receive]  [Actions ▼]          │
└──────────────────────────────────────────┘
```

Sub-components:
- `AccountCardMidnightContent` — NIGHT + DUST balance display
- `AccountCardMidnightActions` — Copy address, designate dust, view private key
- `DustTankProgressIndicator` — DUST generation progress bar

### DustTankProgressIndicator

Shows DUST accumulation progress:
- Progress bar: current DUST / max cap
- Time until next decay event
- Color changes based on fill level

### PortfolioBanner

Banner shown on portfolio page when Midnight is active:
- "Midnight" label with network name
- Quick balance summary

### Proof Server Banner

Shown when user tries to use Midnight without installing a proof server:
- Links to: `https://docs.midnight.network/guides/run-proof-server`
- Can be dismissed

## Settings

### MidnightSettingsSheet

From `packages/module/blockchain-midnight/src/customisations/settings/MidnightSettingsSheet.tsx`:

State machine: `Closed` → `Open` → `Saving` → `Closed`

Settings fields:
- **Network selector** — Dropdown of supported networks
- **Proof server** — Toggle: local (localhost:6300) vs remote (from feature flag)
- **Node address** — Read-only display
- **Indexer address** — Read-only display

### Settings Drawer State

```typescript
type MidnightSettingsDrawerState = {
  status: 'Closed' | 'Open' | 'Saving';
  networkId?: MidnightSDKNetworkId;
  config?: Partial<MidnightNetworkConfig>;
};
```

## dApp Connector UI

From `packages/module/dapp-connector-midnight/src/render/`:

### Connection Dialog (`midnight-dapp-connect.tsx`)

Shown when a dApp calls `connect()`:
- DApp origin URL
- Requested network
- Approve / Reject buttons
- "Remember this site" checkbox

### Transaction Confirmation V2 (`prove-midnight-transaction-v2.tsx`)

Shown when a dApp requests a transaction:
- Transaction type (shielded/unshielded)
- Transaction data (JSON formatted)
- Network info
- Approve / Reject buttons
- Advanced: show raw transaction hex

### Data Signing Dialog (`sign-midnight-data-v2.tsx`)

Shown when a dApp requests data signing:
- Data to be signed (truncated preview)
- Key type used for signing
- Approve / Reject buttons

## Receive Sheet

Shows Midnight address data for receiving:
- Shielded address (with copy)
- Unshielded address (with copy)
- DUST address (with copy)
- Shielded coin public key
- Shielded encryption public key

## Disclaimer

Modal shown on first Midnight wallet creation:
- "You are about to use Midnight Network"
- Links to Lace Terms of Use
- Links to Midnight Global Terms
- "I understand" checkbox
- Privacy notice about data visibility

## Token Details

Custom token details view for Midnight tokens:
- Shows shielded vs unshielded token type badge
- Shows token kind in detail header
- Coin list with availability status (available/pending)

## Send Flow Customisation

Midnight-specific send flow customization:
- Address validation for Midnight addresses (Bech32m format)
- Dust designation flow (register UTXOs for DUST generation)
- Recipient type selector (shielded/unshielded)

## Icons

```typescript
// packages/lib/ui-toolkit/src/design-system/atoms/icons/chains/midnight.tsx
// Midnight chain icon SVG component
```

## Our Extension's Popup

Vanilla HTML/CSS/JS with 4 tabs:

```
┌──────────────────────────────┐
│  ● undeployed                │
│  1,234.56 NIGHT              │
│  DUST: 100,000               │
│  addr_undeployed1abc... [cpy]│
├──────────────────────────────┤
│  [Send] [Receive] [History] [Settings]
├──────────────────────────────┤
│  (tab content)               │
└──────────────────────────────┘
```

### Send Tab
- Recipient address text input
- Amount input
- Send button
- Status: idle → validating → sending → success/error

### Receive Tab
- Wallet address display + copy button
- QR code (nice-to-have)

### History Tab  
- Scrollable transaction list
- States: loading, empty, loaded, error

### Settings Tab
- Seed import (textarea for mnemonic/hex)
- Seed export (reveal + copy)
- Wallet reset button
- Import from dev seed
