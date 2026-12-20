const state = {
  network: 'devnet',
  samplePublicAddress: null,
};

function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function shortAddr(str, head = 6, tail = 6) {
  if (!str || str.length <= head + tail + 3) return str || '';
  return `${str.slice(0, head)}...${str.slice(-tail)}`;
}

function formatSol(val) {
  const num = Number(val);
  if (!Number.isFinite(num) || num === 0) return '0';
  const fixed = num.toFixed(9).replace(/\.?0+$/, '');
  return fixed === '-0' ? '0' : fixed;
}

async function fetchJson(url, options = {}) {
  const res = await fetch(url, options);
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data.error || `HTTP ${res.status}`);
  }
  return data;
}

function switchTab(tabId) {
  document.querySelectorAll('.tab-btn').forEach((btn) => {
    const active = btn.dataset.tab === tabId;
    btn.classList.toggle('active', active);
    btn.setAttribute('aria-selected', String(active));
  });
  document.querySelectorAll('.tab-panel').forEach((panel) => {
    panel.classList.toggle('active', panel.id === `tab-${tabId}`);
  });
}

function renderRpcBenchmark(data) {
  const grid = document.getElementById('rpc-grid');
  const endpoints = data.endpoints || [];
  if (!endpoints.length) {
    grid.innerHTML = '<div class="card">No RPC endpoints returned.</div>';
    return;
  }

  grid.innerHTML = endpoints
    .map((ep) => {
      const pct = ep.ok ? Math.min(100, Math.max(8, Math.round((ep.latencyMs / 1000) * 100))) : 100;
      return `
        <article class="card">
          <div class="card-title-row">
            <h3>${escapeHtml(ep.label)}</h3>
            <span class="badge ${ep.ok ? 'badge-success' : 'badge-error'}">
              ${ep.ok ? `${ep.latencyMs} ms` : 'ERROR'}
            </span>
          </div>
          <div class="latency-track">
            <div class="latency-bar" style="width: ${pct}%;"></div>
          </div>
          ${
            ep.ok
              ? `
            <div class="kv-row"><span>Slot</span><strong>${ep.slot?.toLocaleString() ?? '-'}</strong></div>
            <div class="kv-row"><span>Epoch</span><strong>${ep.epoch ?? '-'} (${ep.epochProgressPct ?? 0}%)</strong></div>
            <div class="kv-row"><span>Live TPS</span><strong>${ep.tps?.toLocaleString() ?? '-'} tx/s</strong></div>
          `
              : `<p class="muted">${escapeHtml(ep.error)}</p>`
          }
        </article>
      `;
    })
    .join('');
}

function renderPriorityFees(fees) {
  document.getElementById('fee-network-label').textContent = (fees.network || state.network).toUpperCase();
  document.getElementById('fee-scope-badge').textContent = fees.feeScopeLabel || 'All Slots';
  document.getElementById('fee-meta-badge').textContent =
    `Active: ${fees.nonZeroSampleCount ?? 0}/${fees.sampleCount ?? 0} slots · ${fees.latencyMs} ms`;

  const grid = document.getElementById('fee-percentiles');
  const cards = [
    { label: 'p25 (Low)', value: fees.p25 },
    { label: 'p50 (Median)', value: fees.p50 },
    { label: 'p75 (Fast)', value: fees.p75 },
    { label: 'p90 (Turbo)', value: fees.p90 },
    { label: 'Max Spike', value: fees.max },
    { label: 'Naive Mean (Skewed)', value: fees.naiveMean ?? 0 },
  ];

  grid.innerHTML = cards
    .map(
      (c) => `
      <div class="card">
        <div class="control-label">${escapeHtml(c.label)}</div>
        <div class="metric-value mono">${Number(c.value || 0).toLocaleString()}</div>
        <div class="muted">${escapeHtml(fees.unit)}</div>
      </div>
    `,
    )
    .join('');

  const tbody = document.querySelector('#fee-tiers-table tbody');
  tbody.innerHTML = (fees.tiers || [])
    .map(
      (t) => `
      <tr>
        <td><strong>${escapeHtml(t.label)}</strong></td>
        <td class="mono">${t.computeUnits.toLocaleString()} CU</td>
        <td class="mono">${formatSol(t.estimates.p25.sol)} SOL</td>
        <td class="mono">${formatSol(t.estimates.p50.sol)} SOL</td>
        <td class="mono">${formatSol(t.estimates.p75.sol)} SOL</td>
        <td class="mono">${formatSol(t.estimates.p90.sol)} SOL</td>
      </tr>
    `,
    )
    .join('');
}

