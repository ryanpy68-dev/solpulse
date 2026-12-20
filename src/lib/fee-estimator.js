import {
  LAMPORTS_PER_SOL,
  resolveNetworkUrl,
  rpcCall,
  TOKEN_PROGRAM_ID,
  validateSolanaAddress,
} from './rpc-client.js';

export const PRIORITY_FEE_TIERS = [
  { id: 'transfer', label: 'Simple Transfer / Memo', computeUnits: 200_000 },
  { id: 'defi', label: 'DeFi Swap / Mint', computeUnits: 400_000 },
  { id: 'heavy', label: 'Max Compute Budget', computeUnits: 1_400_000 },
];

export const FEE_MARKET_PRESETS = {
  global: {
    id: 'global',
    label: 'All Slots (Global Min)',
    accounts: [],
  },
  usdc: {
    id: 'usdc',
    label: 'USDC Local Fee Market',
    accounts: ['EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v'],
  },
  token: {
    id: 'token',
    label: 'SPL Token Program',
    accounts: [TOKEN_PROGRAM_ID],
  },
};

export function percentile(sortedValues, p) {
  if (!sortedValues.length) return 0;
  if (sortedValues.length === 1) return sortedValues[0];
  const idx = (p / 100) * (sortedValues.length - 1);
  const lower = Math.floor(idx);
  const upper = Math.ceil(idx);
  if (lower === upper) return sortedValues[lower];
  const weight = idx - lower;
  return Math.round(sortedValues[lower] * (1 - weight) + sortedValues[upper] * weight);
}

export function buildPriorityFeeSnippet(microLamportsPerCu, cuLimit = 200_000) {
  const safePrice = Math.max(0, Math.round(Number(microLamportsPerCu) || 0));
  const safeLimit = Math.max(5_000, Math.min(1_400_000, Math.round(Number(cuLimit) || 200_000)));
  return [
    "import { ComputeBudgetProgram } from '@solana/web3.js';",
    '',
    'tx.add(',
    `  ComputeBudgetProgram.setComputeUnitLimit({ units: ${safeLimit} }),`,
    `  ComputeBudgetProgram.setComputeUnitPrice({ microLamports: ${safePrice} }),`,
    ');',
  ].join('\n');
}

export function computePriorityFeeStats(rawSamples = []) {
  const fees = rawSamples
    .map((entry) =>
      typeof entry === 'number' ? entry : Number(entry?.prioritizationFee ?? NaN),
    )
    .filter((value) => Number.isFinite(value) && value >= 0)
    .sort((a, b) => a - b);

  const nonZeroFees = fees.filter((value) => value > 0);
  const nonZeroSampleCount = nonZeroFees.length;
  const activePool = nonZeroSampleCount > 0 ? nonZeroFees : fees;
  const naiveMean =
    nonZeroSampleCount > 0
      ? Math.round(nonZeroFees.reduce((sum, v) => sum + v, 0) / nonZeroSampleCount)
      : 0;

  if (fees.length === 0) {
    return {
      sampleCount: 0,
      nonZeroSampleCount: 0,
      naiveMean: 0,
      skewRatio: 0,
      min: 0,
      p25: 0,
      p50: 0,
      p75: 0,
      p90: 0,
      max: 0,
      unit: 'microLamports/CU',
      tiers: PRIORITY_FEE_TIERS.map((tier) => ({
        ...tier,
        estimates: {
          p25: { lamports: 0, sol: 0 },
          p50: { lamports: 0, sol: 0 },
          p75: { lamports: 0, sol: 0 },
          p90: { lamports: 0, sol: 0 },
        },
      })),
      snippets: {
        p50: buildPriorityFeeSnippet(0, 200_000),
        p75: buildPriorityFeeSnippet(0, 200_000),
        p90: buildPriorityFeeSnippet(0, 200_000),
      },
      baseSignatureFeeLamports: 5000,
      baseSignatureFeeSol: 0.000005,
    };
  }

  const p25 = percentile(activePool, 25);
  const p50 = percentile(activePool, 50);
  const p75 = percentile(activePool, 75);
  const p90 = percentile(activePool, 90);
  const skewRatio = p50 > 0 && naiveMean > 0 ? Number((naiveMean / p50).toFixed(1)) : 0;

  const toCost = (microLamportsPerCu, cu) => {
    const lamports = Math.ceil((microLamportsPerCu * cu) / 1_000_000);
    return {
      lamports,
      sol: Number((lamports / LAMPORTS_PER_SOL).toFixed(9)),
    };
  };

  return {
    sampleCount: fees.length,
    nonZeroSampleCount,
    naiveMean,
    skewRatio,
    min: activePool[0],
    p25,
    p50,
    p75,
    p90,
    max: activePool[activePool.length - 1],
    unit: 'microLamports/CU',
    baseSignatureFeeLamports: 5000,
    baseSignatureFeeSol: 0.000005,
    tiers: PRIORITY_FEE_TIERS.map((tier) => ({
      ...tier,
      estimates: {
        p25: toCost(p25, tier.computeUnits),
        p50: toCost(p50, tier.computeUnits),
        p75: toCost(p75, tier.computeUnits),
        p90: toCost(p90, tier.computeUnits),
      },
    })),
    snippets: {
      p50: buildPriorityFeeSnippet(p50, 200_000),
      p75: buildPriorityFeeSnippet(p75, 200_000),
      p90: buildPriorityFeeSnippet(p90, 200_000),
    },
  };
}

export async function estimatePriorityFees(network = 'devnet', accountOrPreset = null) {
  const { network: resolvedNetwork, url } = resolveNetworkUrl(network);
  const rawScope =
    accountOrPreset !== null && accountOrPreset !== undefined && String(accountOrPreset).trim() !== ''
      ? String(accountOrPreset).trim()
      : resolvedNetwork === 'mainnet'
        ? 'usdc'
        : 'global';

  const presetKey = rawScope.toLowerCase();
  let feeScopeLabel;
  let scopedAccounts;

  if (FEE_MARKET_PRESETS[presetKey]) {
    feeScopeLabel = FEE_MARKET_PRESETS[presetKey].label;
    scopedAccounts = FEE_MARKET_PRESETS[presetKey].accounts;
  } else {
    const validAccount = validateSolanaAddress(rawScope);
    feeScopeLabel = `Account: ${validAccount.slice(0, 6)}...${validAccount.slice(-4)}`;
    scopedAccounts = [validAccount];
  }

  const params = scopedAccounts.length > 0 ? [scopedAccounts] : [];
  const { result, latencyMs } = await rpcCall(url, 'getRecentPrioritizationFees', params);
  const stats = computePriorityFeeStats(Array.isArray(result) ? result : []);

  return {
    network: resolvedNetwork,
    endpoint: url,
    latencyMs,
    fetchedAt: new Date().toISOString(),
    feeScopeLabel,
    scopedAccounts,
    ...stats,
  };
}
