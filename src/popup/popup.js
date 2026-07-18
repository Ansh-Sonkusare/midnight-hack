const NIGHT_DECIMALS = 6;

function truncateAddress(addr) {
  if (!addr || addr.length <= 24) return addr || '--';
  return addr.slice(0, 14) + '…' + addr.slice(-8);
}

function formatNight(amount) {
  if (amount == null) return '0';
  amount = BigInt(amount);
  const divisor = 10n ** BigInt(NIGHT_DECIMALS);
  const whole = amount / divisor;
  const fraction = amount % divisor;
  if (fraction === 0n) return whole.toLocaleString();
  const fracStr = fraction.toString().padStart(NIGHT_DECIMALS, '0').replace(/0+$/, '');
  return `${whole.toLocaleString()}.${fracStr}`;
}

function parseNight(input) {
  const multiplier = 10n ** BigInt(NIGHT_DECIMALS);
  const parts = input.split('.');
  const whole = BigInt(parts[0] || '0');
  if (parts.length === 1) return whole * multiplier;
  const fraction = parts[1].padEnd(NIGHT_DECIMALS, '0').slice(0, NIGHT_DECIMALS);
  return whole * multiplier + BigInt(fraction);
}

const $ = (sel) => document.querySelector(sel);
const $$ = (sel) => document.querySelectorAll(sel);

let hasWallet = false;

function sendMessage(msg) {
  return new Promise((resolve) => {
    chrome.runtime.sendMessage(msg, resolve);
  });
}

function hideAllViews() {
  $$('.tab-view').forEach((v) => v.classList.add('hidden'));
}

function switchTab(tabId) {
  hideAllViews();
  const view = $(`#view-${tabId}`);
  if (view) view.classList.remove('hidden');
  $$('.action-btn').forEach((t) => t.classList.remove('active'));
  const tabBtn = $(`.action-btn[data-tab="${tabId}"]`);
  if (tabBtn) tabBtn.classList.add('active');
}

async function setLoading(loading) {
  const card = $('#balance-card');
  const nightEl = $('#balance-night');
  if (loading) {
    card.classList.add('loading');
    nightEl.textContent = '---';
  } else {
    card.classList.remove('loading');
  }
}

async function refreshBalance() {
  const res = await sendMessage({ type: 'GET_BALANCE' });
  if (res.type === 'BALANCE') {
    $('#balance-night').textContent = `${formatNight(res.night)} NIGHT`;
    $('#balance-dust').textContent = BigInt(res.dust).toLocaleString();
  }
}

async function refreshAddress() {
  const res = await sendMessage({ type: 'GET_ADDRESS' });
  if (res.type === 'ADDRESS') {
    $('#address-display').textContent = truncateAddress(res.unshielded);
    $('#receive-address').textContent = res.unshielded;
  }
}

async function refreshStatus() {
  const res = await sendMessage({ type: 'GET_STATUS' });
  const dot = $('#status-dot');
  const sync = $('#sync-status');
  if (res.type === 'STATUS' && res.connected) {
    dot.className = 'status-dot connected';
    dot.title = 'Connected';
    sync.classList.toggle('hidden', res.synced);
  } else {
    dot.className = 'status-dot disconnected';
    dot.title = 'Disconnected';
    sync.classList.add('hidden');
  }
}

async function refreshAll() {
  await setLoading(true);
  await Promise.all([refreshBalance(), refreshAddress(), refreshStatus()]);
  await setLoading(false);
}

