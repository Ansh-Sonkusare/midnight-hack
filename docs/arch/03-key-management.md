# Key Management

## HD Key Derivation

Keys derived from a single seed using `@midnight-ntwrk/wallet-sdk-hd`:

```typescript
import { Roles } from '@midnight-ntwrk/wallet-sdk-hd';

// Roles map
type RolesMap = typeof Roles;
// { Dust: 0, NightExternal: 1, Zswap: 2 }
```

Three key roles per account:

| Role | Index | Purpose |
|---|---|---|
| Dust | 0 | DUST wallet seed |
| NightExternal | 1 | Unshielded wallet (public key only) |
| Zswap | 2 | Shielded wallet (private state, ZK) |

## Key Storage (Lace)

Keys stored encrypted in wallet repo. Encrypted via `emip3decrypt`:

```typescript
type MidnightKeysData = {
  dustKey: { derivationPath, encryptedKey };
  nightExternalKey: { derivationPath, encryptedKey };
  zswapKey: { derivationPath, encryptedKey };
};

type MidnightAccountProps = MidnightKeysData & {
  accountIndex: number;
  networkId: MidnightSDKNetworkId;
};
```

## Key Decryption Flow

```typescript
const requestKeys = (): Observable<AccountKeys> =>
  accessAuthSecret(authSecret =>
    from(Promise.all([
      decryptKey(nightExternalKey.encryptedKey, authSecret),
      decryptKey(dustKey.encryptedKey, authSecret),
      decryptKey(zswapKey.encryptedKey, authSecret),
    ])),
  ).pipe(
    map(([nightKeyBuffer, dustKeyBuffer, zswapKeyBuffer]) => {
      // Pre-compute ledger key objects once (avoids repeated fromSeed())
      const dustSecretKey = DustSecretKey.fromSeed(dustKeyBuffer);
      const zswapSecretKeys = ZswapSecretKeys.fromSeed(zswapKeyBuffer);

      return {
        unshieldedKeystore: createKeystore(nightKeyBuffer, networkId),
        walletKeys: { dustKeyBuffer, zswapKeyBuffer, dustSecretKey, zswapSecretKeys },
        clear: () => {
          nightKeyBuffer.fill(0);
          zswapKeyBuffer.fill(0);
          zswapSecretKeys.clear();
          // NOTE: dustKeyBuffer NOT cleared — DustWallet never stopped
          // dustSecretKey NOT cleared — needed for persisted DustWallet
        },
      } satisfies AccountKeys;
    }),
  );
```

## AccountKeyManager Interface

```typescript
type AccountKeyManager = {
  keys$: Observable<AccountKeys>;
    // Hot observable:
    // - Emits immediately if keys cached
    // - Requests password + decrypts if not cached
    // - Clears from memory when no subscribers for a while (idle timeout)

  areKeysAvailable$: Observable<boolean>;

  destroy: () => void;
    // Clears cached keys, completes observables, prevents memory leaks
};
```

## Key Security Patterns

| Pattern | Implementation |
|---|---|
| Idle timeout | Clears keys from memory after N seconds of no `keys$` subscribers |
| Auth prompt | Triggers when `keys$` subscribed but keys not cached |
| Auth cancellation recovery | If user cancels auth, waits for keys from another source (shielded sync) then retries |
| Memory clearing | `clear()` zeros buffers, calls `zswapSecretKeys.clear()` |
| DustWallet exception | dustKeyBuffer/dustSecretKey stay in memory (SDK limitation) |

## Auth Cancellation Recovery

```typescript
const keysWithAuthCancelledRecovery$ = (keyManager) =>
  keyManager.keys$.pipe(
    take(1),
    catchError((error) => {
      if (!(error instanceof AuthenticationCancelledError))
        return throwError(() => error);
      // Wait for keys from another source (e.g. shielded sync)
      return keyManager.areKeysAvailable$.pipe(
        filter(available => available),
        take(1),
        switchMap(() => keyManager.keys$.pipe(take(1))),
      );
    }),
  );
```

## Our Extension vs Lace

| Aspect | Lace | Our Extension |
|---|---|---|
| Key storage | Encrypted in wallet repo DB | Raw hex in chrome.storage.local |
| Auth | Biometric/password via OS | None (dev localnet only) |
| Derivation | HD with account index | Single keypair from seed |
| Memory clearing | On idle timeout | On reset/destroy |
