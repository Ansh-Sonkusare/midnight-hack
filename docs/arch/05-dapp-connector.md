# dApp Connector (window.midnight)

## Overview

The dApp connector injects a `window.midnight` global into web pages, implementing the Midnight dApp Connector API v4.0.1. dApps call `window.midnight['lace'].connect(networkId)` to get a `ConnectedAPI` object.

## Injection Architecture

```
WEB PAGE (dApp)
    │ window.midnight['lace']
    ▼
INPAGE SCRIPT (inpage.js) ← content script injects this at document_start
    │ window.postMessage / window.addEventListener('message')
    ▼
CONTENT SCRIPT (content.ts)
    │ chrome.runtime.sendMessage / chrome.runtime.onMessage
    ▼
SERVICE WORKER (background.js/sw)
    │ WalletManager → WalletFacade → SDK
    ▼
MIDNIGHT NETWORK (node + indexer + proof server)
```

## Injection Flow (Lace)

From `dapp-connector-api.ts`:

```typescript
const injectDappConnector = ({ logger, runtime }) => {
  // 1. Create remote proxies for SW communication
  const authenticator = consumeRemoteApi({
    baseChannel: AUTHENTICATOR_API_CHANNEL,
    lazy: true,
    properties: authenticatorApiProperties,
  });
  const walletApi = consumeRemoteApi({
    baseChannel: WALLET_API_CHANNEL,
    errorTypes: [APIError],
    lazy: true,
    properties: midnightDappConnectorWalletApiProperties,
  });
  const featureFlagProbe = consumeRemoteApi({
    baseChannel: FEATURE_FLAGS_CHANNEL,
    lazy: true,
    properties: { getFeatureFlags: RemoteApiPropertyType.MethodReturningPromise },
  });

  // 2. Create wallet API instance
  const wallet = new MidnightWalletApi(
    { name: 'lace', icon: WALLET_ICON },
    { logger, authenticator, api: walletApi, featureFlagProbe },
  );

  // 3. Inject into window
  injectGlobal({
    namespace: 'midnight',
    walletName: uuidv4(),
    wallet,
    rdns: 'io.lace.wallet',
  }, { logger, window });
};
```

## Connect Flow

From `midnight-wallet-api.ts`:

```typescript
class MidnightWalletApi {
  public readonly apiVersion = '4.0.1';

  async connect(networkId: string): Promise<ConnectedAPI> {
    // 1. Check feature flag: BLOCKCHAIN_MIDNIGHT_DAPP_CONNECTOR
    const featureFlags = await this.#featureFlagProbe.getFeatureFlags();
    if (!featureFlags.some(f => f.key === 'BLOCKCHAIN_MIDNIGHT_DAPP_CONNECTOR')) {
      throw new APIError(InternalError, 'Midnight wallet API not available');
    }

    // 2. Authenticate (check/request access)
    if (!await this.#authenticator.haveAccess()) {
      if (!await this.#authenticator.requestAccess()) {
        throw new APIError(Rejected, 'Access denied');
      }
    }

    // 3. Check network support
    await this.#api.checkNetworkSupport(networkId);

    // 4. Unlock if locked
    if (await this.#api.isLocked()) {
      const granted = await this.#authenticator.requestAccess({ forceReauth: true });
      if (!granted) throw new APIError(Rejected, 'Access denied');
    }

    // 5. Return ConnectedAPI
    return {
      getUnshieldedBalances: ...,
      getShieldedBalances: ...,
      // ... all methods
    };
  }
}
```

## ConnectedAPI Interface

Methods returned by `connect()`:

