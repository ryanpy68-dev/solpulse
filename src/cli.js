import {
  benchmarkCustomRpc,
  benchmarkRpcs,
  buildAndSimulateDevnetDemo,
  estimatePriorityFees,
  getLatestSampleTransaction,
  inspectAccount,
  inspectTransaction,
  runDevnetSandboxTest,
} from './solana-rpc.js';
import { startServer } from './server.js';

function printHelp() {
  console.log(`
SolPulse CLI v1.1 - Solana RPC Benchmarker, Priority Fee Estimator, Tx Debugger & Dry-Run Simulator

Usage:
  node src/cli.js health                          Benchmark Devnet, Testnet, and Mainnet-Beta RPCs
  node src/cli.js bench-url <rpc-url>             Run 3-probe latency & jitter check on a custom RPC
  node src/cli.js fees [network] [usdc|global]    Estimate priority fee percentiles & SOL costs
  node src/cli.js simulate-demo [memo]            Run live Devnet simulateTransaction dry-run (0 SOL)
  node src/cli.js account <addr> [network]        Inspect SOL balance, SPL tokens & recent txs
  node src/cli.js tx <sig> [network]              Decode transaction, CU usage, SOL deltas & logs
  node src/cli.js latest-tx [network]             Fetch & decode a live recent transaction
  node src/cli.js sandbox                         Run ephemeral Devnet sandbox check
  node src/cli.js serve [port]                    Start SolPulse web dashboard (default: 3456)
`.trim());
}

function formatTxReport(tx) {
  console.log(`\n=== Transaction Inspection (${tx.network.toUpperCase()}) ===`);
  console.log(`Signature : ${tx.signature}`);
  console.log(`Status    : ${tx.status.toUpperCase()}${tx.error ? ` (${JSON.stringify(tx.error)})` : ''}`);
  console.log(`Slot      : ${tx.slot ?? 'n/a'} | Time: ${tx.blockTimeIso ?? 'n/a'} | Version: ${tx.version}`);
  console.log(`Fee       : ${tx.feeLamports} lamports (${tx.feeSol} SOL)`);
  console.log(`Compute   : ${tx.computeUnitsConsumed ?? 'n/a'} CU | Inner IXs: ${tx.innerInstructionsCount}`);
  console.log(`Solscan   : ${tx.solscanUrl}`);
  console.log(`RPC Lat.  : ${tx.latencyMs} ms`);

  console.log('\nInstructions:');
  if (!tx.instructions.length) {
    console.log('  (none)');
  } else {
    for (const ix of tx.instructions) {
      console.log(`  [${ix.index}] ${ix.programName} -> ${ix.summary}`);
    }
  }

  console.log('\nSOL Balance Deltas:');
  for (const delta of tx.solDeltas.slice(0, 8)) {
    const sign = delta.deltaLamports >= 0 ? '+' : '';
    console.log(`  ${delta.account}: ${sign}${delta.deltaSol} SOL (${sign}${delta.deltaLamports} lamports)`);
  }

  console.log(`\nProgram Log Summary (${tx.logAnalysis.totalLines} lines):`);
  if (tx.logAnalysis.diagnostics.length > 0) {
    console.log('  Diagnostics:');
    for (const diag of tx.logAnalysis.diagnostics) {
      console.log(`    [!] ${diag.code}: ${diag.titleEn}`);
      console.log(`        Hint: ${diag.hintEn}`);
    }
  }
  for (const entry of tx.logAnalysis.entries.slice(0, 12)) {
    console.log(`  [${entry.type.toUpperCase().padEnd(7)}] ${entry.raw}`);
  }
  if (tx.logAnalysis.entries.length > 12) {
    console.log(`  ... (${tx.logAnalysis.entries.length - 12} more log lines)`);
  }
}

