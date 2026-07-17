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
  switchTab('send');
  await refreshAll();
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
