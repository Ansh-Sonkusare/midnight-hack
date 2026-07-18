import type * as __compactRuntime from '@midnight-ntwrk/compact-runtime';

export type Proposal = { destination: { bytes: Uint8Array };
                         value: bigint;
                         calldata: Uint8Array;
                         executed: boolean;
                         approvalCount: bigint
                       };

export type Witnesses<PS> = {
  localSecretKey(context: __compactRuntime.WitnessContext<Ledger, PS>): [PS, Uint8Array];
}

export type ImpureCircuits<PS> = {
  addSigner(context: __compactRuntime.CircuitContext<PS>,
            newSignerId_0: Uint8Array): __compactRuntime.CircuitResults<PS, []>;
  removeSigner(context: __compactRuntime.CircuitContext<PS>,
               signerToRemove_0: Uint8Array): __compactRuntime.CircuitResults<PS, []>;
  changeThreshold(context: __compactRuntime.CircuitContext<PS>,
                  newThreshold_0: bigint): __compactRuntime.CircuitResults<PS, []>;
  deposit(context: __compactRuntime.CircuitContext<PS>, amount_0: bigint): __compactRuntime.CircuitResults<PS, []>;
  propose(context: __compactRuntime.CircuitContext<PS>,
          destination_0: { bytes: Uint8Array },
          value_0: bigint,
          calldata_0: Uint8Array): __compactRuntime.CircuitResults<PS, []>;
  approve(context: __compactRuntime.CircuitContext<PS>, nonce_0: bigint): __compactRuntime.CircuitResults<PS, []>;
  execute(context: __compactRuntime.CircuitContext<PS>, nonce_0: bigint): __compactRuntime.CircuitResults<PS, []>;
  getApprovalCount(context: __compactRuntime.CircuitContext<PS>, nonce_0: bigint): __compactRuntime.CircuitResults<PS, bigint>;
  isSigner(context: __compactRuntime.CircuitContext<PS>,
           signerIdToCheck_0: Uint8Array): __compactRuntime.CircuitResults<PS, boolean>;
  isApproved(context: __compactRuntime.CircuitContext<PS>,
             nonce_0: bigint,
             approverId_0: Uint8Array): __compactRuntime.CircuitResults<PS, boolean>;
}

export type ProvableCircuits<PS> = {
  addSigner(context: __compactRuntime.CircuitContext<PS>,
            newSignerId_0: Uint8Array): __compactRuntime.CircuitResults<PS, []>;
  removeSigner(context: __compactRuntime.CircuitContext<PS>,
               signerToRemove_0: Uint8Array): __compactRuntime.CircuitResults<PS, []>;
  changeThreshold(context: __compactRuntime.CircuitContext<PS>,
                  newThreshold_0: bigint): __compactRuntime.CircuitResults<PS, []>;
  deposit(context: __compactRuntime.CircuitContext<PS>, amount_0: bigint): __compactRuntime.CircuitResults<PS, []>;
  propose(context: __compactRuntime.CircuitContext<PS>,
          destination_0: { bytes: Uint8Array },
          value_0: bigint,
          calldata_0: Uint8Array): __compactRuntime.CircuitResults<PS, []>;
  approve(context: __compactRuntime.CircuitContext<PS>, nonce_0: bigint): __compactRuntime.CircuitResults<PS, []>;
  execute(context: __compactRuntime.CircuitContext<PS>, nonce_0: bigint): __compactRuntime.CircuitResults<PS, []>;
  getApprovalCount(context: __compactRuntime.CircuitContext<PS>, nonce_0: bigint): __compactRuntime.CircuitResults<PS, bigint>;
  isSigner(context: __compactRuntime.CircuitContext<PS>,
           signerIdToCheck_0: Uint8Array): __compactRuntime.CircuitResults<PS, boolean>;
  isApproved(context: __compactRuntime.CircuitContext<PS>,
             nonce_0: bigint,
             approverId_0: Uint8Array): __compactRuntime.CircuitResults<PS, boolean>;
}

export type PureCircuits = {
}

export type Circuits<PS> = {
  addSigner(context: __compactRuntime.CircuitContext<PS>,
            newSignerId_0: Uint8Array): __compactRuntime.CircuitResults<PS, []>;
  removeSigner(context: __compactRuntime.CircuitContext<PS>,
               signerToRemove_0: Uint8Array): __compactRuntime.CircuitResults<PS, []>;
  changeThreshold(context: __compactRuntime.CircuitContext<PS>,
                  newThreshold_0: bigint): __compactRuntime.CircuitResults<PS, []>;
  deposit(context: __compactRuntime.CircuitContext<PS>, amount_0: bigint): __compactRuntime.CircuitResults<PS, []>;
  propose(context: __compactRuntime.CircuitContext<PS>,
          destination_0: { bytes: Uint8Array },
          value_0: bigint,
          calldata_0: Uint8Array): __compactRuntime.CircuitResults<PS, []>;
  approve(context: __compactRuntime.CircuitContext<PS>, nonce_0: bigint): __compactRuntime.CircuitResults<PS, []>;
  execute(context: __compactRuntime.CircuitContext<PS>, nonce_0: bigint): __compactRuntime.CircuitResults<PS, []>;
  getApprovalCount(context: __compactRuntime.CircuitContext<PS>, nonce_0: bigint): __compactRuntime.CircuitResults<PS, bigint>;
  isSigner(context: __compactRuntime.CircuitContext<PS>,
           signerIdToCheck_0: Uint8Array): __compactRuntime.CircuitResults<PS, boolean>;
  isApproved(context: __compactRuntime.CircuitContext<PS>,
             nonce_0: bigint,
             approverId_0: Uint8Array): __compactRuntime.CircuitResults<PS, boolean>;
}

export type Ledger = {
  readonly threshold: bigint;
  authorizedSigners: {
    isEmpty(): boolean;
    size(): bigint;
    member(elem_0: Uint8Array): boolean;
    [Symbol.iterator](): Iterator<Uint8Array>
  };
  readonly proposalNonce: bigint;
  activeProposals: {
    isEmpty(): boolean;
    size(): bigint;
    member(key_0: bigint): boolean;
    lookup(key_0: bigint): Proposal;
    [Symbol.iterator](): Iterator<[bigint, Proposal]>
  };
  approvalRecords: {
    isEmpty(): boolean;
    size(): bigint;
    member(elem_0: Uint8Array): boolean;
    [Symbol.iterator](): Iterator<Uint8Array>
  };
  readonly balance: bigint;
}

export type ContractReferenceLocations = any;

export declare const contractReferenceLocations : ContractReferenceLocations;

export declare class Contract<PS = any, W extends Witnesses<PS> = Witnesses<PS>> {
  witnesses: W;
  circuits: Circuits<PS>;
  impureCircuits: ImpureCircuits<PS>;
  provableCircuits: ProvableCircuits<PS>;
  constructor(witnesses: W);
  initialState(context: __compactRuntime.ConstructorContext<PS>,
               sigThreshold_0: bigint,
               deployerSignerId_0: Uint8Array): __compactRuntime.ConstructorResult<PS>;
}

export declare function ledger(state: __compactRuntime.StateValue | __compactRuntime.ChargedState): Ledger;
export declare const pureCircuits: PureCircuits;
