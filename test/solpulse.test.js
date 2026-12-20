import test from 'node:test';
import assert from 'node:assert/strict';
import {
  computePriorityFeeStats,
  getProgramLabel,
  getSampleDiagnosticTransaction,
  parseProgramLogs,
  validateSolanaAddress,
  validateTransactionSignature,
  ValidationError,
} from '../src/solana-rpc.js';
import { createServer } from '../src/server.js';

const SAMPLE_PUBLIC_ADDRESS = 'ChYmJUVw9UKqDPN6X3euocfsu5ENd4jAMXUKm5TN9DZG';

test('parseProgramLogs classifies invoke, compute units, and diagnoses runtime errors', () => {
  const logs = [
    'Program 11111111111111111111111111111111 invoke [1]',
    'Transfer: insufficient lamports 1000, need 2039280',
    'Program 11111111111111111111111111111111 failed: custom program error: 0x1770',
    'Program TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA invoke [1]',
    'Program TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA consumed 4250 of 200000 compute units',
    'Program TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA success',
    'Program JUP6LkbZbjS1jKKwapdHNy74zcZ3tLUZoi5QNyVTaV4 failed: exceeded CUs meter at BPF instruction',
  ];

  const parsed = parseProgramLogs(logs);

  assert.equal(parsed.totalLines, 7);
  assert.equal(parsed.invocations.length, 2);
  assert.equal(parsed.invocations[0].programName, 'System Program');
  assert.equal(parsed.invocations[1].programName, 'SPL Token Program');

  assert.equal(parsed.computeByProgram.length, 1);
  assert.equal(parsed.computeByProgram[0].consumed, 4250);
  assert.equal(parsed.computeByProgram[0].limit, 200000);

  const diagCodes = parsed.diagnostics.map((d) => d.code);
  assert.ok(diagCodes.includes('INSUFFICIENT_LAMPORTS'));
  assert.ok(diagCodes.includes('CUSTOM_PROGRAM_ERROR'));
  assert.ok(diagCodes.includes('EXCEEDED_COMPUTE_UNITS'));

  const customDiag = parsed.diagnostics.find((d) => d.code === 'CUSTOM_PROGRAM_ERROR');
  assert.match(customDiag.titleEn, /0x1770 \(6000\)/);
  assert.match(customDiag.titleEn, /Anchor/);
});

test('computePriorityFeeStats handles empty input and skewed outlier spikes accurately', () => {
  const emptyStats = computePriorityFeeStats([]);
  assert.equal(emptyStats.sampleCount, 0);
  assert.equal(emptyStats.p50, 0);
  assert.equal(emptyStats.tiers.length, 3);
  assert.equal(emptyStats.tiers[0].estimates.p50.lamports, 0);

  // Skewed sample: mostly 100-1000 microLamports/CU with one huge 1,000,000 outlier
  const samples = [
    { prioritizationFee: 0 },
    { prioritizationFee: 100 },
    { prioritizationFee: 200 },
    { prioritizationFee: 400 },
    { prioritizationFee: 600 },
    { prioritizationFee: 800 },
    { prioritizationFee: 1000 },
    { prioritizationFee: 1200 },
    { prioritizationFee: 1_000_000 },
  ];

  const stats = computePriorityFeeStats(samples);
  assert.equal(stats.sampleCount, 9);
  assert.equal(stats.nonZeroSampleCount, 8);
  // Active non-zero pool: [100, 200, 400, 600, 800, 1000, 1200, 1_000_000]
  assert.equal(stats.min, 100);
  assert.equal(stats.p50, 700);
  assert.equal(stats.max, 1_000_000);
  // Naive mean is heavily skewed (> 125,000) by the single spike while p50 remains sane
  assert.ok(stats.naiveMean > 100_000);
  assert.ok(stats.p50 < 1000);

  // Verify CU cost math: 700 microLamports/CU * 200,000 CU / 1,000,000 = 140 lamports
  const transferTier = stats.tiers.find((t) => t.id === 'transfer');
  assert.equal(transferTier.estimates.p50.lamports, 140);
  assert.equal(transferTier.estimates.p50.sol, 0.00000014);
});

test('getProgramLabel guards null/non-string input and getSampleDiagnosticTransaction yields structured errors', () => {
  assert.equal(getProgramLabel(null), 'Unknown Program');
  assert.equal(getProgramLabel(undefined), 'Unknown Program');
  assert.equal(getProgramLabel('11111111111111111111111111111111'), 'System Program');

  const demo = getSampleDiagnosticTransaction();
  assert.equal(demo.isSample, true);
  assert.equal(demo.status, 'failed');
  assert.ok(demo.logAnalysis.diagnostics.length >= 3);
});

test('input validation rejects malformed Solana addresses and transaction signatures', () => {
  assert.equal(validateSolanaAddress(SAMPLE_PUBLIC_ADDRESS), SAMPLE_PUBLIC_ADDRESS);
  assert.throws(() => validateSolanaAddress(''), ValidationError);
  assert.throws(() => validateSolanaAddress('not-a-valid-solana-pubkey'), ValidationError);
  assert.throws(() => validateTransactionSignature('short-sig'), ValidationError);
});

