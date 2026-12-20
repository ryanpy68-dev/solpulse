const state = {
  network: 'devnet',
  feeScope: 'global',
  manualFeeScope: false,
  selectedSnippetTier: 'p50',
  latestFeeSnippets: null,
  samplePublicAddress: null,
  clusterSlots: {},
  lastTxMode: null,
  lastTxSignature: null,
  lastRenderedTx: null,
  lastSimSnippet: null,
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

function getParsedIdl() {
  const raw = document.getElementById('idl-input')?.value?.trim();
  if (!raw) return null;
  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch (err) {
    throw new Error(`Invalid Anchor IDL JSON: ${err.message}`);
  }
  if (!parsed || !Array.isArray(parsed.errors)) {
    throw new Error('Anchor IDL JSON must include an "errors" array.');
  }
  return parsed;
}

function copyTextSafe(text) {
  if (navigator.clipboard && window.isSecureContext) {
    return navigator.clipboard.writeText(text).catch(() => fallbackCopy(text));
  }
  return Promise.resolve(fallbackCopy(text));
}

function fallbackCopy(text) {
  const ta = document.createElement('textarea');
  ta.value = text;
  ta.style.position = 'fixed';
  ta.style.opacity = '0';
  document.body.appendChild(ta);
  ta.select();
  try {
    document.execCommand('copy');
  } finally {
    ta.remove();
  }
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

  endpoints.forEach((ep) => {
    if (ep.ok && typeof ep.slot === 'number') {
      state.clusterSlots[ep.network] = ep.slot;
    }
  });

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
            <div class="kv-row"><span>Live TPS</span><strong>${ep.tps !== null && ep.tps !== undefined ? `${ep.tps.toLocaleString()} tx/s` : 'n/a'}</strong></div>
          `
              : `<p class="muted">${escapeHtml(ep.error)}</p>`
          }
        </article>
      `;
    })
    .join('');
}

function updateFeeSnippetView() {
  const codeEl = document.getElementById('fee-snippet-code');
  const snippet = state.latestFeeSnippets?.[state.selectedSnippetTier];
  if (codeEl) {
    codeEl.textContent = snippet || '// Waiting for live priority fee data...';
  }
  document.querySelectorAll('.snippet-tier-btn').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.tier === state.selectedSnippetTier);
  });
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

  const skewBanner = document.getElementById('fee-skew-banner');
  if (fees.skewRatio >= 2 && fees.p50 > 0) {
    skewBanner.innerHTML = `<strong>Outlier Alert:</strong> Naive Mean (<code>${fees.naiveMean.toLocaleString()}</code>) is <strong>${fees.skewRatio}x higher</strong> than p50 Median (<code>${fees.p50.toLocaleString()}</code>) — percentiles prevent gas overpaying during spikes.`;
    skewBanner.classList.remove('hidden');
  } else {
    skewBanner.classList.add('hidden');
  }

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

  state.latestFeeSnippets = fees.snippets || null;
  updateFeeSnippetView();
}

function renderCpiFlameHtml(logAnalysis) {
  const nodes = logAnalysis?.cpiTree || [];
  if (!nodes.length) {
    return '<p class="muted">No CPI program invocations recorded.</p>';
  }

  return `
    <div class="flame-list">
      ${nodes
        .map((n) => {
          const indentPx = Math.max(0, (n.depth - 1) * 22);
          const barWidth = n.consumedCu > 0 ? Math.max(4, Math.min(100, n.sharePct)) : 0;
          const isErr = n.status === 'failed';
          return `
            <div class="flame-row" style="margin-left:${indentPx}px;">
              <div class="flame-meta">
                <div>
                  <span class="badge">Depth [${n.depth}]</span>
                  <strong style="margin-left:0.4rem;">${escapeHtml(n.programName)}</strong>
                  <span class="muted mono" style="margin-left:0.4rem;font-size:0.76rem;">${escapeHtml(shortAddr(n.programId, 5, 5))}</span>
                </div>
                <div class="topbar-controls">
                  <span class="mono">${n.consumedCu > 0 ? `${n.consumedCu.toLocaleString()} CU (${n.sharePct}%)` : '0 CU'}</span>
                  <span class="badge ${isErr ? 'badge-error' : 'badge-success'}">${escapeHtml(n.status.toUpperCase())}</span>
                </div>
              </div>
              <div class="flame-track">
                <div class="flame-bar ${isErr ? 'flame-bar-err' : ''}" style="width:${barWidth}%;"></div>
              </div>
            </div>
          `;
        })
        .join('')}
    </div>
  `;
}