async function refreshHistory() {
  const list = $('#history-list');
  const err = $('#history-error');
  err.classList.add('hidden');
  list.innerHTML = '<p class="help-text">Loading…</p>';

  const res = await sendMessage({ type: 'GET_HISTORY', limit: 50 });
  if (res.type === 'HISTORY') {
    if (res.txs.length === 0) {
      list.innerHTML = '<p class="help-text">No transactions yet.</p>';
      return;
    }
    const sentSvg = '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><line x1="12" y1="5" x2="12" y2="19"/><polyline points="5 12 12 5 19 12"/></svg>';
    const recvSvg = '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><line x1="12" y1="19" x2="12" y2="5"/><polyline points="5 12 12 19 19 12"/></svg>';
    list.innerHTML = res.txs
      .map(
        (tx) => `
      <div class="tx-item ${tx.type}">
        <span class="tx-dir">${tx.type === 'sent' ? sentSvg : recvSvg}</span>
        <span class="tx-amount ${tx.type}">${formatNight(tx.amount)} tNIGHT</span>
        <span class="tx-hash" title="${tx.hash}">${tx.hash.slice(0, 16)}…</span>
        <span class="tx-time">${new Date(tx.timestamp).toLocaleString()}</span>
      </div>`,
      )
      .join('');
  } else if (res.type === 'ERROR') {
    list.innerHTML = '';
    err.textContent = res.message;
    err.classList.remove('hidden');
  }
}

// --- Approval Flow ---

let pendingRequests = [];
let currentApprovalIndex = -1;

function getCurrentPending() {
  return pendingRequests[currentApprovalIndex] ?? null;
}

