import { Keypair, PublicKey } from '@solana/web3.js';
import bs58 from 'bs58';

export const LAMPORTS_PER_SOL = 1_000_000_000;
export const TOKEN_PROGRAM_ID = 'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA';
export const TOKEN_2022_PROGRAM_ID = 'TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb';

export const NETWORKS = {
  devnet: 'https://api.devnet.solana.com',
  testnet: 'https://api.testnet.solana.com',
  mainnet: 'https://api.mainnet-beta.solana.com',
};

export const BENCHMARK_ENDPOINTS = [
  {
    id: 'devnet-official',
    label: 'Solana Devnet (Official)',
    network: 'devnet',
    url: NETWORKS.devnet,
  },
  {
    id: 'testnet-official',
    label: 'Solana Testnet (Official)',
    network: 'testnet',
    url: NETWORKS.testnet,
  },
  {
    id: 'mainnet-official',
    label: 'Solana Mainnet-Beta (Official)',
    network: 'mainnet',
    url: NETWORKS.mainnet,
  },
];

export const KNOWN_PROGRAMS = {
  '11111111111111111111111111111111': 'System Program',
  ComputeBudget111111111111111111111111111111: 'Compute Budget Program',
  [TOKEN_PROGRAM_ID]: 'SPL Token Program',
  [TOKEN_2022_PROGRAM_ID]: 'SPL Token-2022 Program',
  ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL: 'Associated Token Program',
  MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr: 'Memo Program v2',
  Memo1UhkJRfHyvLMcVucJwxXeuD728EqVDDwQDxFMNo: 'Memo Program v1',
  Vote111111111111111111111111111111111111111: 'Vote Program',
  Stake11111111111111111111111111111111111111: 'Stake Program',
  SysvarRent111111111111111111111111111111111: 'Sysvar Rent',
  JUP6LkbZbjS1jKKwapdHNy74zcZ3tLUZoi5QNyVTaV4: 'Jupiter v6 Aggregator',
  whirLbMiicVdio4qvUfM5KAg6Ct8VwpYzGff3uctyCc: 'Orca Whirlpool',
  '675kPX9MHTjS2zt1qfr1NYHuzeLXfQM9H24wFSUt1Mp8': 'Raydium AMM v4',
};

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
};

export class ValidationError extends Error {
  constructor(message) {
    super(message);
    this.name = 'ValidationError';
    this.statusCode = 400;
  }
}

export class NotFoundError extends Error {
  constructor(message) {
    super(message);
    this.name = 'NotFoundError';
    this.statusCode = 404;
  }
}

export function resolveNetworkUrl(network = 'devnet') {
  const normalized = String(network || 'devnet').toLowerCase().trim();
  const url = NETWORKS[normalized];
  if (!url) {
    throw new ValidationError(
      `Unsupported network "${network}". Use one of: ${Object.keys(NETWORKS).join(', ')}`,
    );
  }
  return { network: normalized, url };
}

export function validateSolanaAddress(address) {
  if (!address || typeof address !== 'string') {
    throw new ValidationError('Solana address is required.');
  }
  const trimmed = address.trim();
  try {
    const pk = new PublicKey(trimmed);
    return pk.toBase58();
  } catch {
    throw new ValidationError(`Invalid Solana Base58 address: "${trimmed}"`);
  }
}

export function validateTransactionSignature(signature) {
  if (!signature || typeof signature !== 'string') {
    throw new ValidationError('Transaction signature is required.');
  }
  const trimmed = signature.trim();
  try {
    const decoded = bs58.decode(trimmed);
    if (decoded.length !== 64) {
      throw new ValidationError(
        `Invalid Solana transaction signature length (${decoded.length} bytes; expected 64 bytes).`,
      );
    }
    return trimmed;
  } catch (err) {
    if (err instanceof ValidationError) throw err;
    throw new ValidationError(`Invalid Base58 transaction signature: "${trimmed}"`);
  }
}