function renderTransactionHtml(tx) {
  const diags = tx.logAnalysis?.diagnostics || [];
  const entries = tx.logAnalysis?.entries || [];

  const diagHtml = diags.length
    ? diags
        .map(
          (d) => `
        <div class="diag-box">
          <div><strong>[${escapeHtml(d.code)}] ${escapeHtml(d.titleEn)}</strong></div>
          <div class="muted">${escapeHtml(d.titleVi)}</div>
          <div style="margin-top:0.35rem;font-size:0.86rem;"><strong>Fix:</strong> ${escapeHtml(d.hintEn)}</div>
          <div class="muted" style="font-size:0.84rem;">Gợi ý: ${escapeHtml(d.hintVi)}</div>
        </div>
      `,
        )
        .join('')
    : '<p class="muted">No known runtime error patterns detected in program logs.</p>';

  const ixRows = (tx.instructions || [])
    .map(
      (ix) => `
      <tr>
        <td class="mono">#${ix.index}</td>
        <td>${escapeHtml(ix.programName)}</td>
        <td class="mono">${escapeHtml(ix.summary)}</td>
        <td class="mono">${ix.accountsCount}</td>
      </tr>
    `,
    )
    .join('');

  const deltaRows = (tx.solDeltas || [])
    .map((d) => {
      const sign = d.deltaLamports > 0 ? '+' : d.deltaLamports < 0 ? '-' : '';
      return `
        <tr>
          <td class="mono" title="${escapeHtml(d.account)}">${escapeHtml(shortAddr(d.account, 8, 8))}</td>
          <td class="mono">${formatSol(d.preSol)}</td>
          <td class="mono">${formatSol(d.postSol)}</td>
          <td class="mono">${sign}${formatSol(Math.abs(d.deltaSol))} SOL</td>
        </tr>
      `;
    })
    .join('');

  const logsHtml = entries
    .map(
      (e) => `
      <div class="log-line log-${escapeHtml(e.type)}">
        <span class="log-tag">[${escapeHtml(e.type.toUpperCase())}]</span>
        <span>${escapeHtml(e.raw)}</span>
      </div>
    `,
    )
    .join('');

  const sampleBanner = tx.isSample
    ? `<div class="alert alert-info"><strong>Sample Diagnostic Mode:</strong> ${escapeHtml(tx.sampleLabel)}</div>`
    : '';

  return `
    ${sampleBanner}
    <div class="card">
      <div class="card-title-row">
        <h3>Transaction Overview</h3>
        <span class="badge ${tx.status === 'success' ? 'badge-success' : 'badge-error'}">
          ${escapeHtml(tx.status.toUpperCase())} · ${escapeHtml(tx.network.toUpperCase())}
        </span>
      </div>
      <div class="kv-row"><span>Signature</span><strong title="${escapeHtml(tx.signature)}">${escapeHtml(shortAddr(tx.signature, 16, 16))}</strong></div>
      <div class="kv-row"><span>Slot / Version</span><strong>${tx.slot ?? '-'} · ${escapeHtml(String(tx.version))}</strong></div>
      <div class="kv-row"><span>Timestamp</span><strong>${escapeHtml(tx.blockTimeIso || 'n/a')}</strong></div>
      <div class="kv-row"><span>Network Fee</span><strong>${formatSol(tx.feeSol)} SOL (${tx.feeLamports} lamports)</strong></div>
      <div class="kv-row"><span>Compute Units Consumed</span><strong>${tx.computeUnitsConsumed !== null ? tx.computeUnitsConsumed.toLocaleString() : 'n/a'} CU</strong></div>
      <div class="kv-row"><span>RPC Fetch Latency</span><strong>${tx.latencyMs} ms</strong></div>
    </div>

    <div class="card">
      <h3>Diagnostics &amp; Fix Hints</h3>
      <div style="margin-top:0.65rem;">${diagHtml}</div>
    </div>

    <div class="card">
      <h3>Decoded Instructions (${tx.instructions?.length ?? 0}) &amp; Inner IXs (${tx.innerInstructionsCount ?? 0})</h3>
      <div class="table-wrap">
        <table class="data-table">
          <thead><tr><th>#</th><th>Program</th><th>Summary</th><th>Accounts</th></tr></thead>
          <tbody>${ixRows || '<tr><td colspan="4" class="muted">No instructions</td></tr>'}</tbody>
        </table>
      </div>
    </div>

    <div class="card">
      <h3>SOL Balance Deltas</h3>
      <div class="table-wrap">
        <table class="data-table">
          <thead><tr><th>Account</th><th>Pre SOL</th><th>Post SOL</th><th>Delta</th></tr></thead>
          <tbody>${deltaRows || '<tr><td colspan="4" class="muted">No balance changes</td></tr>'}</tbody>
        </table>
      </div>
    </div>

    <div class="card">
      <h3>Program Logs (${entries.length} lines)</h3>
      <div class="log-list">${logsHtml || '<div class="muted">No log messages</div>'}</div>
    </div>
  `;
}