function renderApproval() {
  const overlay = $('#approval-overlay');
  const container = $('#approval-container');
  const body = $('#approval-body');
  const actions = $('#approval-actions');
  const title = $('#approval-title');
  const count = $('#approval-count');

  if (pendingRequests.length === 0) {
    overlay.classList.add('hidden');
    return;
  }

  overlay.classList.remove('hidden');
  const req = getCurrentPending();
  if (!req) {
    body.innerHTML = '<div class="approval-loading">No pending request.</div>';
    actions.classList.add('hidden');
    return;
  }

  actions.classList.remove('hidden');
  count.textContent = `${currentApprovalIndex + 1} of ${pendingRequests.length}`;

  switch (req.type) {
    case 'CONNECT_DAPP':
      title.textContent = 'Connect dApp';
      body.innerHTML = `
        <div class="approval-icon approval-icon-connect">
          <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71"/><path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71"/></svg>
        </div>
        <p class="approval-detail-label">Origin</p>
        <p class="approval-detail-value approval-origin">${escapeHtml(req.origin)}</p>
        <p class="approval-help">This dApp is requesting access to your wallet.</p>
      `;
      break;

    case 'CONFIRM_TRANSFER':
      title.textContent = 'Confirm Transfer';
      body.innerHTML = `
        <div class="approval-icon approval-icon-transfer">
          <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><line x1="12" y1="5" x2="12" y2="19"/><polyline points="5 12 12 5 19 12"/></svg>
        </div>
        <p class="approval-detail-label">Origin</p>
        <p class="approval-detail-value approval-origin">${escapeHtml(req.origin)}</p>
        <p class="approval-detail-label">Transfer Details</p>
        <div class="approval-outputs">
          ${(req.data.summary || [])
            .map(
              (o) => `
            <div class="approval-output-item">
              <span class="approval-output-kind">${escapeHtml(o.kind)}</span>
              <span class="approval-output-type">${escapeHtml(o.type)}</span>
              <span class="approval-output-value">${formatNight(o.value)}</span>
              <span class="approval-output-recipient mono">${truncateAddress(o.recipient)}</span>
            </div>`,
            )
            .join('')}
        </div>
      `;
      break;

    case 'CONFIRM_INTENT':
      title.textContent = 'Confirm Intent';
      body.innerHTML = `
        <div class="approval-icon approval-icon-transfer">
          <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/></svg>
        </div>
        <p class="approval-detail-label">Origin</p>
        <p class="approval-detail-value approval-origin">${escapeHtml(req.origin)}</p>
        <p class="approval-detail-label">Intent Details</p>
        <p class="approval-help">Inputs: ${(req.data.inputs || []).length} | Outputs: ${(req.data.outputs || []).length}</p>
        <div class="approval-outputs">
          ${(req.data.outputs || [])
            .map(
              (o) => `
            <div class="approval-output-item">
              <span class="approval-output-kind">${escapeHtml(o.kind)}</span>
              <span class="approval-output-type">${escapeHtml(o.type)}</span>
              <span class="approval-output-value">${formatNight(o.value)}</span>
            </div>`,
            )
            .join('')}
        </div>
      `;
      break;

    case 'CONFIRM_SIGN':
      title.textContent = 'Sign Data';
      body.innerHTML = `
        <div class="approval-icon approval-icon-sign">
          <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M17 3a2.85 2.83 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5Z"/><path d="m15 5 4 4"/></svg>
        </div>
        <p class="approval-detail-label">Origin</p>
        <p class="approval-detail-value approval-origin">${escapeHtml(req.origin)}</p>
        <p class="approval-detail-label">Data to sign</p>
        <p class="approval-detail-value approval-data-preview mono">${escapeHtml(req.data.dataPreview)}</p>
        <p class="approval-help">Length: ${req.data.dataLength} bytes</p>
      `;
      break;

    case 'CONFIRM_BALANCE':
      title.textContent = 'Confirm Balance Transaction';
      var txType = req.data.txInfo ? escapeHtml(req.data.txInfo.type) : 'Unknown';
      var txCircuit = req.data.txInfo && req.data.txInfo.circuit ? escapeHtml(req.data.txInfo.circuit) : null;
      var txDetails = req.data.txInfo ? escapeHtml(req.data.txInfo.details) : 'Raw transaction';
      body.innerHTML = `
        <div class="approval-icon approval-icon-transfer">
          <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16z"/><polyline points="3.27 6.96 12 12.01 20.73 6.96"/><line x1="12" y1="22.08" x2="12" y2="12"/></svg>
        </div>
        <p class="approval-detail-label">Origin</p>
        <p class="approval-detail-value approval-origin">${escapeHtml(req.origin)}</p>
        <p class="approval-detail-label">Action</p>
        <p class="approval-detail-value">Balance transaction (add fees & prepare)</p>
        <p class="approval-detail-label">Transaction Type</p>
        <p class="approval-detail-value approval-type-badge">${txType}</p>
        ${txCircuit ? `<p class="approval-detail-label">Circuit</p><p class="approval-detail-value">${txCircuit}</p>` : ''}
        <p class="approval-detail-label">Details</p>
        <p class="approval-detail-value mono" style="font-size:11px;color:var(--text-dim)">${txDetails}</p>
        <p class="approval-help">Size: ${req.data.txLength} bytes</p>
      `;
      break;

    case 'CONFIRM_SUBMIT':
      title.textContent = 'Confirm Submit Transaction';
      var subTxType = req.data.txInfo ? escapeHtml(req.data.txInfo.type) : 'Unknown';
      var subCircuit = req.data.txInfo && req.data.txInfo.circuit ? escapeHtml(req.data.txInfo.circuit) : null;
      var subDetails = req.data.txInfo ? escapeHtml(req.data.txInfo.details) : 'Raw transaction';
      body.innerHTML = `
        <div class="approval-icon approval-icon-transfer">
          <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="22 12 18 12 15 21 9 3 6 12 2 12"/></svg>
        </div>
        <p class="approval-detail-label">Origin</p>
        <p class="approval-detail-value approval-origin">${escapeHtml(req.origin)}</p>
        <p class="approval-detail-label">Action</p>
        <p class="approval-detail-value">Submit transaction to network</p>
        <p class="approval-detail-label">Transaction Type</p>
        <p class="approval-detail-value approval-type-badge">${subTxType}</p>
        ${subCircuit ? `<p class="approval-detail-label">Circuit</p><p class="approval-detail-value">${subCircuit}</p>` : ''}
        <p class="approval-detail-label">Details</p>
        <p class="approval-detail-value mono" style="font-size:11px;color:var(--text-dim)">${subDetails}</p>
        <p class="approval-help">Size: ${req.data.txLength} bytes. This will submit the transaction to the network.</p>
      `;
      break;

    default:
      title.textContent = 'Unknown Request';
      body.innerHTML = `<p class="approval-help">Unknown request type: ${escapeHtml(req.type)}</p>`;
  }
}

function escapeHtml(str) {
  if (str == null) return '';
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;');
}

async function checkPendingRequests() {
  const res = await sendMessage({ type: 'LIST_PENDING_REQUESTS' });
  if (res.type === 'PENDING_REQUESTS') {
    pendingRequests = res.requests;
    currentApprovalIndex = pendingRequests.length > 0 ? 0 : -1;
    renderApproval();
  }
}

