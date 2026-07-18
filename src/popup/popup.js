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
let historyPollTimer = null;
let historyPrevTxCount = 0;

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
    const signerIdEl = $('#receive-signer-id');
    if (signerIdEl) {
      signerIdEl.textContent = res.signerId || 'unknown';
    }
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
  await Promise.all([refreshBalance(), refreshAddress(), refreshStatus(), refreshVaults()]);
  await setLoading(false);
}

async function refreshSyncProgress() {
  const el = $('#sync-progress');
  const fill = $('#sync-progress-fill');
  const text = $('#sync-progress-text');

  const res = await sendMessage({ type: 'GET_SYNC_PROGRESS' });
  if (res.type !== 'SYNC_PROGRESS' || !res.progress) {
    el.classList.add('hidden');
    return;
  }

  const p = res.progress;
  if (p.complete || p.totalBlocks === 0) {
    el.classList.add('hidden');
    return;
  }

  el.classList.remove('hidden');
  const scanned = p.totalBlocks - p.scannedUpTo;
  const pct = Math.min(100, Math.round((scanned / p.totalBlocks) * 100));
  fill.style.width = pct + '%';
  text.textContent = `${scanned.toLocaleString()} / ${p.totalBlocks.toLocaleString()} blocks (${p.txCount} txs found)`;
}

