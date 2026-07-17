# Wallet SDK Integration

## Three-Subwallet Architecture

`WalletFacade` (`@midnight-ntwrk/wallet-sdk-facade`) manages three sub-wallets:

```
WalletFacade
├── ShieldedWallet (CustomShieldedWallet)
│   - Private state, ZK proofs
│   - Deferred sync — keys fetched on demand
│   - V1Builder with custom sync service
├── UnshieldedWallet (UnshieldedWallet)
│   - Public NIGHT transfers
│   - Started immediately (no keys needed)
│   - InMemoryTransactionHistoryStorage
└── DustWallet (DustWallet)
    - DUST balance tracking
    - Eager key start
    - NEVER stopped (SDK limitation)
```

## WalletFacade Configuration

```typescript
const configuration: DefaultConfiguration = {
  costParameters: {
    additionalFeeOverhead: 300_000_000_000_000n,
    feeBlocksMargin: 5,
  },
  networkId,                    // 'undeployed' | 'mainnet' | etc.
  batchSize: 60,                // Indexer query batch size
  indexerClientConnection: {
    indexerHttpUrl,
    indexerWsUrl,               // HTTP → WS conversion
    keepAlive: 45_000,
  },
  provingServerUrl: new URL('http://localhost:6300'),
  relayURL: new URL('ws://localhost:9944'),
  txHistoryStorage: new InMemoryTransactionHistoryStorage(),
};
```

## Wallet Lifecycle

### Creation (new wallet)

```typescript
const { walletFacade, unshieldedTxHistoryStorage } = await WalletFacade.init({
  configuration,
  shielded: config =>
    CustomShieldedWallet(config, shieldedWalletBuilder).startWithSeed(zswapKeyBuffer),
  unshielded: config =>
    UnshieldedWallet(config).startWithPublicKey(PublicKey.fromKeyStore(keystore)),
  dust: config =>
    DustWallet(config).startWithSeed(dustKeyBuffer, dustParameters),
});
```

### Restoration (existing wallet)

```typescript
WalletFacade.init({
  configuration,
  shielded: config =>
    CustomShieldedWallet(config, shieldedWalletBuilder).restore(serializedShielded),
  unshielded: config =>
    UnshieldedWallet(config).restore(serializedUnshielded),
  dust: config =>
    DustWallet(config).restore(serializedDust),
});
```

### Start Sequence

1. **UnshieldedWallet** — `start()` immediately (no keys)
2. **ShieldedWallet** — `start()` with **stub keys** (deferred sync ignores them, fetches real keys on-demand)
3. **DustWallet** — `start()` eagerly when keys available (`keysWithAuthCancelledRecovery$`)

### Stop Sequence

- On unsubscribe: `walletFacade.stop()` stops all 3 wallets
- **DustWallet exception**: Never stopped once started. SDK's `stop()` closes Effect runtime, breaking `calculateFee()`. Dust key stays in memory until account watcher dies.

## Observable Wallet Interface

`createAccountObservableMidnightWallet()` converts `WalletFacade.state()` (combineLatest of 3 wallets) into a `MidnightWallet` observable:

```typescript
interface MidnightWallet {
  accountId: MidnightAccountId;
  networkId: MidnightSDKNetworkId;
  nightVerifyingKey: SignatureVerifyingKey;
  walletId: WalletId;

  // Observables
  address$: Observable<MidnightWalletAddress>;       // dust, shielded, unshielded
  coinsByTokenType$: Observable<CoinsByTokenType>;   // shielded + unshielded coins
  syncProgress$: Observable<MidnightWalletSyncProgress>;
  transactionHistory$: Observable<TransactionHistoryEntry[]>;
  areKeysAvailable$: Observable<boolean>;
  state: () => Observable<WalletFacadeState>;

  // Transaction methods (all return Observable)
  balanceFinalizedTransaction(tx, opts);
  balanceUnboundTransaction(tx, opts);
  balanceUnprovenTransaction(tx, opts);
  transferTransaction(outputs, opts);
  initSwap(inputs, outputs, opts);
  signRecipe(recipe);
  signUnprovenTransaction(tx);
  finalizeRecipe(recipe);
  finalizeTransaction(recipe);
  submitTransaction(tx);
  calculateTransactionFee(tx);
  estimateTransactionFee(tx, opts);
  signData(data);

  // Dust
  registerNightUtxosForDustGeneration(utxos, dustAddress);
  deregisterFromDustGeneration(utxos);

  // Lifecycle
  stop();
}
```

## Deferred Sync Service

ShieldedWallet uses a custom sync service that defers key fetching:

1. Wallet starts with **stub keys** (all zeros — ignored by deferred sync)
2. When sync encounters a new event, it fetches real keys from `keyManager.keys$`
3. If keys not available (app locked), auth prompt triggers
4. This keeps the wallet registered even when app is locked

```typescript
const shieldedWalletBuilder = new V1Builder()
  .withDefaults()
  .withSync(
    makeDeferredShieldedSyncService(keyManager),
    makeEventsSyncCapability,
  );
```

## State Persistence

Wallet state serialized every ~5s (throttled):

```typescript
type MidnightWalletSerialisedState = {
  dust: HexBytes;              // DustWallet.serializeState()
  shielded: HexBytes;          // ShieldedWallet.serializeState()
  unshielded: HexBytes;        // UnshieldedWallet.serializeState()
  unshieldedTxHistory: HexBytes; // InMemoryTransactionHistoryStorage.serialize()
};
```

Stored via `CollectionStorage<SerializedMidnightWallet>` with doc ID = `${walletId}-${networkId}`.
