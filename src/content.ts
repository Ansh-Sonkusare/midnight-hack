const INPAGE_SCRIPT = chrome.runtime.getURL('inpage.js');

function injectScript(): void {
  try {
    const container = document.head || document.documentElement;
    const script = document.createElement('script');
    script.src = INPAGE_SCRIPT;
    script.type = 'module';
    script.onload = () => script.remove();
    container.appendChild(script);
  } catch (e) {
    console.error('[Midnight Wallet] Failed to inject provider:', e);
  }
}

const METHOD_MAP: Record<string, string> = {
  getStatus: 'GET_STATUS',
  getAddress: 'GET_ADDRESS',
  getBalance: 'GET_BALANCE',
  getHistory: 'GET_HISTORY',
  sendNight: 'SEND_NIGHT',
  requestDust: 'GENERATE_DUST',
  getConfiguration: 'GET_CONFIGURATION',
  getShieldedAddresses: 'GET_SHIELDED_ADDRESSES',
  signData: 'SIGN_DATA',
  balanceTransaction: 'BALANCE_TRANSACTION',
  balanceUnsealedTransaction: 'BALANCE_UNSEALED_TRANSACTION',
  balanceSealedTransaction: 'BALANCE_SEALED_TRANSACTION',
  submitTransaction: 'SUBMIT_TRANSACTION',
  getTxHistory: 'GET_TX_HISTORY',
  getConnectionStatus: 'GET_CONNECTION_STATUS',
  connectDApp: 'CONNECT_DAPP',
  disconnectDApp: 'DISCONNECT_DAPP',
  listDAppPermissions: 'LIST_DAPP_PERMISSIONS',
  revokeDAppPermission: 'REVOKE_DAPP_PERMISSION',
  approveDAppOrigin: 'APPROVE_DAPP_ORIGIN',
  provingCheck: 'PROVING_CHECK',
  provingProve: 'PROVING_PROVE',
};

window.addEventListener('message', async (event) => {
  const msg = event.data;
  if (msg?.source !== 'midnight-wallet-inpage' || msg?.type !== 'REQUEST') return;

  const bgMethod = METHOD_MAP[msg.payload.method];
  if (!bgMethod) {
    window.postMessage(
      { source: 'midnight-wallet-content', type: 'RESPONSE', id: msg.id, error: `Unknown method: ${msg.payload.method}` },
      '*',
    );
    return;
  }

  const params = msg.payload.params;
  const bgMsg: Record<string, any> = { type: bgMethod };

  if (bgMethod === 'SEND_NIGHT' && params?.[0]) {
    const p = params[0];
    bgMsg.to = p.to;
    bgMsg.amount = p.amount;
  } else if (bgMethod === 'GET_HISTORY' && params?.[0]) {
    bgMsg.limit = params[0];
  } else if (bgMethod === 'SIGN_DATA' && params?.[0]) {
    bgMsg.data = params[0];
  } else if ((bgMethod === 'BALANCE_TRANSACTION' || bgMethod === 'SUBMIT_TRANSACTION') && params?.[0]) {
    bgMsg.tx = params[0];
  } else if (bgMethod === 'MAKE_TRANSFER' && params?.[0]) {
    bgMsg.outputs = params[0];
    if (params?.[1]) bgMsg.options = params[1];
  } else if (bgMethod === 'MAKE_INTENT' && params?.[0]) {
    bgMsg.inputs = params[0];
    bgMsg.outputs = params[1];
    if (params?.[2]) bgMsg.options = params[2];
  } else if ((bgMethod === 'BALANCE_UNSEALED_TRANSACTION' || bgMethod === 'BALANCE_SEALED_TRANSACTION') && params?.[0]) {
    bgMsg.tx = params[0];
    if (params?.[1]) bgMsg.options = params[1];
  } else if (bgMethod === 'GET_TX_HISTORY') {
    bgMsg.page = params?.[0] ?? 0;
    bgMsg.size = params?.[1] ?? 10;
  } else if (
    (bgMethod === 'CONNECT_DAPP' ||
      bgMethod === 'DISCONNECT_DAPP' ||
      bgMethod === 'REVOKE_DAPP_PERMISSION' ||
      bgMethod === 'APPROVE_DAPP_ORIGIN') &&
    params?.[0]
  ) {
    bgMsg.origin = params[0];
  } else if ((bgMethod === 'PROVING_CHECK' || bgMethod === 'PROVING_PROVE') && params?.[0]) {
    Object.assign(bgMsg, params[0]);
  }

  try {
    const response = await chrome.runtime.sendMessage(bgMsg);
    if (response?.type === 'ERROR') {
      window.postMessage(
        { source: 'midnight-wallet-content', type: 'RESPONSE', id: msg.id, error: response.message ?? 'Unknown error' },
        '*',
      );
    } else {
      window.postMessage(
        { source: 'midnight-wallet-content', type: 'RESPONSE', id: msg.id, payload: response },
        '*',
      );
    }
  } catch (err) {
    window.postMessage(
      { source: 'midnight-wallet-content', type: 'RESPONSE', id: msg.id, error: err instanceof Error ? err.message : String(err) },
      '*',
    );
  }
});

injectScript();
