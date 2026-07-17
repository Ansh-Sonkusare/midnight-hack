# Network Configuration

## Default Networks

| Network | Node URL | Proof Server | Indexer (GraphQL v4) |
|---|---|---|---|
| Undeployed | http://localhost:9944 | http://localhost:6300 | http://localhost:8088/api/v4/graphql |
| MainNet | https://rpc.mainnet.midnight.network | http://localhost:6300 | https://indexer.mainnet.midnight.network/api/v4/graphql |
| PreProd | https://rpc.preprod.midnight.network | http://localhost:6300 | https://indexer.preprod.midnight.network/api/v4/graphql |
| Preview | https://rpc.preview.midnight.network | http://localhost:6300 | https://indexer.preview.midnight.network/api/v4/graphql |
| QaNet | https://rpc.qanet.midnight.network | http://localhost:6300 | https://indexer.qanet.midnight.network/api/v4/graphql |
| DevNet | http://localhost:9944 | http://localhost:6300 | http://localhost:8088/api/v4/graphql |
| TestNet | http://localhost:9944 | http://localhost:6300 | http://localhost:8088/api/v4/graphql |

## MidnightNetworkConfig Type

```typescript
type MidnightNetworkConfig = {
  indexerAddress: string;     // GraphQL endpoint
  nodeAddress: string;        // Substrate RPC
  proofServerAddress: string; // ZK proof generation
};

type MidnightNetworksConfig = Record<MidnightSDKNetworkId, MidnightNetworkConfig>;
```

## Network ID Constants

```typescript
type MidnightSDKNetworkId =
  | 'undeployed'
  | 'mainnet'
  | 'preprod'
  | 'preview'
  | 'qanet'
  | 'devnet'
  | 'testnet';
```

From `@midnight-ntwrk/wallet-sdk-abstractions`:
```typescript
NetworkId.NetworkId = {
  Undeployed: 'undeployed',
  MainNet: 'mainnet',
  PreProd: 'preprod',
  Preview: 'preview',
  QaNet: 'qanet',
  DevNet: 'devnet',
  TestNet: 'testnet',
};
```

## Config Override Hierarchy

```
1. Default config (hardcoded in const.ts)
       ↓
2. Feature flag overrides (from service)
  - BLOCKCHAIN_MIDNIGHT_REMOTE_PROOF_SERVER  → proofServerAddress
  - BLOCKCHAIN_MIDNIGHT_INDEXER_URLS         → indexerAddress
  - BLOCKCHAIN_MIDNIGHT_NODE_URLS            → nodeAddress
       ↓
3. User settings overrides (from UI)
  - MidnightSettingsSheet → proofServer per network
```

Computed in `setFeatureFlagsNetworksConfigOverrides`:

```typescript
const config: Partial<MidnightNetworkConfig> = {
  ...existing,                                              // from defaults
  ...(nodeUrlsOverrides[networkId]
    ? { nodeAddress: nodeUrlsOverrides[networkId] }
    : {}),
  ...(remoteProofServerOverrides[networkId]
    ? { proofServerAddress: remoteProofServerOverrides[networkId] }
    : {}),
  ...(indexerUrlsOverrides[networkId]
    ? { indexerAddress: indexerUrlsOverrides[networkId] }
    : {}),
};
```

## Feature Flags for Network Support

Each network (except undeployed) has a feature flag:

| Network | Feature Flag |
|---|---|
| MainNet | `BLOCKCHAIN_MIDNIGHT_MAINNET_SUPPORT` |
| PreProd | `BLOCKCHAIN_MIDNIGHT_PREPROD_SUPPORT` |
| Preview | `BLOCKCHAIN_MIDNIGHT_PREVIEW_SUPPORT` |
| QaNet | `BLOCKCHAIN_MIDNIGHT_QANET_SUPPORT` |
| DevNet | `BLOCKCHAIN_MIDNIGHT_DEVNET_SUPPORT` |
| TestNet | `BLOCKCHAIN_MIDNIGHT_TESTNET_SUPPORT` |

`undeployed` is always supported (no feature flag gate).

When a network's FF is disabled:
1. Network removed from supported networks list
2. If current network becomes unsupported → switch to default testnet
3. Testnet options updated in network store

## Token Constants

```typescript
NIGHT_TOKEN_ID = '0000000000000000000000000000000000000000000000000000000000000000';

NATIVE_TOKEN_DECIMALS = 0;
NIGHT_TOKEN_DECIMALS = 6;
DUST_TOKEN_DECIMALS = 15;

NIGHT_TOKEN_TICKER = 'NIGHT';
TNIGHT_TOKEN_TICKER = 'tNIGHT';
DUST_TOKEN_TICKER = 'DUST';
TDUST_TOKEN_TICKER = 'tDUST';
```

## Content Security Policy

From manifest.json (Lace):

```
connect-src $MIDNIGHT_SERVICES ...
```

`$MIDNIGHT_SERVICES` replaced during build with:
- `http://localhost:6300` (proof server)
- `http://localhost:8088` (indexer)
- `http://localhost:9944` (node)
- `https://*.midnight.network`

Also requires:
```
script-src 'self' 'wasm-unsafe-eval'
```

## Our Extension's Config

Defined in `src/lib/config.ts` — hardcoded to localnet:

```typescript
export const CONFIG = {
  node: 'http://localhost:9944',
  proofServer: 'http://localhost:6300',
  indexer: 'http://localhost:8088/api/v4/graphql',
  indexerWS: 'ws://localhost:8088/api/v4/graphql',
};
```