$('#approval-approve-btn').addEventListener('click', async () => {
  const req = getCurrentPending();
  if (!req) return;

  const btn = $('#approval-approve-btn');
  const rejectBtn = $('#approval-reject-btn');
  btn.disabled = true;
  rejectBtn.disabled = true;
  btn.innerHTML = '<span class="spinner"></span> Approving...';
  btn.classList.add('btn-approval-loading');

  const res = await sendMessage({ type: 'APPROVE_PENDING_REQUEST', id: req.id });

  btn.disabled = false;
  rejectBtn.disabled = false;
  btn.textContent = 'Approve';
  btn.classList.remove('btn-approval-loading');

  if (res.type === 'ERROR') {
    return;
  }

  pendingRequests.splice(currentApprovalIndex, 1);
  if (currentApprovalIndex >= pendingRequests.length) {
    currentApprovalIndex = pendingRequests.length - 1;
  }
  renderApproval();
  if (pendingRequests.length === 0) {
    await refreshAll();
  }
});

$('#approval-reject-btn').addEventListener('click', async () => {
  const req = getCurrentPending();
  if (!req) return;

  const btn = $('#approval-reject-btn');
  const approveBtn = $('#approval-approve-btn');
  btn.disabled = true;
  approveBtn.disabled = true;
  btn.textContent = 'Rejecting...';

  await sendMessage({ type: 'REJECT_PENDING_REQUEST', id: req.id });

  btn.disabled = false;
  approveBtn.disabled = false;
  btn.textContent = 'Reject';

  pendingRequests.splice(currentApprovalIndex, 1);
  if (currentApprovalIndex >= pendingRequests.length) {
    currentApprovalIndex = pendingRequests.length - 1;
  }
  renderApproval();
  if (pendingRequests.length === 0) {
    await refreshAll();
  }
});

// --- Permissions Management ---

async function refreshPermissions() {
  const list = $('#dapp-permissions-list');
  const empty = $('#dapp-permissions-empty');
  const err = $('#dapp-permissions-error');
  err.classList.add('hidden');

  const res = await sendMessage({ type: 'LIST_DAPP_PERMISSIONS' });
  if (res.type === 'DAPP_PERMISSIONS') {
    if (res.origins.length === 0) {
      list.innerHTML = '';
      empty.style.display = '';
      return;
    }
    empty.style.display = 'none';
    list.innerHTML = res.origins
      .map(
        (origin) => `
      <div class="dapp-permission-item">
        <span class="dapp-permission-origin">${escapeHtml(origin)}</span>
        <button class="dapp-permission-revoke btn-sm btn-danger" data-origin="${escapeHtml(origin)}">Revoke</button>
      </div>`,
      )
      .join('');

    list.querySelectorAll('.dapp-permission-revoke').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const origin = btn.dataset.origin;
        await sendMessage({ type: 'REVOKE_DAPP_PERMISSION', origin });
        await refreshPermissions();
      });
    });
  } else if (res.type === 'ERROR') {
    err.textContent = res.message;
    err.classList.remove('hidden');
  }
}

async function checkWallet() {
  const res = await sendMessage({ type: 'GET_STATUS' });
  hasWallet = res.type === 'STATUS' && res.connected;
  const importView = $('#view-import');
  const actionBar = $('#action-bar');
  const balanceCard = $('#balance-card');
  const content = $('#content');

  if (!hasWallet) {
    importView.hidden = false;
    actionBar.style.display = 'none';
    balanceCard.style.display = 'none';
    content.style.display = 'none';
    return;
  }

  importView.hidden = true;
  actionBar.style.display = '';
  balanceCard.style.display = '';
  content.style.display = '';

  await checkPendingRequests();
  if (pendingRequests.length === 0) {
    switchTab('send');
    await refreshAll();
  }
}