async function refreshHistory() {
  if (historyPollTimer) {
    clearInterval(historyPollTimer);
    historyPollTimer = null;
  }

  const list = $('#history-list');
  const err = $('#history-error');
  err.classList.add('hidden');
  list.innerHTML = '<p class="help-text">Loading…</p>';

  await refreshSyncProgress();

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

  if (!historyPollTimer) {
    historyPollTimer = setInterval(async () => {
      const stillOnHistory = !$('#view-history').classList.contains('hidden');
      if (!stillOnHistory) {
        clearInterval(historyPollTimer);
        historyPollTimer = null;
        return;
      }
      if (historyPrevTxCount === 0) {
        const init = await sendMessage({ type: 'GET_SYNC_PROGRESS' });
        if (init.type === 'SYNC_PROGRESS' && init.progress) {
          historyPrevTxCount = init.progress.txCount;
        }
      }
      const syncRes = await sendMessage({ type: 'GET_SYNC_PROGRESS' });
      if (syncRes.type === 'SYNC_PROGRESS' && syncRes.progress) {
        await refreshSyncProgress();
        if (syncRes.progress.txCount !== historyPrevTxCount) {
          historyPrevTxCount = syncRes.progress.txCount;
          await refreshHistory();
          return;
        }
        if (syncRes.progress.complete) {
          clearInterval(historyPollTimer);
          historyPollTimer = null;
        }
      }
    }, 3000);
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
    await Promise.all([refreshAll(), loadAccounts()]);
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

// --- Generate new wallet ---
$('#generate-btn').addEventListener('click', async () => {
  const btn = $('#generate-btn');
  const err = $('#import-error');
  err.classList.add('hidden');
  btn.disabled = true;
  btn.innerHTML = '<span class="spinner"></span> Generating...';

  const res = await sendMessage({ type: 'GENERATE_WALLET' });

  btn.disabled = false;
  btn.textContent = 'Generate new wallet';

  if (res.type === 'WALLET_GENERATED') {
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
  status.textContent = 'Syncing & preparing transaction...';

  console.log('[Popup] SEND_NIGHT: sending', amount.toString(), 'to', address.slice(0, 20) + '...');

  const timeout = setTimeout(() => {
    status.textContent = 'Still waiting... check service worker logs (chrome://extensions)';
    status.style.color = '#999';
  }, 15000);

  const res = await sendMessage({ type: 'SEND_NIGHT', to: address, amount: amount.toString() });
  clearTimeout(timeout);

  btn.disabled = false;
  btn.textContent = 'Send';
  status.textContent = '';
  status.style.color = '';

  if (res.type === 'TX_RESULT') {
    console.log('[Popup] SEND_NIGHT: success', res.txHash);
    result.textContent = `Tx sent: ${res.txHash}`;
    result.className = 'result-text success-text';
    result.classList.remove('hidden');
    setTimeout(() => refreshAll(), 2000);
  } else if (res.type === 'ERROR') {
    console.error('[Popup] SEND_NIGHT failed:', res.message);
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

const copySignerIdBtn = $('#copy-signer-id-btn');
if (copySignerIdBtn) {
  copySignerIdBtn.addEventListener('click', async () => {
    const id = $('#receive-signer-id').textContent;
    if (!id || id === 'unknown') return;
    try {
      await navigator.clipboard.writeText(id);
      const confirm = $('#copy-signer-id-confirm');
      confirm.classList.remove('hidden');
      setTimeout(() => confirm.classList.add('hidden'), 2000);
    } catch (err) {
      console.error('Failed to copy signer ID:', err);
    }
  });
}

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

// --- Network Configuration ---

const NETWORK_PRESETS = {
  undeployed: {
    indexer: 'http://localhost:8088/api/v3/graphql',
    indexerWS: 'ws://localhost:8088/api/v3/graphql/ws',
    node: 'http://localhost:9944',
    proofServer: 'http://127.0.0.1:6300',
    networkId: 'undeployed',
  },
  preview: {
    indexer: 'https://indexer.preview.midnight.network/api/v4/graphql',
    indexerWS: 'wss://indexer.preview.midnight.network/api/v4/graphql/ws',
    node: 'wss://rpc.preview.midnight.network',
    proofServer: 'https://api-preview.1am.xyz',
    networkId: 'preview',
  },
  preprod: {
    indexer: 'https://indexer.preprod.midnight.network/api/v4/graphql',
    indexerWS: 'wss://indexer.preprod.midnight.network/api/v4/graphql/ws',
    node: 'https://rpc.preprod.midnight.network',
    proofServer: 'https://api-preprod.1am.xyz',
    networkId: 'preprod',
  },
  mainnet: {
    indexer: 'https://indexer.mainnet.midnight.network/api/v4/graphql',
    indexerWS: 'wss://indexer.mainnet.midnight.network/api/v4/graphql/ws',
    node: 'https://rpc.mainnet.midnight.network',
    proofServer: 'https://api.1am.xyz',
    networkId: 'mainnet',
  },
};

async function loadNetworkConfig() {
  const res = await sendMessage({ type: 'GET_NETWORK_CONFIG' });
  if (res.type === 'NETWORK_CONFIG') {
    const preset = res.config.networkId;
    if (NETWORK_PRESETS[preset]) {
      $('#net-preset').value = preset;
    }
    $('#net-config-status').textContent = '';
  }
}

$('#net-config-save-btn').addEventListener('click', async () => {
  const presetId = $('#net-preset').value;
  const config = NETWORK_PRESETS[presetId];
  if (!config) return;

  const btn = $('#net-config-save-btn');
  btn.disabled = true;
  btn.innerHTML = '<span class="spinner"></span> Applying...';

  const res = await sendMessage({ type: 'UPDATE_CONFIG', config });
  btn.disabled = false;
  btn.textContent = 'Apply network';

  if (res.type === 'CONFIG_UPDATED') {
    $('#net-config-status').textContent = `Switched to ${presetId}. Wallet re-imported.`;
    $('#net-config-status').style.color = '';
  } else {
    $('#net-config-status').textContent = res.message || 'Failed to apply config.';
  }
});

// --- Account Management ---

async function loadAccounts() {
  const res = await sendMessage({ type: 'LIST_ACCOUNTS' });
  if (res.type === 'ACCOUNTS_LIST') {
    renderAccountSelector(res.accounts, res.activeIndex);
    renderAccountsList(res.accounts, res.activeIndex);
  }
}

function renderAccountSelector(accounts, activeIndex) {
  const sel = $('#account-selector');
  const dd = $('#account-dropdown');

  if (accounts.length <= 1) {
    sel.classList.add('hidden');
    return;
  }

  sel.classList.remove('hidden');
  dd.innerHTML = accounts
    .map(
      (a) =>
        `<option value="${a.index}" ${a.index === activeIndex ? 'selected' : ''}>${escapeHtml(a.name)}</option>`,
    )
    .join('');
}

function renderAccountsList(accounts, activeIndex) {
  const list = $('#accounts-list');
  const empty = $('#accounts-empty');
  const err = $('#accounts-error');
  err.classList.add('hidden');

  if (accounts.length === 0) {
    list.innerHTML = '';
    empty.classList.remove('hidden');
    return;
  }

  empty.classList.add('hidden');
  list.innerHTML = accounts
    .map(
      (a) => `
    <div class="account-item ${a.index === activeIndex ? 'account-item-active' : ''}">
      <div class="account-item-info">
        <span class="account-item-name">${escapeHtml(a.name)}</span>
        <span class="account-item-index">#${a.index} ${a.index === activeIndex ? '(active)' : ''}</span>
      </div>
      <div class="account-item-actions">
        ${a.index === activeIndex ? '' : `<button class="account-switch-btn btn-sm btn-secondary" data-index="${a.index}">Switch</button>`}
        ${accounts.length > 1 ? `<button class="account-rename-btn btn-sm btn-secondary" data-index="${a.index}" data-name="${escapeHtml(a.name)}">Rename</button>` : ''}
        ${accounts.length > 1 && a.index !== activeIndex ? `<button class="account-remove-btn btn-sm btn-danger" data-index="${a.index}" data-name="${escapeHtml(a.name)}">Remove</button>` : ''}
      </div>
    </div>`,
    )
    .join('');

  list.querySelectorAll('.account-switch-btn').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const index = parseInt(btn.dataset.index);
      const switchRes = await sendMessage({ type: 'SWITCH_ACCOUNT', index });
      if (switchRes.type === 'ACCOUNT_SWITCHED') {
        await refreshAll();
        await loadAccounts();
        await refreshHistory();
      } else if (switchRes.type === 'ERROR') {
        err.textContent = switchRes.message;
        err.classList.remove('hidden');
      }
    });
  });

  list.querySelectorAll('.account-rename-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      const index = parseInt(btn.dataset.index);
      const currentName = btn.dataset.name;
      const newName = prompt('Rename account:', currentName);
      if (newName && newName.trim() && newName.trim() !== currentName) {
        sendMessage({ type: 'RENAME_ACCOUNT', index, name: newName.trim() }).then((r) => {
          if (r.type === 'ACCOUNT_RENAMED') loadAccounts();
          else if (r.type === 'ERROR') { err.textContent = r.message; err.classList.remove('hidden'); }
        });
      }
    });
  });

  list.querySelectorAll('.account-remove-btn').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const index = parseInt(btn.dataset.index);
      const acctName = btn.dataset.name;
      if (!confirm(`Remove account "${acctName}"?`)) return;
      const removeRes = await sendMessage({ type: 'REMOVE_ACCOUNT', index });
      if (removeRes.type === 'ACCOUNT_REMOVED') {
        await refreshAll();
        await loadAccounts();
      } else if (removeRes.type === 'ERROR') {
        err.textContent = removeRes.message;
        err.classList.remove('hidden');
      }
    });
  });
}