function renderAccountHtml(info) {
  const tokenRows = (info.tokens || [])
    .map(
      (t) => `
      <tr>
        <td>${escapeHtml(t.program)}</td>
        <td class="mono">${escapeHtml(shortAddr(t.mint, 8, 8))}</td>
        <td class="mono"><strong>${escapeHtml(t.amount)}</strong></td>
        <td class="mono">${t.decimals}</td>
      </tr>
    `,
    )
    .join('');

  const sigRows = (info.recentSignatures || [])
    .map(
      (s) => `
      <tr>
        <td class="mono">${escapeHtml(shortAddr(s.signature, 10, 10))}</td>
        <td><span class="badge ${s.status === 'success' ? 'badge-success' : 'badge-error'}">${escapeHtml(s.status)}</span></td>
        <td class="mono">${s.slot ?? '-'}</td>
        <td>${escapeHtml(s.blockTime || 'pending')}</td>
        <td><button type="button" class="btn btn-ghost js-jump-tx" data-sig="${escapeHtml(s.signature)}">Debug Tx</button></td>
      </tr>
    `,
    )
    .join('');

  return `
    <div class="card">
      <div class="card-title-row">
        <h3>Account Summary (${escapeHtml(info.network.toUpperCase())})</h3>
        <span class="badge ${info.existsOnChain ? 'badge-success' : 'badge-accent'}">
          ${info.existsOnChain ? 'Active On-Chain' : 'Unfunded / New Address (0 lamports)'}
        </span>
      </div>
      <div class="kv-row"><span>Address</span><strong>${escapeHtml(info.address)}</strong></div>
      <div class="kv-row"><span>SOL Balance</span><strong>${formatSol(info.solBalance)} SOL (${info.lamports.toLocaleString()} lamports)</strong></div>
      <div class="kv-row"><span>Owner Program</span><strong>${escapeHtml(info.ownerLabel)}</strong></div>
      <div class="kv-row"><span>SPL Tokens Found</span><strong>${info.tokenCount}</strong></div>
      <div class="kv-row"><span>RPC Latency</span><strong>${info.latencyMs} ms</strong></div>
    </div>

    <div class="card">
      <h3>SPL &amp; Token-2022 Balances (${info.tokenCount})</h3>
      <div class="table-wrap">
        <table class="data-table">
          <thead><tr><th>Program</th><th>Mint</th><th>Balance</th><th>Decimals</th></tr></thead>
          <tbody>${tokenRows || '<tr><td colspan="4" class="muted">No SPL tokens held on this cluster yet.</td></tr>'}</tbody>
        </table>
      </div>
    </div>

    <div class="card">
      <h3>Recent Transactions (${info.recentSignatures?.length ?? 0})</h3>
      <div class="table-wrap">
        <table class="data-table">
          <thead><tr><th>Signature</th><th>Status</th><th>Slot</th><th>Time</th><th>Action</th></tr></thead>
          <tbody>${sigRows || '<tr><td colspan="5" class="muted">No recent transactions on this cluster.</td></tr>'}</tbody>
        </table>
      </div>
    </div>
  `;
}

