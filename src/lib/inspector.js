import { Keypair } from '@solana/web3.js';
import {
  BENCHMARK_ENDPOINTS,
  getProgramLabel,
  LAMPORTS_PER_SOL,
  NETWORKS,
  NotFoundError,
  resolveNetworkUrl,
  rpcCall,
  TOKEN_2022_PROGRAM_ID,
  TOKEN_PROGRAM_ID,
  validateSolanaAddress,
  validateTransactionSignature,
  ValidationError,
} from './rpc-client.js';
import { percentile } from './fee-estimator.js';
import { parseProgramLogs } from './log-analyzer.js';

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

export async function benchmarkCustomRpc(customUrl, label = 'Custom RPC', referenceSlot = null) {
  if (!customUrl || typeof customUrl !== 'string') {
    throw new ValidationError('Custom RPC URL is required.');
  }
  const trimmed = customUrl.trim();
  let parsedUrl;
  try {
    parsedUrl = new URL(trimmed);
  } catch {
    throw new ValidationError(`Invalid RPC URL: "${trimmed}"`);
  }
  if (parsedUrl.protocol !== 'http:' && parsedUrl.protocol !== 'https:') {
    throw new ValidationError(`Unsupported RPC protocol "${parsedUrl.protocol}". Only http: and https: are allowed.`);
  }

  const endpointUrl = parsedUrl.toString();
  const latencies = [];
  let latestSlot = null;

  for (let i = 0; i < 3; i += 1) {
    const slotProbe = await rpcCall(endpointUrl, 'getSlot', [{ commitment: 'confirmed' }], 7000);
    latencies.push(slotProbe.latencyMs);
    latestSlot = slotProbe.result;
  }

  let epochNum = null;
  let epochProgressPct = null;
  try {
    const epochRes = await rpcCall(endpointUrl, 'getEpochInfo', [{ commitment: 'confirmed' }], 7000);
    const epoch = epochRes.result || {};
    epochNum = epoch.epoch ?? null;
    epochProgressPct =
      epoch.slotsInEpoch > 0
        ? Number(((epoch.slotIndex / epoch.slotsInEpoch) * 100).toFixed(2))
        : 0;
  } catch {
    // Keep epoch optional for lightweight local RPCs
  }

  const sorted = [...latencies].sort((a, b) => a - b);
  const minMs = sorted[0];
  const medianMs = percentile(sorted, 50);
  const maxMs = sorted[sorted.length - 1];
  const jitterMs = maxMs - minMs;
  const parsedRefSlot = Number(referenceSlot);
  const slotLag =
    Number.isFinite(parsedRefSlot) && parsedRefSlot > 0 && typeof latestSlot === 'number'
      ? latestSlot - parsedRefSlot
      : null;

  return {
    ok: true,
    label: String(label || 'Custom RPC').trim() || 'Custom RPC',
    endpoint: endpointUrl,
    probes: latencies,
    minMs,
    medianMs,
    maxMs,
    jitterMs,
    slot: latestSlot,
    epoch: epochNum,
    epochProgressPct,
    slotLag,
    checkedAt: new Date().toISOString(),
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
    solscanUrl: `https://solscan.io/account/${validAddress}${resolvedNetwork === 'mainnet' ? '' : `?cluster=${resolvedNetwork}`}`,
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

export function formatParsedTransaction(tx, signature, resolvedNetwork, url, latencyMs, idlJson = null) {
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

  const logAnalysis = parseProgramLogs(meta.logMessages || [], idlJson);
  const feeLamports = meta.fee ?? 0;

  return {
    signature,
    network: resolvedNetwork,
    endpoint: url,
    solscanUrl: `https://solscan.io/tx/${signature}${resolvedNetwork === 'mainnet' ? '' : `?cluster=${resolvedNetwork}`}`,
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

export async function inspectTransaction(signature, network = 'devnet', idlJson = null) {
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

  return formatParsedTransaction(tx, validSig, resolvedNetwork, url, latencyMs, idlJson);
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
      // Try earlier block slot if unavailable
    }
  }

  throw new NotFoundError(
    `Could not find a sample transaction in recent confirmed blocks on ${resolvedNetwork}.`,
  );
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
      0,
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