// Account dropdown switch
$('#account-dropdown').addEventListener('change', async (e) => {
  const index = parseInt(e.target.value);
  const res = await sendMessage({ type: 'SWITCH_ACCOUNT', index });
  if (res.type === 'ACCOUNT_SWITCHED') {
    await refreshAll();
    await loadAccounts();
    await refreshHistory();
  }
});

// --- Account Creation Modal ---

function resetAccountModal() {
  $('#account-modal').classList.add('hidden');
  $('#account-derive-form').classList.add('hidden');
  $('#account-import-form').classList.add('hidden');
  $('#account-modal-error').classList.add('hidden');
  $('#modal-account-name').value = '';
  $('#modal-import-input').value = '';
}

$('#account-add-btn').addEventListener('click', () => {
  resetAccountModal();
  $('#account-modal').classList.remove('hidden');
});

$('#account-modal-close').addEventListener('click', resetAccountModal);

$('#account-modal').addEventListener('click', (e) => {
  if (e.target === e.currentTarget) resetAccountModal();
});

// Option clicks
document.querySelectorAll('.modal-option').forEach((opt) => {
  opt.addEventListener('click', () => {
    const action = opt.dataset.action;
    $('#account-modal-error').classList.add('hidden');

    if (action === 'derive') {
      $('#account-derive-form').classList.remove('hidden');
      $('#account-import-form').classList.add('hidden');
      $('#modal-account-name').focus();
    } else if (action === 'import') {
      $('#account-import-form').classList.remove('hidden');
      $('#account-derive-form').classList.add('hidden');
      $('#modal-import-input').focus();
    } else if (action === 'generate') {
      if (!confirm('This will replace your current wallet. Make sure you have backed up your seed.')) return;
      const btn = opt.querySelector('.modal-option-title');
      const orig = btn.textContent;
      btn.textContent = 'Generating...';
      sendMessage({ type: 'GENERATE_WALLET' }).then((res) => {
        btn.textContent = orig;
        resetAccountModal();
        if (res.type === 'WALLET_GENERATED') {
          loadAccounts();
          refreshAll();
        } else {
          $('#account-modal-error').textContent = res.message || 'Failed to generate wallet';
          $('#account-modal-error').classList.remove('hidden');
        }
      });
    } else if (action === 'dev') {
      if (!confirm('This will replace your current wallet. Make sure you have backed up your seed.')) return;
      const btn = opt.querySelector('.modal-option-title');
      const orig = btn.textContent;
      btn.textContent = 'Loading...';
      sendMessage({
        type: 'IMPORT_SEED',
        seed: '0000000000000000000000000000000000000000000000000000000000000001',
      }).then((res) => {
        btn.textContent = orig;
        resetAccountModal();
        if (res.type === 'SEED_IMPORTED') {
          loadAccounts();
          refreshAll();
          checkWallet();
        } else {
          $('#account-modal-error').textContent = res.message || 'Failed to import dev seed';
          $('#account-modal-error').classList.remove('hidden');
        }
      });
    }
  });
});