async function loadPulse() {
  const btn = document.getElementById('btn-refresh-pulse');
  btn.disabled = true;
  btn.textContent = 'Refreshing...';
  try {
    const [bench, fees] = await Promise.all([
      fetchJson('/api/rpc-benchmark'),
      fetchJson(`/api/priority-fees?network=${encodeURIComponent(state.network)}`),
    ]);
    renderRpcBenchmark(bench);
    renderPriorityFees(fees);
  } catch (err) {
    document.getElementById('rpc-grid').innerHTML = `<div class="alert alert-error">${escapeHtml(err.message)}</div>`;
  } finally {
    btn.disabled = false;
    btn.textContent = 'Refresh Pulse';
  }
}

async function inspectTxSignature(sig) {
  const errBox = document.getElementById('tx-error');
  const outBox = document.getElementById('tx-result');
  errBox.classList.add('hidden');
  outBox.classList.remove('hidden');
  outBox.innerHTML = '<div class="card">Decoding transaction &amp; analyzing program logs...</div>';

  try {
    const tx = await fetchJson(
      `/api/tx/${encodeURIComponent(sig)}?network=${encodeURIComponent(state.network)}`,
    );
    outBox.innerHTML = renderTransactionHtml(tx);
  } catch (err) {
    outBox.classList.add('hidden');
    errBox.textContent = err.message;
    errBox.classList.remove('hidden');
  }
}

async function loadLiveTx() {
  const btn = document.getElementById('btn-load-latest-tx');
  const errBox = document.getElementById('tx-error');
  const outBox = document.getElementById('tx-result');
  btn.disabled = true;
  btn.textContent = 'Fetching...';
  errBox.classList.add('hidden');
  outBox.classList.remove('hidden');
  outBox.innerHTML = '<div class="card">Scanning latest confirmed block for a live transaction...</div>';

  try {
    const tx = await fetchJson(`/api/latest-tx?network=${encodeURIComponent(state.network)}`);
    document.getElementById('tx-input').value = tx.signature;
    outBox.innerHTML = renderTransactionHtml(tx);
  } catch (err) {
    outBox.classList.add('hidden');
    errBox.textContent = err.message;
    errBox.classList.remove('hidden');
  } finally {
    btn.disabled = false;
    btn.textContent = 'Load Live Tx';
  }
}

async function loadDemoErrorTx() {
  const btn = document.getElementById('btn-demo-error-tx');
  const errBox = document.getElementById('tx-error');
  const outBox = document.getElementById('tx-result');
  btn.disabled = true;
  errBox.classList.add('hidden');
  outBox.classList.remove('hidden');
  outBox.innerHTML = '<div class="card">Loading sample failed program logs...</div>';

  try {
    const tx = await fetchJson('/api/demo-error-tx');
    document.getElementById('tx-input').value = tx.signature;
    outBox.innerHTML = renderTransactionHtml(tx);
  } catch (err) {
    outBox.classList.add('hidden');
    errBox.textContent = err.message;
    errBox.classList.remove('hidden');
  } finally {
    btn.disabled = false;
  }
}

async function inspectAddress(address) {
  const errBox = document.getElementById('account-error');
  const outBox = document.getElementById('account-result');
  errBox.classList.add('hidden');
  outBox.classList.remove('hidden');
  outBox.innerHTML = '<div class="card">Querying balance, SPL tokens, and recent signatures...</div>';

  try {
    const info = await fetchJson(
      `/api/account/${encodeURIComponent(address)}?network=${encodeURIComponent(state.network)}`,
    );
    outBox.innerHTML = renderAccountHtml(info);
    outBox.querySelectorAll('.js-jump-tx').forEach((btn) => {
      btn.addEventListener('click', () => {
        const sig = btn.dataset.sig;
        document.getElementById('tx-input').value = sig;
        switchTab('tx');
        inspectTxSignature(sig);
      });
    });
  } catch (err) {
    outBox.classList.add('hidden');
    errBox.textContent = err.message;
    errBox.classList.remove('hidden');
  }
}