| Method | Signature | Description |
|---|---|---|
| `getUnshieldedBalances()` | `() => Promise<Record<TokenType, bigint>>` | Unshielded NIGHT + tokens |
| `getShieldedBalances()` | `() => Promise<Record<TokenType, bigint>>` | Shielded balances |
| `getDustBalance()` | `() => Promise<{ cap: bigint, balance: bigint }>` | DUST cap & balance |
| `getShieldedAddresses()` | `() => Promise<ShieldedAddresses>` | Shielded addr + public keys |
| `getUnshieldedAddress()` | `() => Promise<{ unshieldedAddress: string }>` | Unshielded addr |
| `getDustAddress()` | `() => Promise<{ dustAddress: string }>` | DUST addr |
| `getProvingProvider(kmp)` | `(KeyMaterialProvider) => Promise<ProvingProvider>` | ZK proving provider |
| `getTxHistory(page, size)` | `(number, number) => Promise<HistoryEntry[]>` | Tx history (not impl) |
| `balanceUnsealedTransaction(tx, opts?)` | `(string, options?) => Promise<{ tx: string }>` | Add proof to unsealed tx |
| `balanceSealedTransaction(tx, opts?)` | `(string, options?) => Promise<{ tx: string }>` | Balance sealed tx |
| `makeTransfer(outputs, opts?)` | `(DesiredOutput[], opts?) => Promise<{ tx: string }>` | Create transfer |
| `makeIntent(inputs, outputs, opts)` | `(DesiredInput[], DesiredOutput[], opts) => Promise<{ tx: string }>` | Atomic swap |
| `signData(data, opts)` | `(string, SignDataOptions) => Promise<Signature>` | Sign arbitrary data |
| `submitTransaction(tx)` | `(string) => Promise<void>` | Submit serialized tx |
| `getConfiguration()` | `() => Promise<Configuration>` | Network info |
| `getConnectionStatus()` | `() => Promise<ConnectionStatus>` | Connected/disconnected |
| `hintUsage(methodNames)` | `(string[]) => Promise<void>` | Feature hints (not impl) |

## DesiredOutput Format (for makeTransfer)

```typescript
type DesiredOutput = {
  kind: 'shielded' | 'unshielded';
  type: string;          // Token type hex
  recipient: string;     // Bech32 address
  value: bigint;         // Amount
};
```

## Proving Provider

```typescript
const provingProvider = httpClientProvingProvider(
  'http://localhost:6300',    // Proof server URL
  new DappZkConfigProvider(keyMaterialProvider),
);

// DappZkConfigProvider wraps:
class DappZkConfigProvider extends ZKConfigProvider<string> {
  getZKIR = async (circuitId) => createZKIR(await kmp.getZKIR(circuitId));
  getProverKey = async (circuitId) => createProverKey(await kmp.getProverKey(circuitId));
  getVerifierKey = async (circuitId) => createVerifierKey(await kmp.getVerifierKey(circuitId));
}
```

## Transaction Deserialization

```typescript
// Sealed (has signature + proof + binding)
ledger.Transaction.deserialize('signature', 'proof', 'binding', Buffer.from(tx, 'hex'));

// Unsealed (has signature + proof + PreBinding)
ledger.Transaction.deserialize('signature', 'proof', 'pre-binding', Buffer.from(tx, 'hex'));
```

## Example dApp Interaction Flow

```typescript
// dApp side:
const wallet = window.midnight['lace'];    // or whatever wallet name
const api = await wallet.connect('undeployed');

// Get balance
const balances = await api.getUnshieldedBalances();
console.log('NIGHT:', balances[nativeToken()]);

// Get address
const { unshieldedAddress } = await api.getUnshieldedAddress();

// Send NIGHT
const { tx } = await api.makeTransfer([
  { kind: 'unshielded', type: nativeToken(), recipient: 'addr...', value: 10n * 10n**6n },
]);
await api.submitTransaction(tx);
```

## Our Extension's Approach

Our extension uses a simpler message bridge:

```typescript
// Content script injects inpage.js → page sees window.midnight
// Messages flow: window.postMessage ↔ content.ts ↔ chrome.runtime.sendMessage ↔ background.ts

// inpage.js exposes { getStatus, getAddress, getBalance, sendNight, ... }
// through window.addEventListener('message') bridge
```

This can be extended to implement the full `ConnectedAPI` interface for dApp compatibility.