// Derive form submit
$('#modal-derive-btn').addEventListener('click', async () => {
  const name = $('#modal-account-name').value.trim() || undefined;
  const err = $('#account-modal-error');
  err.classList.add('hidden');

  const btn = $('#modal-derive-btn');
  btn.disabled = true;
  btn.innerHTML = '<span class="spinner"></span> Creating...';

  const res = await sendMessage({ type: 'CREATE_ACCOUNT', name });

  btn.disabled = false;
  btn.textContent = 'Create account';

  if (res.type === 'ACCOUNT_CREATED') {
    resetAccountModal();
    await loadAccounts();
  } else {
    err.textContent = res.message || 'Failed to create account';
    err.classList.remove('hidden');
  }
});

// Import form submit
$('#modal-import-btn').addEventListener('click', async () => {
  const input = $('#modal-import-input').value.trim();
  const err = $('#account-modal-error');
  err.classList.add('hidden');

  if (!input) {
    err.textContent = 'Please enter a mnemonic or hex seed.';
    err.classList.remove('hidden');
    return;
  }

  if (!confirm('This will replace your current wallet. Make sure you have backed up your seed.')) return;

  const btn = $('#modal-import-btn');
  btn.disabled = true;
  btn.innerHTML = '<span class="spinner"></span> Importing...';

  const res = await sendMessage({ type: 'IMPORT_SEED', seed: input });

  btn.disabled = false;
  btn.textContent = 'Import & replace';

  if (res.type === 'SEED_IMPORTED') {
    resetAccountModal();
    await loadAccounts();
    await refreshAll();
    await checkWallet();
  } else {
    err.textContent = res.message || 'Failed to import seed';
    err.classList.remove('hidden');
  }
});

const origSwitchTab = switchTab;
switchTab = function (tabId) {
  origSwitchTab(tabId);
  if (tabId === 'settings') {
    loadNetworkConfig();
    loadAccounts();
  }
  if (tabId === 'vault') refreshVaults();
};

// --- Vault ---

async function refreshVaults() {
  const list = $('#vault-list');
  const empty = $('#vault-empty');
  const err = $('#vault-error');
  err.classList.add('hidden');

  list.innerHTML = '<p class="help-text" style="text-align:center">Loading multi-sig wallets…</p>';

  const res = await sendMessage({ type: 'VAULT_LIST' });
  if (res.type === 'ERROR') {
    err.textContent = res.message;
    err.classList.remove('hidden');
    list.innerHTML = '';
    return;
  }
  if (res.type !== 'VAULT_LIST_RESULT') {
    list.innerHTML = '';
    return;
  }

  if (res.vaults.length === 0) {
    list.innerHTML = '';
    empty.style.display = '';
    return;
  }

  empty.style.display = 'none';
  list.innerHTML = res.vaults.map(v => `
    <div class="vault-item" data-address="${escapeHtml(v.contractAddress)}">
      <div class="vault-item-header">
        <span class="vault-item-name">${escapeHtml(v.name)}</span>
        <span class="vault-item-status">${v.threshold} of ${v.signers.length}</span>
      </div>
      <div class="vault-item-address">${truncateAddress(v.contractAddress)}</div>
      <div class="vault-item-meta">
        <span>Signers: ${v.signers.length}</span>
        <span>Threshold: ${v.threshold}</span>
      </div>
      <div class="vault-item-actions">
        <button class="vault-deposit-btn btn-sm btn-secondary">Deposit</button>
        <button class="vault-propose-btn btn-sm btn-secondary">Propose</button>
        <button class="vault-add-signer-btn btn-sm btn-secondary">Add Signer</button>
        <button class="vault-approve-btn btn-sm btn-secondary">Approve</button>
        <button class="vault-execute-btn btn-sm btn-secondary">Execute</button>
        <button class="vault-state-btn btn-sm btn-secondary">State</button>
        <button class="vault-remove-btn btn-sm btn-warning">Remove</button>
      </div>
    </div>
  `).join('');

  list.querySelectorAll('.vault-deposit-btn').forEach(btn => {
    btn.addEventListener('click', () => openVaultDeposit(btn.closest('.vault-item').dataset.address));
  });
  list.querySelectorAll('.vault-propose-btn').forEach(btn => {
    btn.addEventListener('click', () => openVaultPropose(btn.closest('.vault-item').dataset.address));
  });
  list.querySelectorAll('.vault-add-signer-btn').forEach(btn => {
    btn.addEventListener('click', () => openVaultAddSigner(btn.closest('.vault-item').dataset.address));
  });
  list.querySelectorAll('.vault-approve-btn').forEach(btn => {
    btn.addEventListener('click', () => openVaultApprove(btn.closest('.vault-item').dataset.address));
  });
  list.querySelectorAll('.vault-execute-btn').forEach(btn => {
    btn.addEventListener('click', () => openVaultExecute(btn.closest('.vault-item').dataset.address));
  });
  list.querySelectorAll('.vault-state-btn').forEach(btn => {
    btn.addEventListener('click', () => showVaultState(btn.closest('.vault-item').dataset.address));
  });
  list.querySelectorAll('.vault-remove-btn').forEach(btn => {
    btn.addEventListener('click', () => removeVault(btn.closest('.vault-item').dataset.address));
  });
}