async function run() {
  const [, , command, arg1, arg2] = process.argv;

  if (!command || command === 'help' || command === '--help' || command === '-h') {
    printHelp();
    return;
  }

  if (command === 'health') {
    const report = await benchmarkRpcs();
    console.log(`\n=== Solana RPC Benchmark (${report.checkedAt}) ===`);
    console.table(
      report.endpoints.map((ep) => ({
        Network: ep.network,
        Endpoint: ep.label,
        Status: ep.ok ? 'OK' : 'ERR',
        'Latency (ms)': ep.latencyMs ?? '-',
        Slot: ep.slot ?? '-',
        Epoch: ep.epoch ?? '-',
        'Epoch %': ep.epochProgressPct !== null ? `${ep.epochProgressPct}%` : '-',
        TPS: ep.tps ?? '-',
      })),
    );
    return;
  }

  if (command === 'bench-url') {
    if (!arg1) {
      throw new Error('Missing RPC URL. Usage: node src/cli.js bench-url <https://...>');
    }
    const res = await benchmarkCustomRpc(arg1, arg2 || 'Custom RPC');
    console.log(`\n=== Custom RPC 3-Probe Benchmark (${res.label}) ===`);
    console.log(`Endpoint : ${res.endpoint}`);
    console.log(`Latency  : min=${res.minMs}ms | p50=${res.medianMs}ms | max=${res.maxMs}ms | jitter=${res.jitterMs}ms`);
    console.log(`Slot     : ${res.slot} | Epoch: ${res.epoch ?? '-'} (${res.epochProgressPct ?? 0}%)`);
    return;
  }

  if (command === 'fees') {
    const network = arg1 || 'devnet';
    const fees = await estimatePriorityFees(network, arg2 || null);
    console.log(`\n=== Priority Fee Estimator (${fees.network.toUpperCase()}) ===`);
    console.log(`Endpoint  : ${fees.endpoint} (${fees.latencyMs} ms)`);
    console.log(`Scope     : ${fees.feeScopeLabel}`);
    console.log(`Samples   : ${fees.nonZeroSampleCount} active non-zero / ${fees.sampleCount} recent slots (${fees.unit})`);
    console.log(
      `Percentiles: min=${fees.min} | p25=${fees.p25} | p50=${fees.p50} | p75=${fees.p75} | p90=${fees.p90} | max=${fees.max} | naiveMean=${fees.naiveMean} (${fees.skewRatio}x skew)`,
    );
    console.table(
      fees.tiers.map((t) => ({
        Tier: t.label,
        CU: t.computeUnits,
        'p50 (SOL)': t.estimates.p50.sol,
        'p75 (SOL)': t.estimates.p75.sol,
        'p90 (SOL)': t.estimates.p90.sol,
      })),
    );
    return;
  }

  if (command === 'simulate-demo') {
    const sim = await buildAndSimulateDevnetDemo(arg1 || undefined);
    console.log('\n=== Live Devnet Dry-Run Simulation (0 SOL Spent) ===');
    console.log(`Status          : ${sim.status.toUpperCase()} (${sim.latencyMs} ms)`);
    console.log(`Fee Payer Ref   : ${sim.feePayerUsed}`);
    console.log(`Memo            : "${sim.memoText}"`);
    console.log(`Compute Used    : ${sim.unitsConsumed.toLocaleString()} CU (Default budget: ${sim.defaultCuBudget.toLocaleString()} CU)`);
    console.log(`Recommended CU  : ${sim.recommendedCuLimit.toLocaleString()} CU (Saves ${sim.cuSavingsPct}% CU reservation)`);
    console.log(`Estimated Fee   : ${sim.feeLamports} lamports (${sim.feeSol} SOL)`);
    console.log('\nRecommended @solana/web3.js Snippet:\n');
    console.log(sim.snippet);
    return;
  }

  if (command === 'account') {
    if (!arg1) {
      throw new Error('Missing wallet address. Usage: node src/cli.js account <address> [devnet|mainnet]');
    }
    const info = await inspectAccount(arg1, arg2 || 'devnet');
    console.log(`\n=== Account Inspector (${info.network.toUpperCase()}) ===`);
    console.log(`Address   : ${info.address}`);
    console.log(`Balance   : ${info.solBalance} SOL (${info.lamports} lamports)`);
    console.log(`Exists    : ${info.existsOnChain} | Owner: ${info.ownerLabel}`);
    console.log(`Solscan   : ${info.solscanUrl}`);
    console.log(`Tokens    : ${info.tokenCount}`);
    for (const tok of info.tokens) {
      console.log(`  - [${tok.program}] Mint ${tok.mint}: ${tok.amount}`);
    }
    console.log(`Recent Txs: ${info.recentSignatures.length}`);
    for (const sig of info.recentSignatures.slice(0, 5)) {
      console.log(`  - ${sig.signature} | ${sig.status} | ${sig.blockTime || 'pending'}`);
    }
    return;
  }

  if (command === 'tx') {
    if (!arg1) {
      throw new Error('Missing transaction signature. Usage: node src/cli.js tx <signature> [devnet|mainnet]');
    }
    const tx = await inspectTransaction(arg1, arg2 || 'devnet');
    formatTxReport(tx);
    return;
  }

  if (command === 'latest-tx') {
    const tx = await getLatestSampleTransaction(arg1 || 'devnet');
    formatTxReport(tx);
    return;
  }

  if (command === 'sandbox') {
    const result = await runDevnetSandboxTest();
    console.log('\n=== Devnet Sandbox Test ===');
    console.log(`Ephemeral Address : ${result.ephemeralAddress}`);
    console.log(`Devnet Slot       : ${result.devnetSlot} (${result.rpcLatencyMs} ms)`);
    console.log(`Airdrop Status    : ${result.airdrop.succeeded ? 'SUCCESS' : result.airdrop.status.toUpperCase()} - ${result.airdrop.note}`);
    if (result.sampleTransaction) {
      formatTxReport(result.sampleTransaction);
    }
    return;
  }

  if (command === 'serve') {
    const port = Number(arg1 || process.env.PORT || 3456);
    await startServer(port);
    return;
  }

  throw new Error(`Unknown command "${command}". Run "node src/cli.js help" for usage.`);
}

run().catch((err) => {
  console.error('SolPulse Error:', err.message);
  process.exit(1);
});