function renderDiagnosticsHtml(logAnalysis) {
  const diags = logAnalysis?.diagnostics || [];
  if (!diags.length) {
    return '<p class="muted">No known runtime error patterns detected in program logs.</p>';
  }
  return diags
    .map(
      (d) => `
      <div class="diag-box ${d.idlMatched ? 'diag-box-idl' : ''}">
        <div class="card-title-row" style="margin-bottom:0.25rem;">
          <strong>[${escapeHtml(d.code)}] ${escapeHtml(d.titleEn)}</strong>
          ${d.idlMatched ? '<span class="badge badge-success">IDL MATCHED</span>' : ''}
        </div>
        <div class="muted">${escapeHtml(d.titleVi)}</div>
        <div style="margin-top:0.35rem;font-size:0.86rem;"><strong>Fix:</strong> ${escapeHtml(d.hintEn)}</div>
        <div class="muted" style="font-size:0.84rem;">Gợi ý: ${escapeHtml(d.hintVi)}</div>
      </div>
    `,
    )
    .join('');
}

function renderLogsListHtml(logAnalysis) {
  const entries = logAnalysis?.entries || [];
  if (!entries.length) {
    return '<div class="muted">No log messages</div>';
  }
  return entries
    .map(
      (e) => `
      <div class="log-line log-${escapeHtml(e.type)}">
        <span class="log-tag">[${escapeHtml(e.type.toUpperCase())}]</span>
        <span>${escapeHtml(e.raw)}</span>
      </div>
    `,
    )
    .join('');
}

function formatTxMarkdown(tx) {
  const diags = (tx.logAnalysis?.diagnostics || [])
    .map((d) => `- [${d.code}] ${d.titleEn}\n  - Fix: ${d.hintEn}`)
    .join('\n');
  const ixs = (tx.instructions || [])
    .map((ix) => `- #${ix.index} ${ix.programName}: ${ix.summary}`)
    .join('\n');

  return [
    `## SolPulse Transaction Report (${tx.network.toUpperCase()})`,
    `- **Signature:** \`${tx.signature}\``,
    `- **Status:** ${tx.status.toUpperCase()} | **Version:** ${tx.version} | **Slot:** ${tx.slot ?? 'n/a'}`,
    `- **Fee:** ${formatSol(tx.feeSol)} SOL (${tx.feeLamports} lamports) | **Compute:** ${tx.computeUnitsConsumed ?? 'n/a'} CU`,
    '',
    '### Instructions',
    ixs || '- (none)',
    '',
    '### Diagnostics',
    diags || '- No runtime errors detected.',
  ].join('\n');
}