// --- Vault Deploy ---
$('#vault-deploy-btn').addEventListener('click', async () => {
  const name = $('#vault-deploy-name').value.trim();
  const threshold = parseInt($('#vault-deploy-threshold').value);
  const status = $('#vault-deploy-status');

  if (!name) { status.textContent = 'Enter a multi-sig name.'; return; }
  if (isNaN(threshold) || threshold < 1) { status.textContent = 'Threshold must be >= 1.'; return; }

  const btn = $('#vault-deploy-btn');
  btn.disabled = true;
  btn.innerHTML = '<span class="spinner"></span> Deploying...';
  status.textContent = '';

  const res = await sendMessage({ type: 'VAULT_DEPLOY', threshold, signerIdHex: '', name });
  btn.disabled = false;
  btn.textContent = 'Deploy Multi-sig';

  if (res.type === 'VAULT_DEPLOYED') {
    status.textContent = `Deployed at ${truncateAddress(res.contractAddress)}`;
    status.className = 'status-text success-text';
    status.classList.remove('hidden');
    await refreshVaults();
  } else if (res.type === 'ERROR') {
    status.textContent = res.message;
    status.className = 'status-text error-text';
    status.classList.remove('hidden');
  }
});

// --- Vault Join ---
$('#vault-join-btn').addEventListener('click', async () => {
  const address = $('#vault-join-address').value.trim();
  const name = $('#vault-join-name').value.trim() || address.slice(0, 16) + '...';
  const status = $('#vault-join-status');

  if (!address) { status.textContent = 'Enter a contract address.'; return; }

  const btn = $('#vault-join-btn');
  btn.disabled = true;
  btn.innerHTML = '<span class="spinner"></span> Joining...';
  status.textContent = '';

  const res = await sendMessage({ type: 'VAULT_JOIN', contractAddress: address, signerIdHex: '', name });
  btn.disabled = false;
  btn.textContent = 'Join Multi-sig';

  if (res.type === 'VAULT_JOINED') {
    status.textContent = 'Joined multi-sig';
    status.className = 'status-text success-text';
    status.classList.remove('hidden');
    await refreshVaults();
  } else if (res.type === 'ERROR') {
    status.textContent = res.message;
    status.className = 'status-text error-text';
    status.classList.remove('hidden');
  }
});

// --- Vault Action Modals ---

function openVaultModal(title, bodyHTML, submitBtnId, onSubmit) {
  const existing = document.querySelector('.vault-modal-overlay');
  if (existing) existing.remove();

  const overlay = document.createElement('div');
  overlay.className = 'modal-overlay vault-modal-overlay';
  overlay.innerHTML = `
    <div class="modal-card">
      <div class="modal-header">
        <h3>${escapeHtml(title)}</h3>
        <button class="vault-modal-close modal-close">&times;</button>
      </div>
      <div class="vault-modal-body">
        ${bodyHTML}
      </div>
    </div>
  `;

  overlay.querySelector('.vault-modal-close').addEventListener('click', () => overlay.remove());
  overlay.addEventListener('click', e => { if (e.target === overlay) overlay.remove(); });

  document.body.appendChild(overlay);

  // Wire the submit button AFTER the overlay is in the DOM
  const submitBtn = document.getElementById(submitBtnId);
  if (submitBtn) {
    submitBtn.addEventListener('click', onSubmit);
  }
}

function openVaultAddSigner(address) {
  openVaultModal('Add Signer',
    `<div class="vault-modal-address">${escapeHtml(address)}</div>
    <div class="input-group">
      <label for="vault-add-signer-id">New Signer ID (64-character hex)</label>
      <input id="vault-add-signer-id" type="text" placeholder="c79a3024...">
    </div>
    <p id="vault-add-signer-error" class="error-text hidden" style="margin-bottom:8px"></p>
    <button id="vault-add-signer-submit-btn" class="btn-primary" style="width:100%">Add Signer</button>`,
    'vault-add-signer-submit-btn',
    async () => {
      const signerIdHex = $('#vault-add-signer-id').value.trim();
      const errorEl = $('#vault-add-signer-error');
      errorEl.classList.add('hidden');

      if (!/^[0-9a-fA-F]{64}$/.test(signerIdHex)) {
        errorEl.textContent = 'Signer ID must be a 64-character hex string.';
        errorEl.classList.remove('hidden');
        return;
      }

      const submitBtn = $('#vault-add-signer-submit-btn');
      submitBtn.disabled = true;
      submitBtn.innerHTML = '<span class="spinner"></span> Submitting...';

      try {
        const res = await sendMessage({
          type: 'VAULT_ADD_SIGNER',
          contractAddress: address,
          newSignerIdHex: signerIdHex,
        });

        if (res.type === 'ERROR') {
          throw new Error(res.message);
        }

        // Close modal and refresh vaults
        document.querySelector('.vault-modal-overlay').remove();
        await refreshVaults();
        alert(`Add Signer transaction submitted! Tx: ${res.txHash}`);
      } catch (err) {
        errorEl.textContent = err.message ?? String(err);
        errorEl.classList.remove('hidden');
        submitBtn.disabled = false;
        submitBtn.innerHTML = 'Add Signer';
      }
    }
  );
}