export async function rpcCall(url, method, params = [], timeoutMs = 10_000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const startedAt = performance.now();

  try {
    const response = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        method,
        params,
      }),
      signal: controller.signal,
    });

    const latencyMs = Math.round(performance.now() - startedAt);
    if (!response.ok) {
      const text = await response.text().catch(() => '');
      const err = new Error(`RPC HTTP ${response.status} from ${url}: ${text.slice(0, 180)}`);
      err.httpStatus = response.status;
      err.statusCode = response.status === 429 ? 429 : 502;
      throw err;
    }

    const payload = await response.json();
    if (payload.error) {
      const err = new Error(`RPC error (${payload.error.code}): ${payload.error.message}`);
      err.rpcCode = payload.error.code;
      err.statusCode = 502;
      throw err;
    }

    return {
      result: payload.result,
      latencyMs,
      endpoint: url,
    };
  } catch (err) {
    if (err.name === 'AbortError') {
      const timeoutErr = new Error(`RPC timeout after ${timeoutMs}ms calling ${method} on ${url}`);
      timeoutErr.statusCode = 504;
      throw timeoutErr;
    }
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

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
      baseSignatureFeeLamports: 5000,
      baseSignatureFeeSol: 0.000005,
    };
  }

  const stats = {
    sampleCount: fees.length,
    nonZeroSampleCount,
    naiveMean,
    min: activePool[0],
    p25: percentile(activePool, 25),
    p50: percentile(activePool, 50),
    p75: percentile(activePool, 75),
    p90: percentile(activePool, 90),
    max: activePool[activePool.length - 1],
    unit: 'microLamports/CU',
    baseSignatureFeeLamports: 5000,
    baseSignatureFeeSol: 0.000005,
  };

  const toCost = (microLamportsPerCu, cu) => {
    const lamports = Math.ceil((microLamportsPerCu * cu) / 1_000_000);
    return {
      lamports,
      sol: Number((lamports / LAMPORTS_PER_SOL).toFixed(9)),
    };
  };

  stats.tiers = PRIORITY_FEE_TIERS.map((tier) => ({
    ...tier,
    estimates: {
      p25: toCost(stats.p25, tier.computeUnits),
      p50: toCost(stats.p50, tier.computeUnits),
      p75: toCost(stats.p75, tier.computeUnits),
      p90: toCost(stats.p90, tier.computeUnits),
    },
  }));

  return stats;
}

export async function benchmarkSingleEndpoint(target) {
  try {
    const [slotSettled, epochSettled, perfSettled] = await Promise.allSettled([
      rpcCall(target.url, 'getSlot', [{ commitment: 'confirmed' }], 9000),
      rpcCall(target.url, 'getEpochInfo', [{ commitment: 'confirmed' }], 9000),
      rpcCall(target.url, 'getRecentPerformanceSamples', [3], 9000),
    ]);

    if (slotSettled.status === 'rejected') {
      throw slotSettled.reason;
    }

    const latencies = [slotSettled.value.latencyMs];
    let epochNum = null;
    let epochProgressPct = null;
    if (epochSettled.status === 'fulfilled') {
      latencies.push(epochSettled.value.latencyMs);
      const epoch = epochSettled.value.result || {};
      epochNum = epoch.epoch ?? null;
      epochProgressPct =
        epoch.slotsInEpoch > 0
          ? Number(((epoch.slotIndex / epoch.slotsInEpoch) * 100).toFixed(2))
          : 0;
    }

    let tps = null;
    if (perfSettled.status === 'fulfilled') {
      latencies.push(perfSettled.value.latencyMs);
      const samples = Array.isArray(perfSettled.value.result) ? perfSettled.value.result : [];
      const validSample = samples.find((s) => s && s.samplePeriodSecs > 0 && s.numTransactions > 0);
      tps = validSample
        ? Math.round(validSample.numTransactions / validSample.samplePeriodSecs)
        : 0;
    }

    const avgLatencyMs = Math.round(
      latencies.reduce((sum, ms) => sum + ms, 0) / latencies.length,
    );

    return {
      id: target.id,
      label: target.label,
      network: target.network,
      endpoint: target.url,
      ok: true,
      latencyMs: avgLatencyMs,
      slot: slotSettled.value.result,
      epoch: epochNum,
      epochProgressPct,
      tps,
      error: null,
    };
  } catch (err) {
    return {
      id: target.id,
      label: target.label,
      network: target.network,
      endpoint: target.url,
      ok: false,
      latencyMs: null,
      slot: null,
      epoch: null,
      epochProgressPct: null,
      tps: null,
      error: err.message,
    };
  }
}