function renderTransactionHtml(tx) {
  state.lastRenderedTx = tx;
  const entries = tx.logAnalysis?.entries || [];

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

  const sampleBanner = tx.isSample
    ? `<div class="alert alert-info"><strong>Sample Diagnostic Mode:</strong> ${escapeHtml(tx.sampleLabel)}</div>`
    : '';

  const solscanAction =
    !tx.isSample && tx.solscanUrl
      ? `<a class="btn btn-ghost" href="${escapeHtml(tx.solscanUrl)}" target="_blank" rel="noopener noreferrer">View on Solscan ↗</a>`
      : '';

  return `
    ${sampleBanner}
    <div class="card">
      <div class="card-title-row">
        <h3>Transaction Overview</h3>
        <div class="topbar-controls">
          ${solscanAction}
          <button id="btn-copy-md" type="button" class="btn btn-ghost">Copy Markdown Report</button>
          <span class="badge ${tx.status === 'success' ? 'badge-success' : 'badge-error'}">
            ${escapeHtml(tx.status.toUpperCase())} · ${escapeHtml(tx.network.toUpperCase())}
          </span>
        </div>
      </div>
      <div class="kv-row"><span>Signature</span><strong title="${escapeHtml(tx.signature)}">${escapeHtml(shortAddr(tx.signature, 16, 16))}</strong></div>
      <div class="kv-row"><span>Slot / Version</span><strong>${tx.slot ?? '-'} · ${escapeHtml(String(tx.version))}</strong></div>
      <div class="kv-row"><span>Timestamp</span><strong>${escapeHtml(tx.blockTimeIso || 'n/a')}</strong></div>
      <div class="kv-row"><span>Network Fee</span><strong>${formatSol(tx.feeSol)} SOL (${tx.feeLamports} lamports)</strong></div>
      <div class="kv-row"><span>Compute Units Consumed</span><strong>${tx.computeUnitsConsumed !== null ? tx.computeUnitsConsumed.toLocaleString() : 'n/a'} CU</strong></div>
      <div class="kv-row"><span>RPC Fetch Latency</span><strong>${tx.latencyMs} ms</strong></div>
    </div>

    <div class="card">
      <div class="card-title-row">
        <h3>CPI Call-Tree &amp; Compute Unit Flame Breakdown</h3>
        <span class="badge">Measured CU: ${(tx.logAnalysis?.totalMeasuredCu ?? 0).toLocaleString()}</span>
      </div>
      ${renderCpiFlameHtml(tx.logAnalysis)}
    </div>

    <div class="card">
      <h3>Diagnostics &amp; Fix Hints</h3>
      <div style="margin-top:0.65rem;">${renderDiagnosticsHtml(tx.logAnalysis)}</div>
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
      <div class="log-list">${renderLogsListHtml(tx.logAnalysis)}</div>
    </div>
  `;
}

function bindTxActionButtons(container) {
  const copyBtn = container.querySelector('#btn-copy-md');
  if (copyBtn && state.lastRenderedTx) {
    copyBtn.addEventListener('click', async () => {
      const md = formatTxMarkdown(state.lastRenderedTx);
      await copyTextSafe(md);
      copyBtn.textContent = 'Copied Markdown!';
      setTimeout(() => {
        copyBtn.textContent = 'Copy Markdown Report';
      }, 2200);
    });
  }
}

