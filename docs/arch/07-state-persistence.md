# State & Persistence

## Redux Store Shape (Lace)

```typescript
type MidnightContextSliceState = {
  // Network
  defaultNetworksConfig: MidnightNetworksConfig;
  defaultTestNetNetworkId: MidnightSDKTestNetworkId;
  userNetworksConfigOverrides: PartialMidnightNetworksConfig;
  remoteProofServerAddress?: string;
  supportedNetworksIds: MidnightSDKNetworkId[];

  // Dust
  dustBalanceByAccount: Partial<Record<MidnightAccountId, BigNumber>>;
  dustGenerationDetailsByAccount: Partial<
    Record<MidnightAccountId, Serializable<DustGenerationDetails>>
  >;

  // UX
  isActivityPageHeaderBannerDismissed?: boolean;
  isPortfolioBannerDismissed?: boolean;
  shouldAcknowledgeMidnightDisclaimer: 'acknowledged' | 'not-shown' | 'shown';

  // Keys
  publicKeysByAccount: Partial<
    Record<MidnightAccountId, { coin: HexBytes; encryption: HexBytes }>
  >;

  // Legal
  networkTermsAndConditions?: { url: string; hash: string };
};
```

## Wallet Serialization

```typescript
type MidnightWalletSerialisedState = {
  dust: HexBytes;                // DustWallet.serializeState()
  shielded: HexBytes;            // ShieldedWallet.serializeState()
  unshielded: HexBytes;          // UnshieldedWallet.serializeState()
  unshieldedTxHistory: HexBytes; // InMemoryTransactionHistoryStorage.serialize()
};

type SerializedMidnightWallet = AccountRef & {
  networkId: MidnightSDKNetworkId;
  serializedState: MidnightWalletSerialisedState;
};
```

## Persistence Flow

```typescript
// 1. Subscribe to wallet state changes (throttled to 5s)
const serializedState$ = walletFacade.state().pipe(
  throttleTime(5000, undefined, { leading: true, trailing: true }),
  switchMap(() => zip(
    from(walletFacade.dust.serializeState()),
    from(walletFacade.shielded.serializeState()),
    from(walletFacade.unshielded.serializeState()),
    from([unshieldedTxHistoryStorage.serialize()]),
  )),
  map(states => states.map(HexBytes.fromUTF8)),
  map(([dust, shielded, unshielded, unshieldedTxHistory]) => ({
    dust, shielded, unshielded, unshieldedTxHistory,
  })),
  distinctUntilChanged(deepEquals),
);

// 2. Persist to storage
serializedState$.pipe(
  switchMap(serializedState =>
    store.getAll().pipe(
      defaultIfEmpty([]),
      switchMap(states => {
        const newState = {
          serializedState,
          accountId: account.accountId,
          walletId: account.walletId,
          networkId: account.blockchainSpecific.networkId,
        };
        // Upsert into array
        return store.setAll(updatedStates);
      }),
    ),
  ),
);
```

## Account Watchers

Each `MidnightWallet` subscribes 6 watchers:

| Watcher | Redux Actions | Fires On |
|---|---|---|
| `upsertAddresses` | `addresses.upsertAddresses` | `wallet.address$` changes |
| `updateSyncProgress` | `sync.addSyncOperation`, `.updateSyncProgress`, `.completeSyncOperation` | `wallet.syncProgress$` (throttled 500ms) |
| `updateDustBalance` | `midnightContext.setDustBalance` | `wallet.state()` dust balance changes |
| `updateDustGenerationDetails` | `midnightContext.setDustGenerationDetails` | `wallet.state()` dust details changes |
| `updateTokens` | `tokens.setAddressTokens`, `tokens.upsertTokensMetadata` | `wallet.coinsByTokenType$` changes |
| `updateSetPublicKeys` | `midnightContext.setPublicKeys` | `wallet.state()` first emission |

## Side Effects (14 total)

| Side Effect | Trigger | Action |
|---|---|---|
| `registerMidnightBlockchainNetworks` | Networks loaded without Midnight | Register Midnight network |
| `syncSupportedNetworksWithFeatureFlags` | Feature flags change | Update supported networks |
| `setFeatureFlagsNetworksConfigOverrides` | Feature flags change | Apply config overrides |
| `autoDismissMidnightWalletFailure` | Wallet unlocks | Clear failure notification |
| `requestResyncWallet` | Resync requested | Add sync operation |
| `createClearWalletStateOnResync` | Resync action | Clear storage, restart watchers |
| `createDeleteWalletSideEffect` | Wallet deleted | Clean up storage + stop watchers |
| `resyncWalletOnConfigChangeFromFeatureFlags` | FF config changes | Trigger resync |
| `handleMidnightSettingsChange` | Settings saved | Apply config, switch network |
| `watchMidnightAccounts` | Network/accounts change | Start/stop account watchers |
| `sendFlowAddressValidation` | Send flow input | Validate address |
| `sendFlowAnalyticsEnhancer` | Send flow actions | Track analytics |
| `triggerMidnightDisclaimerOnWalletCreation` | Wallet created | Show disclaimer |
| `fetchNetworkTermsAndConditions` | Network changes | Fetch T&C from indexer |

## Watcher Orchestration

From `watch.ts`:

```typescript
watchMidnightAccounts(store, watchMidnightAccount)

// On network change or restartWalletWatch:
// 1. Get current network config
// 2. Filter accounts matching current network
// 3. For each account, start watchMidnightAccount()
// 4. On account removal or network change, unsubscribe

watchMidnightAccount(account, config, store)

// 1. Create AccountKeyManager (decrypts keys on demand)
// 2. Create + manage wallets (createAndManageWallets)
// 3. On wallet ready:
//    a. Add to midnightWallets$ global
//    b. Subscribe 6 watchers
//    c. Subscribe dust idle timer reset
// 4. On cleanup: stop wallet, remove from midnightWallets$
```

## Global Wallet Registry

```typescript
// packages/contract/midnight-context/src/midnight-wallet.ts
export const midnightWallets$ =
  new BehaviorSubject<MidnightWalletsByAccountId>({});

// Keyed by accountId
type MidnightWalletsByAccountId = Record<string, MidnightWallet>;
```

## Our Extension's Approach

Uses `chrome.storage.local` directly:

```typescript
// Store
await chrome.storage.local.set({
  [STORAGE_KEYS.SEED]: seedHex,
  [STORAGE_KEYS.MNEMONIC]: mnemonic,
  [STORAGE_KEYS.TX_HISTORY]: history,
});

// Retrieve
const result = await chrome.storage.local.get(STORAGE_KEYS.SEED);

// No Redux, no rxJS, no serialized wallet state
// Wallet is re-created from seed on each startup
```