function openVaultDeposit(address) {
  openVaultModal('Deposit tNIGHT',
    `<div class="vault-modal-address">${escapeHtml(address)}</div>
    <p class="help-text" style="margin-bottom:12px;text-align:center">Fund the multi-sig vault on-chain with native tNIGHT tokens.</p>
    <div class="input-group">
      <label for="vault-deposit-amount">Amount (tNIGHT)</label>
      <input id="vault-deposit-amount" type="text" inputmode="decimal" placeholder="0.00">
    </div>
    <button id="vault-deposit-submit" class="btn-primary">Submit Deposit</button>
    <p id="vault-deposit-status" class="status-text"></p>`,
    'vault-deposit-submit',
    async () => {
      const amountStr = document.getElementById('vault-deposit-amount').value.trim();
      const status = document.getElementById('vault-deposit-status');

      let amount;
      try { amount = parseNight(amountStr || '0'); } catch { status.textContent = 'Invalid amount.'; return; }

      if (amount <= 0n) { status.textContent = 'Amount must be greater than zero.'; return; }

      const btn = document.getElementById('vault-deposit-submit');
      btn.disabled = true;
      btn.innerHTML = '<span class="spinner"></span> Depositing...';
      status.textContent = '';

      let res;
      try {
        res = await sendMessage({ type: 'VAULT_DEPOSIT', contractAddress: address, value: amount.toString() });
      } catch (err) {
        btn.disabled = false;
        btn.textContent = 'Submit Deposit';
        status.textContent = 'Message error: ' + String(err);
        status.className = 'status-text error-text';
        return;
      }

      btn.disabled = false;
      btn.textContent = 'Submit Deposit';

      if (!res || !res.type) {
        status.textContent = 'No response from background. Check extension logs.';
        status.className = 'status-text error-text';
      } else if (res.type === 'VAULT_TX_SUBMITTED') {
        status.textContent = `✓ Deposit transaction submitted! Tx: ${res.txHash.slice(0, 20)}…`;
        status.className = 'status-text success-text';
        status.removeAttribute('hidden');
      } else if (res.type === 'ERROR') {
        status.textContent = res.message;
        status.className = 'status-text error-text';
        status.removeAttribute('hidden');
      }
    }
  );
}

function openVaultPropose(address) {
  openVaultModal('Propose Transaction',
    `<div class="vault-modal-address">${escapeHtml(address)}</div>
    <div class="input-group">
      <label for="vault-propose-dest">Destination address</label>
      <input id="vault-propose-dest" type="text" placeholder="0x...">
    </div>
    <div class="input-group">
      <label for="vault-propose-value">Value (tNIGHT)</label>
      <input id="vault-propose-value" type="text" inputmode="decimal" placeholder="0.00">
    </div>
    <div class="input-group">
      <label for="vault-propose-calldata">Calldata (hex, optional)</label>
      <input id="vault-propose-calldata" type="text" placeholder="0x">
    </div>
    <button id="vault-propose-submit" class="btn-primary">Submit Proposal</button>
    <p id="vault-propose-status" class="status-text"></p>`,
    'vault-propose-submit',
    async () => {
      const dest = document.getElementById('vault-propose-dest').value.trim();
      const valueStr = document.getElementById('vault-propose-value').value.trim();
      const calldata = document.getElementById('vault-propose-calldata').value.trim();
      const status = document.getElementById('vault-propose-status');

      if (!dest) { status.textContent = 'Enter destination address.'; return; }

      let value;
      try { value = parseNight(valueStr || '0'); } catch { status.textContent = 'Invalid value.'; return; }

      const btn = document.getElementById('vault-propose-submit');
      btn.disabled = true;
      btn.innerHTML = '<span class="spinner"></span> Proposing...';
      status.textContent = '';

      let res;
      try {
        res = await sendMessage({ type: 'VAULT_PROPOSE', contractAddress: address, destination: dest, value: value.toString(), calldata });
      } catch (err) {
        btn.disabled = false;
        btn.textContent = 'Submit Proposal';
        status.textContent = 'Message error: ' + String(err);
        status.className = 'status-text error-text';
        return;
      }

      btn.disabled = false;
      btn.textContent = 'Submit Proposal';

      if (!res || !res.type) {
        status.textContent = 'No response from background. Check extension logs.';
        status.className = 'status-text error-text';
      } else if (res.type === 'VAULT_TX_SUBMITTED') {
        status.textContent = `✓ Proposal submitted! Tx: ${res.txHash.slice(0, 20)}…`;
        status.className = 'status-text success-text';
        status.removeAttribute('hidden');
      } else if (res.type === 'ERROR') {
        status.textContent = res.message;
        status.className = 'status-text error-text';
        status.removeAttribute('hidden');
      }
    }
  );
}