function renderSimulationHtml(sim) {
  state.lastSimSnippet = sim.snippet || '';
  const statusClass = sim.status === 'success' ? 'badge-success' : 'badge-error';
  return `
    <div class="card">
      <div class="card-title-row">
        <h3>Dry-Run Simulation Result (${escapeHtml(sim.network.toUpperCase())})</h3>
        <span class="badge ${statusClass}">SIMULATION ${escapeHtml(sim.status.toUpperCase())} · ${sim.latencyMs} ms</span>
      </div>
      <div class="stat-grid" style="margin-bottom:0.85rem;">
        <div class="card" style="background:var(--surface-2);">
          <div class="control-label">Exact CU Used</div>
          <div class="metric-value mono">${Number(sim.unitsConsumed || 0).toLocaleString()}</div>
          <div class="muted">vs ${Number(sim.defaultCuBudget || 200000).toLocaleString()} default</div>
        </div>
        <div class="card" style="background:var(--surface-2);">
          <div class="control-label">Recommended CU Limit</div>
          <div class="metric-value mono">${Number(sim.recommendedCuLimit || 0).toLocaleString()}</div>
          <div class="muted">+15% safety headroom</div>
        </div>
        <div class="card" style="background:var(--surface-2);">
          <div class="control-label">CU Reservation Saved</div>
          <div class="metric-value mono" style="color:var(--mint);">${sim.cuSavingsPct ?? 0}%</div>
          <div class="muted">Improves scheduler priority</div>
        </div>
        <div class="card" style="background:var(--surface-2);">
          <div class="control-label">Estimated Fee</div>
          <div class="metric-value mono">${formatSol(sim.feeSol)} SOL</div>
          <div class="muted">${sim.feeLamports} lamports (0 SOL spent)</div>
        </div>
      </div>
      ${
        sim.feePayerUsed
          ? `<div class="kv-row"><span>Read-Only Fee Payer Ref</span><strong>${escapeHtml(sim.feePayerUsed)}</strong></div>`
          : ''
      }
      ${
        sim.memoText
          ? `<div class="kv-row"><span>Simulated Memo Instruction</span><strong>"${escapeHtml(sim.memoText)}"</strong></div>`
          : ''
      }
      ${
        sim.replacementBlockhash
          ? `<div class="kv-row"><span>Replacement Blockhash</span><strong>${escapeHtml(shortAddr(sim.replacementBlockhash, 12, 12))}</strong></div>`
          : ''
      }
    </div>

    <div class="card">
      <div class="card-title-row">
        <h3>Recommended <code>@solana/web3.js</code> Compute Budget Code</h3>
        <button id="btn-copy-sim-snippet" type="button" class="btn btn-accent">Copy Snippet</button>
      </div>
      <pre class="code-box">${escapeHtml(sim.snippet)}</pre>
    </div>

    <div class="card">
      <div class="card-title-row">
        <h3>CPI Call-Tree &amp; Compute Unit Flame Breakdown</h3>
        <span class="badge">Measured CU: ${(sim.logAnalysis?.totalMeasuredCu ?? 0).toLocaleString()}</span>
      </div>
      ${renderCpiFlameHtml(sim.logAnalysis)}
    </div>

    <div class="card">
      <h3>Simulation Diagnostics &amp; Logs (${sim.logAnalysis?.totalLines ?? 0} lines)</h3>
      <div style="margin:0.5rem 0 0.75rem;">${renderDiagnosticsHtml(sim.logAnalysis)}</div>
      <div class="log-list">${renderLogsListHtml(sim.logAnalysis)}</div>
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

  const solscanLink = info.solscanUrl
    ? `<a class="btn btn-ghost" href="${escapeHtml(info.solscanUrl)}" target="_blank" rel="noopener noreferrer">View on Solscan ↗</a>`
    : '';

  return `
    <div class="card">
      <div class="card-title-row">
        <h3>Account Summary (${escapeHtml(info.network.toUpperCase())})</h3>
        <div class="topbar-controls">
          ${solscanLink}
          <span class="badge ${info.existsOnChain ? 'badge-success' : 'badge-accent'}">
            ${info.existsOnChain ? 'Active On-Chain' : 'Unfunded / New Address (0 lamports)'}
          </span>
        </div>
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

async function loadRpcBenchmark() {
  try {
    const bench = await fetchJson('/api/rpc-benchmark');
    renderRpcBenchmark(bench);
  } catch (err) {
    document.getElementById('rpc-grid').innerHTML = `<div class="alert alert-error">${escapeHtml(err.message)}</div>`;
  }
}

async function loadPriorityFees() {
  try {
    const fees = await fetchJson(
      `/api/priority-fees?network=${encodeURIComponent(state.network)}&account=${encodeURIComponent(state.feeScope)}`,
    );
    renderPriorityFees(fees);
  } catch (err) {
    document.getElementById('fee-percentiles').innerHTML = `<div class="alert alert-error">${escapeHtml(err.message)}</div>`;
  }
}

async function loadPulse() {
  const btn = document.getElementById('btn-refresh-pulse');
  btn.disabled = true;
  btn.textContent = 'Refreshing...';
  try {
    await Promise.all([loadRpcBenchmark(), loadPriorityFees()]);
  } finally {
    btn.disabled = false;
    btn.textContent = 'Refresh Pulse';
  }
}

async function runCustomRpcBenchmark(url) {
  const btn = document.getElementById('btn-bench-custom');
  const out = document.getElementById('custom-rpc-result');
  btn.disabled = true;
  btn.textContent = 'Probing (3x)...';
  out.classList.remove('hidden');
  out.innerHTML = '<div class="muted" style="margin-top:0.5rem;">Running 3 sequential slot probes...</div>';

  try {
    const refSlot = state.clusterSlots[state.network] ?? null;
    const res = await fetchJson('/api/rpc-benchmark/custom', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ url, label: 'Custom RPC', referenceSlot: refSlot }),
    });

    const lagText =
      res.slotLag === null || res.slotLag === undefined
        ? 'n/a'
        : res.slotLag === 0
          ? '0 slots (In sync)'
          : `${res.slotLag > 0 ? '+' : ''}${res.slotLag} slots vs ${state.network}`;

    out.innerHTML = `
      <div class="stat-grid" style="margin-top:0.65rem;">
        <div class="card" style="background:var(--surface-2);">
          <div class="control-label">Median (p50)</div>
          <div class="metric-value mono">${res.medianMs} ms</div>
          <div class="muted">min ${res.minMs} / max ${res.maxMs} ms</div>
        </div>
        <div class="card" style="background:var(--surface-2);">
          <div class="control-label">Jitter</div>
          <div class="metric-value mono">${res.jitterMs} ms</div>
          <div class="muted">3-probe spread</div>
        </div>
        <div class="card" style="background:var(--surface-2);">
          <div class="control-label">Tip Slot</div>
          <div class="metric-value mono">${res.slot?.toLocaleString() ?? '-'}</div>
          <div class="muted">${escapeHtml(lagText)}</div>
        </div>
      </div>
    `;
  } catch (err) {
    out.innerHTML = `<div class="alert alert-error" style="margin-top:0.65rem;">${escapeHtml(err.message)}</div>`;
  } finally {
    btn.disabled = false;
    btn.textContent = 'Benchmark RPC';
  }
}

