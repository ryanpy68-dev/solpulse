import {
  ComputeBudgetProgram,
  PublicKey,
  Transaction,
  TransactionInstruction,
} from '@solana/web3.js';
import {
  LAMPORTS_PER_SOL,
  MEMO_PROGRAM_ID,
  resolveNetworkUrl,
  rpcCall,
  ValidationError,
} from './rpc-client.js';
import { buildPriorityFeeSnippet } from './fee-estimator.js';
import { parseProgramLogs } from './log-analyzer.js';
import { getLatestSampleTransaction } from './inspector.js';

export function buildComputeLimitSnippet(recommendedUnits, microLamports = 5000) {
  return buildPriorityFeeSnippet(microLamports, recommendedUnits);
}

export async function simulateBase64Transaction(base64Tx, network = 'devnet', idlJson = null) {
  if (!base64Tx || typeof base64Tx !== 'string') {
    throw new ValidationError('Base64 serialized transaction is required.');
  }
  const trimmed = base64Tx.trim().replace(/\s+/g, '');
  if (trimmed.length < 32 || trimmed.length > 16_384 || !/^[A-Za-z0-9+/]+={0,2}$/.test(trimmed)) {
    throw new ValidationError('Invalid Base64 transaction payload.');
  }
  const decoded = Buffer.from(trimmed, 'base64');
  if (decoded.length < 64) {
    throw new ValidationError('Decoded transaction payload is too short to be a valid Solana transaction.');
  }

  const { network: resolvedNetwork, url } = resolveNetworkUrl(network);
  const { result, latencyMs } = await rpcCall(url, 'simulateTransaction', [
    trimmed,
    {
      encoding: 'base64',
      sigVerify: false,
      replaceRecentBlockhash: true,
      commitment: 'confirmed',
    },
  ]);

  const value = result?.value || {};
  const unitsConsumed = typeof value.unitsConsumed === 'number' ? value.unitsConsumed : 0;
  const defaultBudget = 200_000;
  const recommendedCuLimit =
    unitsConsumed > 0
      ? Math.min(1_400_000, Math.max(5_000, Math.ceil((unitsConsumed * 1.15) / 1000) * 1000))
      : defaultBudget;
  const cuSavingsPct =
    unitsConsumed > 0 && recommendedCuLimit < defaultBudget
      ? Number((((defaultBudget - recommendedCuLimit) / defaultBudget) * 100).toFixed(1))
      : 0;

  const feeLamports = typeof value.fee === 'number' ? value.fee : 5000;
  const logAnalysis = parseProgramLogs(Array.isArray(value.logs) ? value.logs : [], idlJson);

  return {
    network: resolvedNetwork,
    endpoint: url,
    latencyMs,
    status: value.err ? 'failed' : 'success',
    error: value.err || null,
    unitsConsumed,
    defaultCuBudget: defaultBudget,
    recommendedCuLimit,
    cuSavingsPct,
    feeLamports,
    feeSol: Number((feeLamports / LAMPORTS_PER_SOL).toFixed(9)),
    replacementBlockhash: value.replacementBlockhash?.blockhash || null,
    snippet: buildComputeLimitSnippet(recommendedCuLimit, 5000),
    logAnalysis,
    simulatedAt: new Date().toISOString(),
  };
}

export async function buildAndSimulateDevnetDemo(
  memoText = 'SolPulse dry-run CU profiler check',
  idlJson = null,
) {
  const safeMemo = String(memoText || 'SolPulse dry-run CU profiler check').trim().slice(0, 160);
  const liveSample = await getLatestSampleTransaction('devnet');
  const fundedDelta =
    liveSample.solDeltas.find((d) => d.postSol > 0.001) || liveSample.solDeltas[0];

  if (!fundedDelta?.account) {
    throw new Error('Could not locate a funded Devnet fee-payer reference from recent blocks.');
  }

  const feePayer = new PublicKey(fundedDelta.account);
  const tx = new Transaction({
    feePayer,
    recentBlockhash: '11111111111111111111111111111111',
  });
  tx.add(
    ComputeBudgetProgram.setComputeUnitLimit({ units: 200_000 }),
    ComputeBudgetProgram.setComputeUnitPrice({ microLamports: 1000 }),
    new TransactionInstruction({
      keys: [],
      programId: new PublicKey(MEMO_PROGRAM_ID),
      data: Buffer.from(safeMemo, 'utf8'),
    }),
  );

  const base64Tx = tx
    .serialize({ requireAllSignatures: false, verifySignatures: false })
    .toString('base64');

  const sim = await simulateBase64Transaction(base64Tx, 'devnet', idlJson);
  return {
    mode: 'live-devnet-dry-run',
    zeroSolSpent: true,
    feePayerUsed: feePayer.toBase58(),
    memoText: safeMemo,
    base64Tx,
    ...sim,
  };
}
