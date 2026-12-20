import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from '../src/server.js';
import { SAMPLE_ANCHOR_IDL } from '../src/solana-rpc.js';

const SAMPLE_PUBLIC_ADDRESS = 'ChYmJUVw9UKqDPN6X3euocfsu5ENd4jAMXUKm5TN9DZG';

test('SolPulse HTTP API & live Devnet/Mainnet integration checks pass cleanly', async (t) => {
  const prevSampleAddr = process.env.SOLPULSE_SAMPLE_ADDRESS;
  process.env.SOLPULSE_SAMPLE_ADDRESS = SAMPLE_PUBLIC_ADDRESS;
  const server = createServer();
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(async () => {
    if (prevSampleAddr === undefined) {
      delete process.env.SOLPULSE_SAMPLE_ADDRESS;
    } else {
      process.env.SOLPULSE_SAMPLE_ADDRESS = prevSampleAddr;
    }
    await new Promise((resolve) => server.close(resolve));
  });

  const baseUrl = `http://127.0.0.1:${server.address().port}`;

  // 1. Static dashboard + security headers
  const htmlRes = await fetch(`${baseUrl}/`);
  assert.equal(htmlRes.status, 200);
  assert.equal(htmlRes.headers.get('x-content-type-options'), 'nosniff');
  assert.equal(htmlRes.headers.get('x-frame-options'), 'DENY');
  const html = await htmlRes.text();
  assert.match(html, /Dry-Run Simulator/);

  // 2. /api/health & /api/config
  const health = await (await fetch(`${baseUrl}/api/health`)).json();
  assert.equal(health.ok, true);
  assert.equal(health.version, '1.1.0');

  const cfg = await (await fetch(`${baseUrl}/api/config`)).json();
  assert.equal(cfg.samplePublicAddress, SAMPLE_PUBLIC_ADDRESS);
  assert.equal('secretKey' in cfg, false);

  // 3. Input validation (400s)
  assert.equal((await fetch(`${baseUrl}/api/account/bad_addr`)).status, 400);
  assert.equal((await fetch(`${baseUrl}/api/tx/bad_sig`)).status, 400);
  assert.equal(
    (
      await fetch(`${baseUrl}/api/rpc-benchmark/custom`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ url: 'file:///etc/passwd' }),
      })
    ).status,
    400,
  );
  assert.equal(
    (
      await fetch(`${baseUrl}/api/simulate`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ base64Tx: 'not-valid-base64' }),
      })
    ).status,
    400,
  );

  // 4. Official & Custom RPC benchmarks
  const bench = await (await fetch(`${baseUrl}/api/rpc-benchmark`)).json();
  const devnetEp = bench.endpoints.find((e) => e.network === 'devnet');
  assert.equal(devnetEp.ok, true);
  assert.ok(devnetEp.slot > 0);

  const customRes = await fetch(`${baseUrl}/api/rpc-benchmark/custom`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ url: 'https://api.devnet.solana.com', label: 'Devnet Probe' }),
  });
  assert.equal(customRes.status, 200);
  const custom = await customRes.json();
  assert.equal(custom.ok, true);
  assert.equal(custom.probes.length, 3);
  assert.equal(typeof custom.medianMs, 'number');

  // 5. Priority fees: Devnet + Mainnet global vs USDC local fee market
  const devFees = await (await fetch(`${baseUrl}/api/priority-fees?network=devnet`)).json();
  assert.equal(devFees.network, 'devnet');
  assert.ok(devFees.snippets && typeof devFees.snippets.p50 === 'string');

  const mainGlobal = await (
    await fetch(`${baseUrl}/api/priority-fees?network=mainnet&account=global`)
  ).json();
  assert.equal(mainGlobal.feeScopeLabel, 'All Slots (Global Min)');

  const mainUsdc = await (
    await fetch(`${baseUrl}/api/priority-fees?network=mainnet&account=usdc`)
  ).json();
  assert.equal(mainUsdc.feeScopeLabel, 'USDC Local Fee Market');
  assert.ok(mainUsdc.sampleCount > 0);

  // 6. Sample IDL & Demo Error Diagnostics with Anchor IDL match
  const sampleIdl = await (await fetch(`${baseUrl}/api/sample-idl`)).json();
  assert.equal(sampleIdl.name, SAMPLE_ANCHOR_IDL.name);

  const demoIdlRes = await fetch(`${baseUrl}/api/demo-error-tx`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ idl: sampleIdl }),
  });
  assert.equal(demoIdlRes.status, 200);
  const demoIdl = await demoIdlRes.json();
  assert.ok(demoIdl.logAnalysis.cpiTree.length >= 4);
  assert.ok(demoIdl.logAnalysis.diagnostics.some((d) => d.idlErrorName === 'InsufficientCollateral'));

  // 7. Live Devnet Dry-Run Simulation (0 SOL spent)
  const simRes = await fetch(`${baseUrl}/api/simulate/devnet-demo`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ memoText: 'SolPulse integration dry-run' }),
  });
  assert.equal(simRes.status, 200);
  const sim = await simRes.json();
  assert.equal(sim.status, 'success');
  assert.equal(sim.zeroSolSpent, true);
  assert.ok(sim.unitsConsumed > 0);
  assert.ok(sim.recommendedCuLimit > 0);
  assert.ok(sim.cuSavingsPct > 0);
  assert.match(sim.snippet, /setComputeUnitLimit/);

  // 8. Live Devnet Latest Tx + direct /api/tx/:sig + Account
  const tx = await (await fetch(`${baseUrl}/api/latest-tx?network=devnet`)).json();
  assert.match(tx.solscanUrl, /^https:\/\/solscan\.io\/tx\//);

  const directTx = await (await fetch(`${baseUrl}/api/tx/${tx.signature}?network=devnet`)).json();
  assert.equal(directTx.signature, tx.signature);

  const acct = await (
    await fetch(`${baseUrl}/api/account/${SAMPLE_PUBLIC_ADDRESS}?network=devnet`)
  ).json();
  assert.equal(acct.address, SAMPLE_PUBLIC_ADDRESS);
  assert.match(acct.solscanUrl, /^https:\/\/solscan\.io\/account\//);
});
