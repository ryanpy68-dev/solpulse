import test from 'node:test';
import assert from 'node:assert/strict';
import {
  benchmarkCustomRpc,
  buildPriorityFeeSnippet,
  computePriorityFeeStats,
  getProgramLabel,
  getSampleDiagnosticTransaction,
  parseProgramLogs,
  SAMPLE_ANCHOR_IDL,
  simulateBase64Transaction,
  validateSolanaAddress,
  validateTransactionSignature,
  ValidationError,
} from '../src/solana-rpc.js';

const SAMPLE_PUBLIC_ADDRESS = 'ChYmJUVw9UKqDPN6X3euocfsu5ENd4jAMXUKm5TN9DZG';

test('parseProgramLogs builds nested CPI call-tree, CU flame share %, and diagnoses runtime errors', () => {
  const logs = [
    'Program ComputeBudget111111111111111111111111111111 invoke [1]',
    'Program ComputeBudget111111111111111111111111111111 consumed 150 of 200000 compute units',
    'Program ComputeBudget111111111111111111111111111111 success',
    'Program JUP6LkbZbjS1jKKwapdHNy74zcZ3tLUZoi5QNyVTaV4 invoke [1]',
    'Program TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA invoke [2]',
    'Program TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA consumed 4250 of 190000 compute units',
    'Program TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA success',
    'Transfer: insufficient lamports 1000, need 2039280',
    'Program JUP6LkbZbjS1jKKwapdHNy74zcZ3tLUZoi5QNyVTaV4 consumed 160000 of 199850 compute units',
    'Program JUP6LkbZbjS1jKKwapdHNy74zcZ3tLUZoi5QNyVTaV4 failed: custom program error: 0x1770',
    'Program JUP6LkbZbjS1jKKwapdHNy74zcZ3tLUZoi5QNyVTaV4 failed: exceeded CUs meter at BPF instruction',
  ];

  const parsed = parseProgramLogs(logs);
  assert.equal(parsed.totalLines, 11);
  assert.equal(parsed.cpiTree.length, 3);
  assert.equal(parsed.cpiTree[1].depth, 1);
  assert.equal(parsed.cpiTree[2].depth, 2);
  assert.equal(parsed.cpiTree[2].programName, 'SPL Token Program');
  assert.equal(parsed.cpiTree[1].status, 'failed');
  assert.ok(parsed.totalMeasuredCu > 0);
  assert.ok(parsed.cpiTree[1].sharePct > 90);

  const diagCodes = parsed.diagnostics.map((d) => d.code);
  assert.ok(diagCodes.includes('INSUFFICIENT_LAMPORTS'));
  assert.ok(diagCodes.includes('CUSTOM_PROGRAM_ERROR'));
  assert.ok(diagCodes.includes('EXCEEDED_COMPUTE_UNITS'));

  // With Anchor IDL loaded, 0x1770 (6000) resolves to exact Rust error variant
  const idlParsed = parseProgramLogs(logs, SAMPLE_ANCHOR_IDL);
  const customDiag = idlParsed.diagnostics.find((d) => d.code === 'CUSTOM_PROGRAM_ERROR');
  assert.equal(customDiag.idlMatched, true);
  assert.equal(customDiag.idlErrorName, 'InsufficientCollateral');
  assert.match(customDiag.titleEn, /InsufficientCollateral/);
});

test('computePriorityFeeStats calculates skewRatio, CU tier costs, and web3.js snippets', () => {
  const emptyStats = computePriorityFeeStats([]);
  assert.equal(emptyStats.sampleCount, 0);
  assert.equal(emptyStats.skewRatio, 0);
  assert.equal(emptyStats.tiers.length, 3);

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
  assert.equal(stats.p50, 700);
  assert.ok(stats.naiveMean > 100_000);
  assert.ok(stats.skewRatio > 100);

  const transferTier = stats.tiers.find((t) => t.id === 'transfer');
  assert.equal(transferTier.estimates.p50.lamports, 140);
  assert.equal(transferTier.estimates.p50.sol, 0.00000014);

  const snippet = buildPriorityFeeSnippet(700, 16000);
  assert.match(snippet, /setComputeUnitLimit\(\{ units: 16000 \}\)/);
  assert.match(snippet, /setComputeUnitPrice\(\{ microLamports: 700 \}\)/);
});

test('validators reject malformed addresses, signatures, custom RPC schemes, and base64 payloads', async () => {
  assert.equal(getProgramLabel(null), 'Unknown Program');
  assert.equal(getProgramLabel('11111111111111111111111111111111'), 'System Program');
  assert.equal(validateSolanaAddress(SAMPLE_PUBLIC_ADDRESS), SAMPLE_PUBLIC_ADDRESS);
  assert.throws(() => validateSolanaAddress(''), ValidationError);
  assert.throws(() => validateSolanaAddress('not-a-valid-solana-pubkey'), ValidationError);
  assert.throws(() => validateTransactionSignature('short-sig'), ValidationError);

  await assert.rejects(() => benchmarkCustomRpc('ftp://api.devnet.solana.com'), ValidationError);
  await assert.rejects(() => benchmarkCustomRpc('file:///etc/passwd'), ValidationError);
  await assert.rejects(() => simulateBase64Transaction('!!!invalid-base64!!!'), ValidationError);
  await assert.rejects(() => simulateBase64Transaction('AAAA'), ValidationError);

  const demo = getSampleDiagnosticTransaction(SAMPLE_ANCHOR_IDL);
  assert.equal(demo.isSample, true);
  assert.ok(demo.logAnalysis.cpiTree.length >= 4);
  assert.ok(demo.logAnalysis.diagnostics.some((d) => d.idlMatched === true));
});
