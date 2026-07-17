# Transaction Flows

## Transaction Types

Midnight has 3 transaction states (generic params on `Transaction`):

| State | Type Params | Description |
|---|---|---|
| Unsealed | `<SignatureEnabled, Proof, PreBinding>` | Before ZK proof, unsigned |
| Sealed | `<SignatureEnabled, Proof, Binding>` | After ZK proof, signed |
| Finalized | `<SignatureEnabled, Proof, Binding>` | Ready to submit |

## Core Transaction Recipe Flow

All transactions follow the Recipe pattern (unproven → proven → signed → finalized):

```
1. Build/Get unproven tx
2. wallet.balanceUnprovenTransaction(tx, opts) → UnprovenTxRecipe
   OR wallet.balanceUnboundTransaction(tx, opts) → UnboundTxRecipe
   OR wallet.balanceFinalizedTransaction(tx, opts) → TxRecipe
3. wallet.signRecipe(recipe) → SignedRecipe
4. wallet.finalizeRecipe(signedRecipe) → Finalized Transaction
5. wallet.submitTransaction(tx) → tx hash
```

### Transfer Transaction (makeTransfer)

For sending NIGHT tokens to another address:

```typescript
// 1. Build desired outputs
const outputs: CombinedTokenTransfer[] = [
  {
    type: 'unshielded',
    outputs: [{
      type: nativeToken(),                       // NIGHT
      receiverAddress: UnshieldedAddress.codec.decode(networkId, parsedAddress),
      amount: 100n * 10n**6n,                   // 100 NIGHT (6 decimals)
    }],
  },
];

// 2. Create unproven transaction
const unprovenTxRecipe = await firstValueFrom(
  wallet.transferTransaction(outputs, {
    ttl,                                         // 1 hour default
    payFees: true,                               // Pay DUST fees
  }),
);

// 3. Sign (only needed for unshielded outputs)
const signedRecipe = hasUnshieldedOutputs
  ? await firstValueFrom(wallet.signRecipe(unprovenTxRecipe))
  : unprovenTxRecipe;

// 4. Finalize (adds ZK proof)
const finalizedTx = await firstValueFrom(
  wallet.finalizeRecipe(signedRecipe),
);

// 5. Serialize + submit
const txHex = Buffer.from(finalizedTx.serialize()).toString('hex');
await firstValueFrom(wallet.submitTransaction(finalizedTx));
```

### Shielded Transfer

Same flow but outputs use `ShieldedAddress`:

```typescript
{
  type: 'shielded',
  outputs: [{
    type: nativeToken(),
    receiverAddress: ShieldedAddress.codec.decode(networkId, parsedAddress),
    amount: 50n * 10n**6n,
  }],
}
```

### Swap / Atomic Swap (makeIntent)

```typescript
const swapInputs: CombinedSwapInputs = {
  shielded: { [nativeToken()]: 100n * 10n**6n },
  unshielded: { [nativeToken()]: 50n * 10n**6n },
};

const swapOutputs: CombinedTokenTransfer[] = [
  { type: 'shielded', outputs: [{ ... }] },
];

const unprovenTxRecipe = await firstValueFrom(
  wallet.initSwap(swapInputs, swapOutputs, { ttl, payFees: true }),
);

// Sign + Finalize (same as transfer)
const signedRecipe = await firstValueFrom(wallet.signRecipe(unprovenTxRecipe));
const finalizedTx = await firstValueFrom(wallet.finalizeRecipe(signedRecipe));
```

## Balancing Existing Transactions (dApp Flow)

### balanceUnsealedTransaction (PreBinding → Full)

For transactions from dApps that haven't been proven yet:

```typescript
// 1. Deserialize dApp's transaction
const deserializedTx = ledger.Transaction.deserialize(
  'signature', 'proof', 'pre-binding',
  Buffer.from(txHex, 'hex'),
);

// 2. Balance (adds inputs, fee, proof)
const unboundTxRecipe = await firstValueFrom(
  wallet.balanceUnboundTransaction(deserializedTx, {
    ttl,
    tokenKindsToBalance: ['shielded', 'unshielded'],  // undefined = all
  }),
);

// 3. Sign + Finalize
const signedRecipe = await firstValueFrom(wallet.signRecipe(unboundTxRecipe));
const finalizedTx = await firstValueFrom(wallet.finalizeRecipe(signedRecipe));

// 4. Return hex to dApp
return { tx: Buffer.from(finalizedTx.serialize()).toString('hex') };
```

