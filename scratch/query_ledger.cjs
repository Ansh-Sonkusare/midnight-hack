const { ContractState } = require('@midnight-ntwrk/compact-runtime');
const { ledger } = require('../src/contracts/multisig/contract/index.js');
const contractAddress = 'e09984670cec20ea9689167e583db18fe9ec181b1c837bd3377f927187c2bcaa';
const indexerUrl = 'http://127.0.0.1:8088/api/v3/graphql';

async function main() {
  const res = await fetch(indexerUrl, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      query: `query($address: HexEncoded!) { contractAction(address: $address) { state } }`,
      variables: { address: contractAddress },
    }),
  });
  const json = await res.json();
  const stateHex = json?.data?.contractAction?.state;
  if (!stateHex) {
    console.error('Contract state not found. Response:', JSON.stringify(json));
    return;
  }

  const contractState = ContractState.deserialize(Buffer.from(stateHex, 'hex'));
  const l = ledger(contractState.data);

  console.log('--- CONTRACT LEDGER STATE ---');
  console.log('Threshold:', l.threshold.toString());
  console.log('Proposal Nonce:', l.proposalNonce.toString());
  
  const signers = [...l.authorizedSigners].map(bytes => Buffer.from(bytes).toString('hex'));
  console.log('Authorized Signers count:', signers.length);
  signers.forEach((s, idx) => console.log(`Signer ${idx + 1}: ${s}`));
}

main().catch(console.error);