function openVaultApprove(address) {
  openVaultModal('Approve Proposal',
    `<div class="vault-modal-address">${escapeHtml(address)}</div>
    <div class="input-group">
      <label for="vault-approve-nonce">Proposal nonce</label>
      <input id="vault-approve-nonce" type="text" inputmode="numeric" placeholder="0">
    </div>
    <button id="vault-approve-submit" class="btn-primary">Approve</button>
    <p id="vault-approve-status" class="status-text"></p>`,
    'vault-approve-submit',
    async () => {
      const nonce = document.getElementById('vault-approve-nonce').value.trim();
      const status = document.getElementById('vault-approve-status');
      if (!nonce) { status.textContent = 'Enter proposal nonce.'; return; }

      const btn = document.getElementById('vault-approve-submit');
      btn.disabled = true;
      btn.innerHTML = '<span class="spinner"></span> Approving...';
      status.textContent = '';

      let res;
      try {
        res = await sendMessage({ type: 'VAULT_APPROVE', contractAddress: address, nonce });
      } catch (err) {
        btn.disabled = false;
        btn.textContent = 'Approve';
        status.textContent = 'Message error: ' + String(err);
        status.className = 'status-text error-text';
        return;
      }

      btn.disabled = false;
      btn.textContent = 'Approve';

      if (!res || !res.type) {
        status.textContent = 'No response from background. Check extension logs.';
        status.className = 'status-text error-text';
      } else if (res.type === 'VAULT_TX_SUBMITTED') {
        status.textContent = `✓ Approved! Tx: ${res.txHash.slice(0, 20)}…`;
        status.className = 'status-text success-text';
        status.removeAttribute('hidden');
      } else if (res.type === 'ERROR') {
        status.textContent = res.message;
        status.className = 'status-text error-text';
        status.removeAttribute('hidden');
      }
    }
  );
}

function openVaultExecute(address) {
  openVaultModal('Execute Proposal',
    `<div class="vault-modal-address">${escapeHtml(address)}</div>
    <div class="input-group">
      <label for="vault-execute-nonce">Proposal nonce</label>
      <input id="vault-execute-nonce" type="text" inputmode="numeric" placeholder="0">
    </div>
    <button id="vault-execute-submit" class="btn-primary">Execute</button>
    <p id="vault-execute-status" class="status-text"></p>`,
    'vault-execute-submit',
    async () => {
      const nonce = document.getElementById('vault-execute-nonce').value.trim();
      const status = document.getElementById('vault-execute-status');
      if (!nonce) { status.textContent = 'Enter proposal nonce.'; return; }

      const btn = document.getElementById('vault-execute-submit');
      btn.disabled = true;
      btn.innerHTML = '<span class="spinner"></span> Executing...';
      status.textContent = '';

      let res;
      try {
        res = await sendMessage({ type: 'VAULT_EXECUTE', contractAddress: address, nonce });
      } catch (err) {
        btn.disabled = false;
        btn.textContent = 'Execute';
        status.textContent = 'Message error: ' + String(err);
        status.className = 'status-text error-text';
        return;
      }

      btn.disabled = false;
      btn.textContent = 'Execute';

      if (!res || !res.type) {
        status.textContent = 'No response from background. Check extension logs.';
        status.className = 'status-text error-text';
      } else if (res.type === 'VAULT_TX_SUBMITTED') {
        status.textContent = `✓ Executed! Tx: ${res.txHash.slice(0, 20)}…`;
        status.className = 'status-text success-text';
        status.removeAttribute('hidden');
      } else if (res.type === 'ERROR') {
        status.textContent = res.message;
        status.className = 'status-text error-text';
        status.removeAttribute('hidden');
      }
    }
  );
}