test('HTTP server API & live Devnet integration tests pass cleanly on ephemeral port', async (t) => {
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

  const addressInfo = server.address();
  const baseUrl = `http://127.0.0.1:${addressInfo.port}`;

  // 1. Static dashboard HTML
  const htmlRes = await fetch(`${baseUrl}/`);
  assert.equal(htmlRes.status, 200);
  const html = await htmlRes.text();
  assert.match(html, /SolPulse/);

  // 2. /api/health
  const healthRes = await fetch(`${baseUrl}/api/health`);
  assert.equal(healthRes.status, 200);
  const health = await healthRes.json();
  assert.equal(health.ok, true);
  assert.equal(health.service, 'solpulse');

  // 3. /api/config exposes only optional public address, never private keys
  const cfgRes = await fetch(`${baseUrl}/api/config`);
  assert.equal(cfgRes.status, 200);
  const cfg = await cfgRes.json();
  assert.equal(cfg.defaultNetwork, 'devnet');
  assert.equal(cfg.samplePublicAddress, SAMPLE_PUBLIC_ADDRESS);
  assert.equal('secretKey' in cfg, false);
  assert.equal('mnemonic' in cfg, false);

  // 4. Invalid address / signature return HTTP 400
  const badAddrRes = await fetch(`${baseUrl}/api/account/invalid_wallet_123?network=devnet`);
  assert.equal(badAddrRes.status, 400);
  const badSigRes = await fetch(`${baseUrl}/api/tx/bad_sig_123?network=devnet`);
  assert.equal(badSigRes.status, 400);

  // 5. Live RPC Benchmark
  const benchRes = await fetch(`${baseUrl}/api/rpc-benchmark`);
  assert.equal(benchRes.status, 200);
  const bench = await benchRes.json();
  assert.ok(Array.isArray(bench.endpoints));
  const devnetEp = bench.endpoints.find((e) => e.network === 'devnet');
  assert.ok(devnetEp, 'Devnet endpoint should exist in benchmark');
  assert.equal(devnetEp.ok, true);
  assert.ok(devnetEp.slot > 0);

  // 6. Live Devnet & Mainnet (USDC local fee market) Priority Fees
  const feesRes = await fetch(`${baseUrl}/api/priority-fees?network=devnet`);
  assert.equal(feesRes.status, 200);
  const fees = await feesRes.json();
  assert.equal(fees.network, 'devnet');
  assert.ok(Array.isArray(fees.tiers) && fees.tiers.length === 3);

  const mainnetFeesRes = await fetch(`${baseUrl}/api/priority-fees?network=mainnet&account=usdc`);
  assert.equal(mainnetFeesRes.status, 200);
  const mainnetFees = await mainnetFeesRes.json();
  assert.equal(mainnetFees.network, 'mainnet');
  assert.equal(mainnetFees.feeScopeLabel, 'USDC Local Fee Market');
  assert.ok(mainnetFees.sampleCount > 0);

  // 6b. Built-in diagnostic demo endpoint
  const demoRes = await fetch(`${baseUrl}/api/demo-error-tx`);
  assert.equal(demoRes.status, 200);
  const demo = await demoRes.json();
  assert.equal(demo.isSample, true);
  assert.ok(demo.logAnalysis.diagnostics.length >= 3);

  // 7. Live Devnet Latest Transaction Inspection + direct /api/tx/:signature check
  const txRes = await fetch(`${baseUrl}/api/latest-tx?network=devnet`);
  assert.equal(txRes.status, 200);
  const tx = await txRes.json();
  assert.equal(tx.network, 'devnet');
  assert.ok(typeof tx.signature === 'string' && tx.signature.length > 30);
  assert.ok(['success', 'failed'].includes(tx.status));
  assert.ok(Array.isArray(tx.instructions));
  assert.ok(tx.logAnalysis && Array.isArray(tx.logAnalysis.entries));

  const directTxRes = await fetch(`${baseUrl}/api/tx/${tx.signature}?network=devnet`);
  assert.equal(directTxRes.status, 200);
  const directTx = await directTxRes.json();
  assert.equal(directTx.signature, tx.signature);
  assert.equal(directTx.network, 'devnet');

  // 8. Live Devnet Account Inspection on user's newly generated public wallet
  const acctRes = await fetch(`${baseUrl}/api/account/${SAMPLE_PUBLIC_ADDRESS}?network=devnet`);
  assert.equal(acctRes.status, 200);
  const acct = await acctRes.json();
  assert.equal(acct.address, SAMPLE_PUBLIC_ADDRESS);
  assert.equal(acct.network, 'devnet');
  assert.equal(typeof acct.lamports, 'number');
  assert.ok(Array.isArray(acct.tokens));
  assert.ok(Array.isArray(acct.recentSignatures));
});