### balanceSealedTransaction (Full → Balanced)

For transactions that already have ZK proof:

```typescript
const deserializedTx = ledger.Transaction.deserialize(
  'signature', 'proof', 'binding',
  Buffer.from(txHex, 'hex'),
);

const finalizedTxRecipe = await firstValueFrom(
  wallet.balanceFinalizedTransaction(deserializedTx, { ttl, tokenKindsToBalance }),
);

const signedRecipe = await firstValueFrom(wallet.signRecipe(finalizedTxRecipe));
const finalizedTx = await firstValueFrom(wallet.finalizeRecipe(signedRecipe));
```

## Transaction Serialization

```typescript
// Serialize to hex
const hex = Buffer.from(tx.serialize()).toString('hex');

// Deserialize from hex
const tx = ledger.Transaction.deserialize(
  'signature',       // SignatureEnabled | NoSignature
  'proof',           // Proof | NoProof
  'binding',         // Binding | PreBinding
  Buffer.from(hex, 'hex'),
);
```

## Transaction Parameters

```typescript
const defaultTxTtlLength = 60 * 60 * 1000; // 1 hour

const ttl = new Date(Date.now() + defaultTxTtlLength);

const options = {
  ttl,
  payFees: true,                    // Deduct DUST fees from wallet
  tokenKindsToBalance: undefined,   // undefined = balance all kinds
  // Or: ['shielded', 'unshielded']  // only balance specific kinds
};
```

## Fee Configuration

```typescript
costParameters: {
  additionalFeeOverhead: 300_000_000_000_000n,  // 300k DUST overhead
  feeBlocksMargin: 5,                            // Valid for 5 blocks
}
```

## Signing

```typescript
// Transaction signing
const signedRecipe = await firstValueFrom(
  wallet.signRecipe(recipe),
);

// Or sign unproven transaction
const signedTx = await firstValueFrom(
  wallet.signUnprovenTransaction(tx),
);

// Generic data signing
const { signature, verifyingKey } = await firstValueFrom(
  wallet.signData(dataBytes),
);
```

## Transaction Submission

```typescript
await firstValueFrom(wallet.submitTransaction(finalizedTx));
// Returns void — check indexer for tx receipt
```

## DUST Operations

### Register for DUST generation

```typescript
await firstValueFrom(
  wallet.registerNightUtxosForDustGeneration(
    nightUtxos,                    // NIGHT UTXOs to designate
    unshieldedKeystore.getPublicKey(),
    data => unshieldedKeystore.signData(data),
    dustAddress,                   // Target dust address
  ),
);
```

### Deregister from DUST generation

```typescript
await firstValueFrom(
  wallet.deregisterFromDustGeneration(
    nightUtxos,
    unshieldedKeystore.getPublicKey(),
    data => unshieldedKeystore.signData(data),
  ),
);
```

### Read DUST balance

```typescript
const state = await firstValueFrom(wallet.state());
const now = new Date();
const balance = state.dust.balance(now);          // Current available DUST
const coins = state.dust.availableCoinsWithFullInfo(now);
// Each coin: { generatedNow, maxCap, rate, dtime, maxCapReachedAt }
```

## Error Handling

```typescript
// All transaction methods return Observables.
// Common patterns:
try {
  await firstValueFrom(wallet.submitTransaction(tx));
} catch (error) {
  // Handle: insufficient funds, network error, invalid tx, etc.
  logger.error('Transaction failed:', error);
}
```

## Transaction History

Only unshielded history is tracked:

```typescript
const history = await firstValueFrom(
  wallet.transactionHistory$.pipe(
    throttleTime(500, undefined, { leading: true, trailing: true }),
    switchMap(({ unshielded }) =>
      from(unshielded.transactionHistory.getAll()).pipe(toArray()),
    ),
    distinctUntilChanged(deepEquals),
  ),
);

// Or get by hash
const entry = await firstValueFrom(
  wallet.getTransactionHistoryEntryByHash(hash),
);
```