async function showVaultState(address) {
  const modal = document.querySelector('.vault-modal-overlay');
  if (modal) modal.remove();

  const overlay = document.createElement('div');
  overlay.className = 'modal-overlay vault-modal-overlay';
  overlay.innerHTML = `
    <div class="modal-card">
      <div class="modal-header">
        <h3>Multi-sig State</h3>
        <button class="vault-modal-close modal-close">&times;</button>
      </div>
      <div class="vault-modal-body">
        <div class="vault-modal-address">${escapeHtml(address)}</div>
        <p class="help-text" style="text-align:center">Loading state…</p>
      </div>
    </div>
  `;
  overlay.querySelector('.vault-modal-close').addEventListener('click', () => overlay.remove());
  overlay.addEventListener('click', e => { if (e.target === overlay) overlay.remove(); });
  document.body.appendChild(overlay);

  const body = overlay.querySelector('.vault-modal-body');
  let res;
  try {
    res = await sendMessage({ type: 'VAULT_GET_STATE', contractAddress: address });
  } catch (err) {
    body.innerHTML = `
      <div class="vault-modal-address">${escapeHtml(address)}</div>
      <p class="error-text">Failed to query multi-sig state: ${escapeHtml(String(err))}</p>
    `;
    return;
  }

  // Guard: res may be undefined if the background failed to serialize its response
  if (!res || !res.type) {
    body.innerHTML = `
      <div class="vault-modal-address">${escapeHtml(address)}</div>
      <p class="error-text">No response from background. Check extension logs.</p>
    `;
    return;
  }

  if (res.type === 'ERROR') {
    body.innerHTML = `
      <div class="vault-modal-address">${escapeHtml(address)}</div>
      <p class="error-text">${escapeHtml(res.message)}</p>
    `;
    return;
  }

  if (res.type !== 'VAULT_STATE' || !res.state) {
    body.innerHTML = `
      <div class="vault-modal-address">${escapeHtml(address)}</div>
      <p class="help-text" style="text-align:center">No state found.</p>
    `;
    return;
  }

  const s = res.state;
  const rows = [
    { label: 'Balance', value: s.balance != null ? `${formatNight(s.balance)} tNIGHT` : '0 tNIGHT' },
    { label: 'Threshold', value: s.threshold != null ? String(s.threshold) : '?' },
    { label: 'Proposal Nonce (next)', value: s.nonce != null ? String(s.nonce) : '?' },
    { label: 'Signer Count', value: s.signers ? String(s.signers.length) : '?' },
  ];

  const signersHtml = s.signers && s.signers.length > 0
    ? `<div class="vault-state-row" style="flex-direction:column;align-items:flex-start;gap:4px">
        <span class="vault-state-label">Signers</span>
        ${s.signers.map(sig => `<span class="vault-state-value" style="font-size:11px;word-break:break-all">${escapeHtml(sig)}</span>`).join('')}
       </div>`
    : '';

  let proposalsHtml = '';
  if (s.proposals && s.proposals.length > 0) {
    proposalsHtml = `
      <div style="margin-top:12px">
        <span class="vault-state-label" style="font-size:13px;font-weight:600">Active Proposals (${s.proposals.length})</span>
        ${s.proposals.map(p => `
          <div class="vault-state-row" style="flex-direction:column;align-items:flex-start;gap:3px;margin-top:8px;padding:8px;background:rgba(255,255,255,0.05);border-radius:8px">
            <div style="display:flex;justify-content:space-between;width:100%">
              <span class="vault-state-label">Nonce <b>${escapeHtml(p.nonce)}</b></span>
              <span class="vault-state-value" style="color:${p.executed ? '#4caf50' : '#ffb74d'}">${p.executed ? '✓ Executed' : '⏳ Pending'}</span>
            </div>
            <span class="vault-state-value" style="font-size:11px">Value: ${formatNight(p.value)} tNIGHT</span>
            <span class="vault-state-value" style="font-size:11px">Approvals: ${escapeHtml(String(p.approvalCount))}</span>
            <span class="vault-state-value" style="font-size:10px;word-break:break-all;opacity:0.7">Dest: ${escapeHtml(p.destination)}</span>
          </div>
        `).join('')}
      </div>`;
  } else {
    proposalsHtml = `<p class="help-text" style="text-align:center;margin-top:10px">No active proposals.</p>`;
  }

  body.innerHTML = `
    <div class="vault-modal-address">${escapeHtml(address)}</div>
    ${rows.map(r => `
      <div class="vault-state-row">
        <span class="vault-state-label">${escapeHtml(r.label)}</span>
        <span class="vault-state-value">${escapeHtml(r.value)}</span>
      </div>
    `).join('')}
    ${signersHtml}
    ${proposalsHtml}
  `;
}


async function removeVault(address) {
  if (!confirm(`Remove multi-sig wallet ${address.slice(0, 16)}… from your list?`)) return;
  const res = await sendMessage({ type: 'VAULT_REMOVE', contractAddress: address });
  if (res.type === 'VAULT_REMOVED' || res.type === 'OK') {
    await refreshVaults();
  }
}

// --- Init ---
checkWallet();