// --- Tab switching ---
$$('.action-btn').forEach((btn) => {
  btn.addEventListener('click', () => {
    const tabId = btn.dataset.tab;
    switchTab(tabId);
    if (tabId === 'history') refreshHistory();
    if (tabId === 'receive') refreshAddress();
    if (tabId === 'settings') {
      $('#export-display').classList.add('hidden');
      $('#export-error').classList.add('hidden');
      $('#dust-result').classList.add('hidden');
      $('#dust-status').textContent = '';
      refreshPermissions();
    }
  });
});

// --- Refresh button ---
$('#refresh-btn').addEventListener('click', refreshAll);

// --- Copy address (balance card) ---
$('#copy-address-btn').addEventListener('click', async () => {
  const res = await sendMessage({ type: 'GET_ADDRESS' });
  if (res.type !== 'ADDRESS') return;
  try {
    await navigator.clipboard.writeText(res.unshielded);
    const btn = $('#copy-address-btn');
    btn.innerHTML = '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="#aaa" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12"/></svg>';
    setTimeout(() => {
      btn.innerHTML = '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="9" y="9" width="13" height="13" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/></svg>';
    }, 1500);
  } catch {}
});

// --- Import ---
$('#import-btn').addEventListener('click', async () => {
  const input = $('#import-input').value.trim();
  const err = $('#import-error');
  err.classList.add('hidden');

  if (!input) {
    err.textContent = 'Please enter a mnemonic or hex seed.';
    err.classList.remove('hidden');
    return;
  }

  const btn = $('#import-btn');
  btn.disabled = true;
  btn.innerHTML = '<span class="spinner"></span> Importing...';

  const res = await sendMessage({ type: 'IMPORT_SEED', seed: input });
  btn.disabled = false;
  btn.textContent = 'Import';

  if (res.type === 'SEED_IMPORTED') {
    await checkWallet();
  } else if (res.type === 'ERROR') {
    err.textContent = res.message;
    err.classList.remove('hidden');
  }
});

$('#import-dev-btn').addEventListener('click', async () => {
  const err = $('#import-error');
  err.classList.add('hidden');

  const btn = $('#import-dev-btn');
  btn.disabled = true;
  btn.textContent = 'Loading...';

  const res = await sendMessage({
    type: 'IMPORT_SEED',
    seed: '0000000000000000000000000000000000000000000000000000000000000001',
  });

  btn.disabled = false;
  btn.textContent = 'Use dev seed (pre-funded)';

  if (res.type === 'SEED_IMPORTED') {
    await checkWallet();
  } else if (res.type === 'ERROR') {
    err.textContent = res.message;
    err.classList.remove('hidden');
  }
});

// --- Import from hex seed ---
$('#seed-import-btn').addEventListener('click', async () => {
  const input = $('#seed-input').value.trim();
  const err = $('#seed-import-error');
  err.classList.add('hidden');

  if (!input) {
    err.textContent = 'Please enter a 64-character hex seed.';
    err.classList.remove('hidden');
    return;
  }

  if (!/^[0-9a-fA-F]{64}$/.test(input)) {
    err.textContent = 'Invalid hex seed — must be exactly 64 hex characters (0-9, a-f).';
    err.classList.remove('hidden');
    return;
  }

  const btn = $('#seed-import-btn');
  btn.disabled = true;
  btn.innerHTML = '<span class="spinner"></span> Importing...';

  const res = await sendMessage({ type: 'IMPORT_SEED', seed: input });

  btn.disabled = false;
  btn.textContent = 'Import from seed';

  if (res.type === 'SEED_IMPORTED') {
    await checkWallet();
  } else if (res.type === 'ERROR') {
    err.textContent = res.message;
    err.classList.remove('hidden');
  }
});