export async function benchmarkRpcs() {
  const results = await Promise.all(BENCHMARK_ENDPOINTS.map(benchmarkSingleEndpoint));
  return {
    checkedAt: new Date().toISOString(),
    endpoints: results,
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

export function getProgramLabel(programId) {
  if (!programId || typeof programId !== 'string') {
    return 'Unknown Program';
  }
  return KNOWN_PROGRAMS[programId] || `${programId.slice(0, 6)}...${programId.slice(-4)}`;
}

export function parseProgramLogs(logMessages = []) {
  const entries = [];
  const programStack = [];
  const invocations = [];
  const computeByProgram = [];
  const diagnostics = [];
  const seenDiagKeys = new Set();

  const addDiag = (severity, code, titleEn, titleVi, hintEn, hintVi, lineIndex) => {
    const key = `${code}:${titleEn}`;
    if (seenDiagKeys.has(key)) return;
    seenDiagKeys.add(key);
    diagnostics.push({
      severity,
      code,
      titleEn,
      titleVi,
      hintEn,
      hintVi,
      lineIndex,
    });
  };

  for (let i = 0; i < logMessages.length; i += 1) {
    const raw = String(logMessages[i] ?? '');
    let type = 'info';
    let programId = programStack[programStack.length - 1] || null;

    const invokeMatch = raw.match(/^Program (\S+) invoke \[(\d+)\]/);
    const successMatch = raw.match(/^Program (\S+) success$/);
    const failedMatch = raw.match(/^Program (\S+) failed: (.+)$/);
    const consumedMatch = raw.match(/^Program (\S+) consumed (\d+) of (\d+) compute units$/);
    const dataMatch = raw.match(/^Program data: (.+)$/);

    if (invokeMatch) {
      type = 'invoke';
      programId = invokeMatch[1];
      const depth = Number(invokeMatch[2]);
      programStack.push(programId);
      invocations.push({
        programId,
        programName: getProgramLabel(programId),
        depth,
        lineIndex: i,
      });
    } else if (successMatch) {
      type = 'success';
      programId = successMatch[1];
      if (programStack.length) programStack.pop();
    } else if (failedMatch) {
      type = 'error';
      programId = failedMatch[1];
      if (programStack.length) programStack.pop();
    } else if (consumedMatch) {
      type = 'compute';
      programId = consumedMatch[1];
      computeByProgram.push({
        programId,
        programName: getProgramLabel(programId),
        consumed: Number(consumedMatch[2]),
        limit: Number(consumedMatch[3]),
      });
    } else if (dataMatch) {
      type = 'data';
    } else if (/\b(failed|error|panicked|insufficient|exceeded)\b/i.test(raw)) {
      type = 'error';
    }

    // Diagnose common Solana runtime & program failures
    const insuffMatch = raw.match(/insufficient lamports (\d+), need (\d+)/i);
    if (insuffMatch) {
      const have = Number(insuffMatch[1]);
      const need = Number(insuffMatch[2]);
      addDiag(
        'error',
        'INSUFFICIENT_LAMPORTS',
        `Insufficient SOL: has ${have} lamports, needs ${need} lamports`,
        `Thiếu SOL để trả phí/rent: hiện có ${have} lamports, cần ${need} lamports`,
        'Fund the fee-payer or account with extra SOL (transfer or Devnet airdrop) to cover rent + transfer amount.',
        'Nạp thêm SOL vào ví trả phí để đủ số dư giao dịch và rent-exempt.',
        i,
      );
    } else if (/insufficient funds/i.test(raw)) {
      addDiag(
        'error',
        'INSUFFICIENT_FUNDS',
        'Insufficient token or SOL balance for instruction',
        'Số dư token hoặc SOL không đủ để thực hiện lệnh',
        'Check token balance and verify source token account mint/owner.',
        'Kiểm tra lại số dư token và đúng địa chỉ token account nguồn.',
        i,
      );
    }

    const customErrMatch = raw.match(/custom program error:\s*(0x[0-9a-fA-F]+)/i);
    if (customErrMatch) {
      const hex = customErrMatch[1];
      const decimal = Number.parseInt(hex, 16);
      const isAnchorError = decimal >= 6000;
      addDiag(
        'error',
        'CUSTOM_PROGRAM_ERROR',
        `Program returned custom error ${hex} (${decimal})${isAnchorError ? ' [Likely Anchor IDL Error]' : ''}`,
        `Program trả về mã lỗi ${hex} (${decimal})${isAnchorError ? ' [Thường là lỗi Anchor >= 6000]' : ''}`,
        isAnchorError
          ? `Look up code ${decimal} in the program's Anchor IDL errors section or source #[error_code] enum.`
          : `Check the invoked program's error enum (e.g. SPL Token error #${decimal}) for exact constraint violation.`,
        isAnchorError
          ? `Tra mã lỗi ${decimal} trong file Anchor IDL (mục errors) hoặc enum #[error_code] của smart contract.`
          : `Kiểm tra enum lỗi của program được gọi (ví dụ SPL Token mã #${decimal}).`,
        i,
      );
    }

    if (/exceeded CUs meter|computational budget exceeded/i.test(raw)) {
      addDiag(
        'error',
        'EXCEEDED_COMPUTE_UNITS',
        'Transaction exceeded Compute Unit (CU) limit',
        'Giao dịch vượt quá giới hạn Compute Unit (CU)',
        'Prepend ComputeBudgetProgram.setComputeUnitLimit({ units: 400_000 }) or optimize instruction/CPI loops.',
        'Thêm lệnh ComputeBudgetProgram.setComputeUnitLimit để nâng trần CU hoặc tối ưu vòng lặp/CPI.',
        i,
      );
    }

    if (/Blockhash not found/i.test(raw)) {
      addDiag(
        'error',
        'BLOCKHASH_NOT_FOUND',
        'Recent blockhash expired or not found on RPC node',
        'Blockhash đã hết hạn (~60-90 giây) hoặc RPC chưa đồng bộ',
        'Fetch a fresh getLatestBlockhash with confirmed commitment and retry using lastValidBlockHeight.',
        'Lấy lại blockhash mới (commitment confirmed) và gửi lại trong khung lastValidBlockHeight.',
        i,
      );
    }

    if (/AccountNotFound|Attempt to debit an account but found no record of a prior credit/i.test(raw)) {
      addDiag(
        'error',
        'ACCOUNT_NOT_FOUND',
        'Referenced account does not exist or has 0 lamports on this cluster',
        'Tài khoản chưa tồn tại hoặc chưa từng có SOL trên mạng này',
        'Verify you are on the right cluster (devnet vs mainnet) and ensure PDAs/ATAs are initialized first.',
        'Kiểm tra đúng mạng (devnet vs mainnet) và đảm bảo PDA/ATA đã được khởi tạo trước.',
        i,
      );
    }

    if (/InvalidAccountData/i.test(raw)) {
      addDiag(
        'error',
        'INVALID_ACCOUNT_DATA',
        'Account data failed deserialization or discriminator check',
        'Dữ liệu tài khoản không khớp cấu trúc hoặc sai account',
        'Verify account order, owner program, and whether the account was initialized by the expected program.',
        'Kiểm tra lại thứ tự accounts truyền vào instruction và owner của tài khoản.',
        i,
      );
    }

    entries.push({
      index: i,
      type,
      programId,
      programName: programId ? getProgramLabel(programId) : null,
      raw,
    });
  }

  return {
    totalLines: entries.length,
    invocations,
    computeByProgram,
    diagnostics,
    entries,
  };
}

export async function inspectAccount(address, network = 'devnet') {
  const validAddress = validateSolanaAddress(address);
  const { network: resolvedNetwork, url } = resolveNetworkUrl(network);

  const [balRes, infoRes, tokRes, tok2022Res, sigRes] = await Promise.allSettled([
    rpcCall(url, 'getBalance', [validAddress, { commitment: 'confirmed' }]),
    rpcCall(url, 'getAccountInfo', [validAddress, { encoding: 'jsonParsed', commitment: 'confirmed' }]),
    rpcCall(url, 'getParsedTokenAccountsByOwner', [
      validAddress,
      { programId: TOKEN_PROGRAM_ID },
      { commitment: 'confirmed' },
    ]),
    rpcCall(url, 'getParsedTokenAccountsByOwner', [
      validAddress,
      { programId: TOKEN_2022_PROGRAM_ID },
      { commitment: 'confirmed' },
    ]),
    rpcCall(url, 'getSignaturesForAddress', [validAddress, { limit: 10 }]),
  ]);

  if (balRes.status === 'rejected') {
    throw balRes.reason;
  }

  const lamports = balRes.value.result?.value ?? 0;
  const accountInfo = infoRes.status === 'fulfilled' ? infoRes.value.result?.value : null;

  const extractTokens = (settled, programLabel) => {
    if (settled.status !== 'fulfilled') return [];
    const list = settled.value.result?.value || [];
    return list.map((item) => {
      const info = item?.account?.data?.parsed?.info || {};
      const tokenAmt = info.tokenAmount || {};
      return {
        tokenAccount: item.pubkey,
        program: programLabel,
        mint: info.mint || 'unknown',
        amount: tokenAmt.uiAmountString ?? String(tokenAmt.uiAmount ?? '0'),
        decimals: tokenAmt.decimals ?? 0,
      };
    });
  };

  const tokens = [
    ...extractTokens(tokRes, 'SPL Token'),
    ...extractTokens(tok2022Res, 'Token-2022'),
  ];

  const recentSignatures =
    sigRes.status === 'fulfilled' && Array.isArray(sigRes.value.result)
      ? sigRes.value.result.map((s) => ({
          signature: s.signature,
          slot: s.slot,
          blockTime: s.blockTime ? new Date(s.blockTime * 1000).toISOString() : null,
          status: s.err ? 'failed' : 'success',
          confirmationStatus: s.confirmationStatus || 'confirmed',
        }))
      : [];

  return {
    address: validAddress,
    network: resolvedNetwork,
    endpoint: url,
    latencyMs: balRes.value.latencyMs,
    lamports,
    solBalance: Number((lamports / LAMPORTS_PER_SOL).toFixed(9)),
    existsOnChain: Boolean(accountInfo) || lamports > 0,
    ownerProgram: accountInfo?.owner || '11111111111111111111111111111111',
    ownerLabel: getProgramLabel(accountInfo?.owner || '11111111111111111111111111111111'),
    executable: Boolean(accountInfo?.executable),
    spaceBytes: accountInfo?.space ?? null,
    tokenCount: tokens.length,
    tokens,
    recentSignatures,
  };
}

function formatParsedTransaction(tx, signature, resolvedNetwork, url, latencyMs) {
  const meta = tx.meta || {};
  const message = tx.transaction?.message || {};
  const messageKeys = (message.accountKeys || []).map((k) =>
    typeof k === 'string' ? k : k.pubkey,
  );
  const loadedWritable = meta.loadedAddresses?.writable || [];
  const loadedReadonly = meta.loadedAddresses?.readonly || [];
  const accountKeys = [...messageKeys, ...loadedWritable, ...loadedReadonly];
  const preBalances = meta.preBalances || [];
  const postBalances = meta.postBalances || [];

  const solDeltas = accountKeys
    .map((account, idx) => {
      const pre = preBalances[idx] ?? 0;
      const post = postBalances[idx] ?? 0;
      const deltaLamports = post - pre;
      return {
        account,
        preSol: Number((pre / LAMPORTS_PER_SOL).toFixed(9)),
        postSol: Number((post / LAMPORTS_PER_SOL).toFixed(9)),
        deltaLamports,
        deltaSol: Number((deltaLamports / LAMPORTS_PER_SOL).toFixed(9)),
      };
    })
    .filter((d, idx) => idx === 0 || d.deltaLamports !== 0);

  const instructions = (message.instructions || []).map((ix, idx) => {
    const programId = ix.programId || 'unknown';
    const parsedType = ix.parsed?.type || null;
    const parsedInfo = ix.parsed?.info || null;
    let summary = parsedType ? `${parsedType}` : 'raw instruction';
    if (parsedInfo?.lamports !== undefined) {
      summary += ` (${Number(parsedInfo.lamports) / LAMPORTS_PER_SOL} SOL)`;
    } else if (parsedInfo?.amount !== undefined) {
      summary += ` (amount: ${parsedInfo.amount})`;
    }
    return {
      index: idx,
      programId,
      programName: ix.program ? `${ix.program} (${getProgramLabel(programId)})` : getProgramLabel(programId),
      parsedType,
      summary,
      accountsCount: Array.isArray(ix.accounts) ? ix.accounts.length : 0,
    };
  });

  const logAnalysis = parseProgramLogs(meta.logMessages || []);
  const feeLamports = meta.fee ?? 0;

  return {
    signature,
    network: resolvedNetwork,
    endpoint: url,
    latencyMs,
    status: meta.err ? 'failed' : 'success',
    error: meta.err || null,
    version: tx.version ?? 'legacy',
    slot: tx.slot ?? null,
    blockTime: tx.blockTime ?? null,
    blockTimeIso: tx.blockTime ? new Date(tx.blockTime * 1000).toISOString() : null,
    feeLamports,
    feeSol: Number((feeLamports / LAMPORTS_PER_SOL).toFixed(9)),
    computeUnitsConsumed: meta.computeUnitsConsumed ?? null,
    innerInstructionsCount: (meta.innerInstructions || []).reduce(
      (sum, grp) => sum + (grp.instructions?.length || 0),
      0,
    ),
    solDeltas,
    instructions,
    logAnalysis,
  };
}

export async function inspectTransaction(signature, network = 'devnet') {
  const validSig = validateTransactionSignature(signature);
  const { network: resolvedNetwork, url } = resolveNetworkUrl(network);

  const { result: tx, latencyMs } = await rpcCall(url, 'getTransaction', [
    validSig,
    {
      encoding: 'jsonParsed',
      maxSupportedTransactionVersion: 1,
      commitment: 'confirmed',
    },
  ]);

  if (!tx) {
    throw new NotFoundError(
      `Transaction not found on ${resolvedNetwork}. Check that the signature is valid for ${resolvedNetwork} (not mainnet/devnet mismatch) and has not been pruned.`,
    );
  }

  return formatParsedTransaction(tx, validSig, resolvedNetwork, url, latencyMs);
}

export async function getLatestSampleTransaction(network = 'devnet') {
  const { network: resolvedNetwork, url } = resolveNetworkUrl(network);
  const slotRes = await rpcCall(url, 'getSlot', [{ commitment: 'confirmed' }]);
  const tipSlot = slotRes.result;

  const blocksRes = await rpcCall(url, 'getBlocks', [
    Math.max(0, tipSlot - 10),
    tipSlot,
    { commitment: 'confirmed' },
  ]);
  const blockSlots = Array.isArray(blocksRes.result) ? [...blocksRes.result].reverse() : [tipSlot];

  // Devnet/Testnet blocks are small enough to inspect in one full call; Mainnet uses lightweight signature lookup.
  const useFullBlock = resolvedNetwork !== 'mainnet';

  for (const candidateSlot of blockSlots.slice(0, 3)) {
    try {
      const blockRes = await rpcCall(url, 'getBlock', [
        candidateSlot,
        {
          maxSupportedTransactionVersion: 1,
          encoding: 'jsonParsed',
          transactionDetails: useFullBlock ? 'full' : 'signatures',
          rewards: false,
          commitment: 'confirmed',
        },
      ]);

      const block = blockRes.result;
      if (!block) continue;

      if (useFullBlock) {
        const txs = block.transactions || [];
        if (!txs.length) continue;

        const nonVoteTx = txs.find((item) => {
          const ixs = item?.transaction?.message?.instructions || [];
          return ixs.some((ix) => ix.programId !== 'Vote111111111111111111111111111111111111111');
        });
        const chosen = nonVoteTx || txs[txs.length - 1];
        const sig = chosen?.transaction?.signatures?.[0];
        if (!sig) continue;

        return formatParsedTransaction(
          {
            ...chosen,
            slot: candidateSlot,
            blockTime: block.blockTime ?? null,
          },
          sig,
          resolvedNetwork,
          url,
          blockRes.latencyMs,
        );
      }

      const signatures = block.signatures || [];
      if (signatures.length > 0) {
        const sig = signatures[signatures.length - 1];
        return await inspectTransaction(sig, resolvedNetwork);
      }
    } catch {
      // Try earlier block slot if this block was pruned or unavailable
    }
  }

  throw new NotFoundError(
    `Could not find a sample transaction in recent confirmed blocks on ${resolvedNetwork}.`,
  );
}

export function getSampleDiagnosticTransaction() {
  const sampleLogs = [
    'Program ComputeBudget111111111111111111111111111111 invoke [1]',
    'Program ComputeBudget111111111111111111111111111111 success',
    'Program 11111111111111111111111111111111 invoke [1]',
    'Transfer: insufficient lamports 120000, need 2039280',
    'Program 11111111111111111111111111111111 failed: custom program error: 0x1',
    'Program JUP6LkbZbjS1jKKwapdHNy74zcZ3tLUZoi5QNyVTaV4 invoke [1]',
    'Program log: Instruction: Route',
    'Program JUP6LkbZbjS1jKKwapdHNy74zcZ3tLUZoi5QNyVTaV4 consumed 199840 of 200000 compute units',
    'Program JUP6LkbZbjS1jKKwapdHNy74zcZ3tLUZoi5QNyVTaV4 failed: custom program error: 0x1770 (Anchor error)',
    'Program JUP6LkbZbjS1jKKwapdHNy74zcZ3tLUZoi5QNyVTaV4 failed: exceeded CUs meter at BPF instruction',
  ];

  const logAnalysis = parseProgramLogs(sampleLogs);
  return {
    isSample: true,
    sampleLabel: 'Built-in Diagnostic Demo (Simulated Program Failure Logs)',
    signature:
      '5DemoDiagnosticSampleTxSolPulseProgramLogAnalyzer11111111111111111111111111111111111',
    network: 'devnet',
    endpoint: 'built-in://diagnostic-sample',
    latencyMs: 1,
    status: 'failed',
    error: { InstructionError: [1, { Custom: 6000 }] },
    version: 0,
    slot: 535150000,
    blockTime: Math.floor(Date.now() / 1000),
    blockTimeIso: new Date().toISOString(),
    feeLamports: 15000,
    feeSol: 0.000015,
    computeUnitsConsumed: 199840,
    innerInstructionsCount: 2,
    solDeltas: [
      {
        account: 'ChYmJUVw9UKqDPN6X3euocfsu5ENd4jAMXUKm5TN9DZG',
        preSol: 0.05,
        postSol: 0.049985,
        deltaLamports: -15000,
        deltaSol: -0.000015,
      },
    ],
    instructions: [
      {
        index: 0,
        programId: 'ComputeBudget111111111111111111111111111111',
        programName: 'Compute Budget Program',
        parsedType: 'setComputeUnitLimit',
        summary: 'setComputeUnitLimit (200,000 CU)',
        accountsCount: 0,
      },
      {
        index: 1,
        programId: 'JUP6LkbZbjS1jKKwapdHNy74zcZ3tLUZoi5QNyVTaV4',
        programName: 'Jupiter v6 Aggregator',
        parsedType: null,
        summary: 'Route instruction (failed at CU / Anchor 0x1770 check)',
        accountsCount: 6,
      },
    ],
    logAnalysis,
  };
}

export async function runDevnetSandboxTest() {
  const startedAt = performance.now();
  const ephemeralKeypair = Keypair.generate();
  const ephemeralAddress = ephemeralKeypair.publicKey.toBase58();
  const devnetUrl = NETWORKS.devnet;

  const slotCheck = await rpcCall(devnetUrl, 'getSlot', [{ commitment: 'confirmed' }]);

  let airdrop = {
    attempted: true,
    succeeded: false,
    status: 'pending',
    signature: null,
    lamports: 100_000_000,
    note: '',
  };

  try {
    const airdropRes = await rpcCall(
      devnetUrl,
      'requestAirdrop',
      [ephemeralAddress, 100_000_000],
      6000,
    );
    airdrop = {
      attempted: true,
      succeeded: true,
      status: 'succeeded',
      signature: airdropRes.result,
      lamports: 100_000_000,
      note: 'Devnet faucet airdrop requested successfully (0.1 SOL).',
    };
  } catch (err) {
    if (err.httpStatus === 410 || /faucet is closed/i.test(err.message)) {
      airdrop = {
        attempted: true,
        succeeded: false,
        status: 'faucet-closed',
        signature: null,
        lamports: 100_000_000,
        note: 'Public Devnet RPC faucet returned HTTP 410 (closed; web faucet is at faucet.solana.com). Fallback: decoded a live confirmed Devnet block transaction instead.',
      };
    } else if (err.httpStatus === 429 || err.statusCode === 429) {
      airdrop = {
        attempted: true,
        succeeded: false,
        status: 'rate-limited',
        signature: null,
        lamports: 100_000_000,
        note: 'Public Devnet RPC faucet rate-limited (HTTP 429). Fallback: decoded a live confirmed Devnet block transaction instead.',
      };
    } else {
      airdrop = {
        attempted: true,
        succeeded: false,
        status: 'unavailable',
        signature: null,
        lamports: 100_000_000,
        note: `Public Devnet faucet unavailable (${err.message}). Fallback: decoded a live confirmed Devnet block transaction instead.`,
      };
    }
  }

  let sampleTransaction = null;
  if (airdrop.signature) {
    try {
      sampleTransaction = await inspectTransaction(airdrop.signature, 'devnet');
    } catch {
      sampleTransaction = await getLatestSampleTransaction('devnet');
    }
  } else {
    sampleTransaction = await getLatestSampleTransaction('devnet');
  }

  return {
    sandboxMode: 'ephemeral-in-memory-keypair',
    ephemeralAddress,
    userWalletTouched: false,
    devnetSlot: slotCheck.result,
    rpcLatencyMs: slotCheck.latencyMs,
    airdrop,
    sampleTransaction,
    totalDurationMs: Math.round(performance.now() - startedAt),
    ranAt: new Date().toISOString(),
  };
}