async function runLiveDevnetSimulation() {
  const btn = document.getElementById('btn-sim-devnet-demo');
  const errBox = document.getElementById('sim-error');
  const outBox = document.getElementById('sim-result');
  btn.disabled = true;
  btn.textContent = 'Simulating...';
  errBox.classList.add('hidden');
  outBox.innerHTML = '<div class="card">Building unsigned Memo + ComputeBudget tx & running live Devnet simulateTransaction...</div>';

  try {
    const memoText = document.getElementById('sim-memo-input')?.value?.trim() || undefined;
    let idl = null;
    try {
      idl = getParsedIdl();
    } catch {
      idl = null;
    }
    const sim = await fetchJson('/api/simulate/devnet-demo', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ memoText, idl }),
    });
    if (sim.base64Tx) {
      document.getElementById('sim-b64-input').value = sim.base64Tx;
    }
    outBox.innerHTML = renderSimulationHtml(sim);
    const copyBtn = outBox.querySelector('#btn-copy-sim-snippet');
    if (copyBtn) {
      copyBtn.addEventListener('click', async () => {
        await copyTextSafe(state.lastSimSnippet);
        copyBtn.textContent = 'Copied!';
        setTimeout(() => {
          copyBtn.textContent = 'Copy Snippet';
        }, 2000);
      });
    }
  } catch (err) {
    errBox.textContent = err.message;
    errBox.classList.remove('hidden');
  } finally {
    btn.disabled = false;
    btn.textContent = 'Simulate Live Devnet Tx (0 SOL)';
  }
}

async function runBase64Simulation(base64Tx) {
  const btn = document.getElementById('btn-sim-base64');
  const errBox = document.getElementById('sim-error');
  const outBox = document.getElementById('sim-result');
  btn.disabled = true;
  errBox.classList.add('hidden');
  outBox.innerHTML = '<div class="card">Executing simulateTransaction on cluster...</div>';

  try {
    let idl = null;
    try {
      idl = getParsedIdl();
    } catch {
      idl = null;
    }
    const sim = await fetchJson('/api/simulate', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ base64Tx, network: state.network, idl }),
    });
    outBox.innerHTML = renderSimulationHtml(sim);
    const copyBtn = outBox.querySelector('#btn-copy-sim-snippet');
    if (copyBtn) {
      copyBtn.addEventListener('click', async () => {
        await copyTextSafe(state.lastSimSnippet);
        copyBtn.textContent = 'Copied!';
        setTimeout(() => {
          copyBtn.textContent = 'Copy Snippet';
        }, 2000);
      });
    }
  } catch (err) {
    errBox.textContent = err.message;
    errBox.classList.remove('hidden');
  } finally {
    btn.disabled = false;
  }
}

async function inspectTxSignature(sig) {
  const errBox = document.getElementById('tx-error');
  const outBox = document.getElementById('tx-result');
  errBox.classList.add('hidden');
  outBox.classList.remove('hidden');
  outBox.innerHTML = '<div class="card">Decoding transaction &amp; analyzing program logs...</div>';

  try {
    const idl = getParsedIdl();
    const tx = await fetchJson(
      `/api/tx/${encodeURIComponent(sig)}?network=${encodeURIComponent(state.network)}`,
      idl
        ? {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ idl }),
          }
        : {},
    );
    state.lastTxMode = 'sig';
    state.lastTxSignature = tx.signature;
    outBox.innerHTML = renderTransactionHtml(tx);
    bindTxActionButtons(outBox);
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
    state.lastTxMode = 'live';
    state.lastTxSignature = tx.signature;
    outBox.innerHTML = renderTransactionHtml(tx);
    bindTxActionButtons(outBox);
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
    const idl = getParsedIdl();
    const tx = await fetchJson(
      '/api/demo-error-tx',
      idl
        ? {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ idl }),
          }
        : {},
    );
    document.getElementById('tx-input').value = tx.signature;
    state.lastTxMode = 'demo';
    state.lastTxSignature = tx.signature;
    outBox.innerHTML = renderTransactionHtml(tx);
    bindTxActionButtons(outBox);
  } catch (err) {
    outBox.classList.add('hidden');
    errBox.textContent = err.message;
    errBox.classList.remove('hidden');
  } finally {
    btn.disabled = false;
  }
}