// --- Send ---
$('#send-btn').addEventListener('click', async () => {
  const address = $('#send-address').value.trim();
  const amountStr = $('#send-amount').value.trim();
  const status = $('#send-status');
  const result = $('#send-result');
  result.classList.add('hidden');
  status.textContent = '';

  if (!address || !amountStr) {
    status.textContent = 'Fill in both fields.';
    return;
  }

  let amount;
  try {
    amount = parseNight(amountStr);
    if (amount <= 0n) throw new Error();
  } catch {
    status.textContent = 'Invalid amount.';
    return;
  }

  const btn = $('#send-btn');
  btn.disabled = true;
  btn.innerHTML = '<span class="spinner"></span> Sending...';
  status.textContent = '';

  const res = await sendMessage({ type: 'SEND_NIGHT', to: address, amount: amount.toString() });

  btn.disabled = false;
  btn.textContent = 'Send';
  status.textContent = '';

  if (res.type === 'TX_RESULT') {
    result.textContent = `Tx sent: ${res.txHash}`;
    result.className = 'result-text success-text';
    result.classList.remove('hidden');
    setTimeout(() => refreshAll(), 2000);
  } else if (res.type === 'ERROR') {
    status.textContent = res.message;
  }
});

// --- Receive / Copy ---
$('#copy-receive-btn').addEventListener('click', async () => {
  const addr = $('#receive-address').textContent;
  if (!addr) return;
  try {
    await navigator.clipboard.writeText(addr);
    $('#copy-confirm').classList.remove('hidden');
    setTimeout(() => $('#copy-confirm').classList.add('hidden'), 2000);
  } catch {
    const range = document.createRange();
    range.selectNodeContents($('#receive-address'));
    const sel = window.getSelection();
    sel.removeAllRanges();
    sel.addRange(range);
  }
});

// --- Settings: Export ---
$('#export-btn').addEventListener('click', async () => {
  const display = $('#export-display');
  const err = $('#export-error');
  display.classList.add('hidden');
  err.classList.add('hidden');

  const res = await sendMessage({ type: 'EXPORT_SEED' });
  if (res.type === 'SEED_EXPORTED') {
    display.textContent = res.mnemonic;
    display.classList.remove('hidden');
  } else if (res.type === 'ERROR') {
    err.textContent = res.message;
    err.classList.remove('hidden');
  }
});

// --- Settings: Re-import ---
$('#reimport-btn').addEventListener('click', async () => {
  const input = $('#reimport-input').value.trim();
  const err = $('#reimport-error');
  err.classList.add('hidden');

  if (!input) {
    err.textContent = 'Please enter a mnemonic or hex seed.';
    err.classList.remove('hidden');
    return;
  }

  if (!confirm('This will replace your current wallet. Make sure you have backed up your seed.')) {
    return;
  }

  const btn = $('#reimport-btn');
  btn.disabled = true;
  btn.innerHTML = '<span class="spinner"></span> Importing...';

  const res = await sendMessage({ type: 'IMPORT_SEED', seed: input });

  btn.disabled = false;
  btn.textContent = 'Import & replace';

  if (res.type === 'SEED_IMPORTED') {
    await checkWallet();
  } else if (res.type === 'ERROR') {
    err.textContent = res.message;
    err.classList.remove('hidden');
  }
});

// --- Settings: Reset ---
$('#reset-btn').addEventListener('click', async () => {
  if (
    !confirm(
      'Are you sure? This will permanently delete your wallet data. Make sure you have backed up your seed phrase.',
    )
  ) {
    return;
  }
  if (!confirm('Really? This cannot be undone.')) return;

  const btn = $('#reset-btn');
  btn.disabled = true;
  btn.textContent = 'Resetting...';

  await sendMessage({ type: 'RESET_WALLET' });

  btn.disabled = false;
  btn.textContent = 'Clear wallet & reset';
  await checkWallet();
});

// --- Settings: DUST Generation ---
$('#dust-btn').addEventListener('click', async () => {
  const btn = $('#dust-btn');
  const status = $('#dust-status');
  const result = $('#dust-result');
  result.classList.add('hidden');
  btn.disabled = true;
  btn.innerHTML = '<span class="spinner"></span> Generating DUST...';

  const res = await sendMessage({ type: 'GENERATE_DUST' });
  btn.disabled = false;
  btn.textContent = 'Generate DUST';

  if (res.type === 'DUST_GENERATED') {
    result.textContent = `DUST balance: ${BigInt(res.dustBalance).toLocaleString()}`;
    result.className = 'result-text success-text';
    result.classList.remove('hidden');
    refreshAll();
  } else if (res.type === 'ERROR') {
    status.textContent = res.message;
  }
});

// --- Init ---
checkWallet();