async function runSandbox() {
  const btn = document.getElementById('btn-run-sandbox');
  const errBox = document.getElementById('sandbox-error');
  const outBox = document.getElementById('sandbox-result');
  btn.disabled = true;
  btn.textContent = 'Running...';
  errBox.classList.add('hidden');
  outBox.innerHTML = '<p class="muted">Generating ephemeral Devnet keypair, testing faucet/RPC &amp; decoding live Devnet tx...</p>';

  try {
    const data = await fetchJson('/api/devnet-sandbox', { method: 'POST' });
    const faucetBadge =
      data.airdrop.status === 'succeeded'
        ? 'SUCCEEDED'
        : data.airdrop.status === 'faucet-closed'
          ? 'RPC FAUCET CLOSED (FALLBACK OK)'
          : data.airdrop.status === 'rate-limited'
            ? 'RATE-LIMITED (FALLBACK OK)'
            : 'UNAVAILABLE (FALLBACK OK)';
    outBox.innerHTML = `
      <div class="alert alert-info">
        <strong>Sandbox Mode:</strong> ${escapeHtml(data.sandboxMode)} · User wallet untouched · Completed in ${data.totalDurationMs} ms
      </div>
      <div class="kv-row"><span>Ephemeral Devnet Address</span><strong>${escapeHtml(data.ephemeralAddress)}</strong></div>
      <div class="kv-row"><span>Devnet Slot / Latency</span><strong>${data.devnetSlot?.toLocaleString() ?? '-'} (${data.rpcLatencyMs} ms)</strong></div>
      <div class="kv-row"><span>Faucet Airdrop</span><strong>${faucetBadge}</strong></div>
      <p class="muted" style="margin:0.5rem 0 1rem;">${escapeHtml(data.airdrop.note)}</p>
      <div class="result-stack">
        ${data.sampleTransaction ? renderTransactionHtml(data.sampleTransaction) : ''}
      </div>
    `;
  } catch (err) {
    errBox.textContent = err.message;
    errBox.classList.remove('hidden');
  } finally {
    btn.disabled = false;
    btn.textContent = 'Run Live Devnet Sandbox';
  }
}

async function init() {
  document.querySelectorAll('.tab-btn').forEach((btn) => {
    btn.addEventListener('click', () => switchTab(btn.dataset.tab));
  });

  document.getElementById('network-select').addEventListener('change', (e) => {
    state.network = e.target.value;
    loadPulse();
  });

  document.getElementById('btn-refresh-pulse').addEventListener('click', loadPulse);
  document.getElementById('btn-demo-error-tx').addEventListener('click', loadDemoErrorTx);
  document.getElementById('btn-load-latest-tx').addEventListener('click', loadLiveTx);
  document.getElementById('btn-run-sandbox').addEventListener('click', runSandbox);

  document.getElementById('tx-form').addEventListener('submit', (e) => {
    e.preventDefault();
    const sig = document.getElementById('tx-input').value.trim();
    if (sig) inspectTxSignature(sig);
  });

  document.getElementById('account-form').addEventListener('submit', (e) => {
    e.preventDefault();
    const addr = document.getElementById('account-input').value.trim();
    if (addr) inspectAddress(addr);
  });

  try {
    const [health, cfg] = await Promise.all([fetchJson('/api/health'), fetchJson('/api/config')]);
    const pill = document.getElementById('api-status-pill');
    pill.textContent = health.ok ? 'API Online' : 'API Offline';
    pill.className = `status-pill ${health.ok ? 'status-ok' : 'status-err'}`;

    if (cfg.samplePublicAddress) {
      state.samplePublicAddress = cfg.samplePublicAddress;
      const myBtn = document.getElementById('btn-inspect-my-wallet');
      myBtn.classList.remove('hidden');
      myBtn.addEventListener('click', () => {
        document.getElementById('account-input').value = state.samplePublicAddress;
        inspectAddress(state.samplePublicAddress);
      });
      document.getElementById('account-input').value = state.samplePublicAddress;
    }
  } catch (err) {
    const pill = document.getElementById('api-status-pill');
    pill.textContent = 'API Error';
    pill.className = 'status-pill status-err';
  }

  loadPulse();
}

init();