async function applyIdlToCurrentLogs() {
  const statusEl = document.getElementById('idl-status');
  try {
    const idl = getParsedIdl();
    if (!idl) {
      statusEl.textContent = 'Paste Anchor IDL JSON above or click "Load Sample Anchor IDL" first.';
      return;
    }
    statusEl.textContent = `Loaded IDL "${idl.name || 'custom'}" (${idl.errors.length} error variants). Re-analyzing logs...`;
    if (state.lastTxMode === 'demo' || !state.lastTxSignature) {
      await loadDemoErrorTx();
    } else {
      await inspectTxSignature(state.lastTxSignature);
    }
    statusEl.textContent = `IDL "${idl.name || 'custom'}" applied (${idl.errors.length} errors checked).`;
  } catch (err) {
    statusEl.textContent = err.message;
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
    bindTxActionButtons(outBox);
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
    if (!state.manualFeeScope) {
      state.feeScope = state.network === 'mainnet' ? 'usdc' : 'global';
      document.getElementById('fee-scope-select').value = state.feeScope;
    }
    loadPriorityFees();
  });

  document.getElementById('fee-scope-select').addEventListener('change', (e) => {
    state.manualFeeScope = true;
    state.feeScope = e.target.value;
    loadPriorityFees();
  });

  document.querySelectorAll('.snippet-tier-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.selectedSnippetTier = btn.dataset.tier;
      updateFeeSnippetView();
    });
  });

  document.getElementById('btn-copy-fee-snippet').addEventListener('click', async () => {
    const code = state.latestFeeSnippets?.[state.selectedSnippetTier];
    if (!code) return;
    await copyTextSafe(code);
    const btn = document.getElementById('btn-copy-fee-snippet');
    btn.textContent = 'Copied!';
    setTimeout(() => {
      btn.textContent = 'Copy Code';
    }, 2000);
  });

  document.getElementById('custom-rpc-form').addEventListener('submit', (e) => {
    e.preventDefault();
    const url = document.getElementById('custom-rpc-input').value.trim();
    if (url) runCustomRpcBenchmark(url);
  });

  document.getElementById('btn-refresh-pulse').addEventListener('click', loadPulse);
  document.getElementById('btn-demo-error-tx').addEventListener('click', loadDemoErrorTx);
  document.getElementById('btn-load-latest-tx').addEventListener('click', loadLiveTx);
  document.getElementById('btn-sim-devnet-demo').addEventListener('click', runLiveDevnetSimulation);
  document.getElementById('btn-run-sandbox').addEventListener('click', runSandbox);

  document.getElementById('sim-form').addEventListener('submit', (e) => {
    e.preventDefault();
    const b64 = document.getElementById('sim-b64-input').value.trim();
    if (b64) runBase64Simulation(b64);
  });

  document.getElementById('btn-load-sample-idl').addEventListener('click', async () => {
    try {
      const idl = await fetchJson('/api/sample-idl');
      document.getElementById('idl-input').value = JSON.stringify(idl, null, 2);
      document.getElementById('idl-status').textContent =
        `Sample IDL "${idl.name}" loaded (${idl.errors.length} error codes). Click "Apply IDL to Logs" to decode.`;
    } catch (err) {
      document.getElementById('idl-status').textContent = err.message;
    }
  });

  document.getElementById('btn-apply-idl').addEventListener('click', applyIdlToCurrentLogs);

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
  } catch {
    const pill = document.getElementById('api-status-pill');
    pill.textContent = 'API Error';
    pill.className = 'status-pill status-err';
  }

  loadPulse();
}

init();
