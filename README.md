# SolPulse

Lightweight local CLI and web dashboard for benchmarking Solana RPC clusters, estimating local-fee-market priority fees, and debugging legacy/v0/v1 transactions.

Built by [Ryan Dev](https://github.com/ryanpy68-dev) in Ho Chi Minh City for Superteam Vietnam Build Station: Winter Challenge.

## Why I Built This

Three small annoyances kept slowing down my local Solana Devnet/Mainnet checks:

1. Calling `getRecentPrioritizationFees` without an account filter returns `0` across all 150 slots even on Mainnet. SolPulse scopes Mainnet queries to hot writable accounts (defaulting to USDC) and reports `p25 / p50 / p75 / p90` percentiles alongside the raw mean so single-slot spikes do not skew estimates.
2. Live Devnet blocks already include version `1` transactions alongside `0` and `legacy`. Querying `getBlock` or `getTransaction` with `maxSupportedTransactionVersion: 0` fails with `-32015`, so SolPulse requests `maxSupportedTransactionVersion: 1` and resolves v0 `loadedAddresses` from lookup tables for accurate SOL balance deltas.
3. Public Devnet RPC `requestAirdrop` currently returns HTTP `410` (closed). Sandbox mode creates an ephemeral in-memory keypair and falls back cleanly to decoding a live confirmed Devnet block transaction instead of crashing demos.

## Features

- **RPC Latency & TPS Benchmark:** Checks `getSlot`, `getEpochInfo`, and `getRecentPerformanceSamples` across Devnet, Testnet, and Mainnet-Beta.
- **Priority Fee Percentile Estimator:** Computes `min / p25 / p50 / p75 / p90 / max` and naive mean in `microLamports/CU`, mapped to `200k`, `400k`, and `1.4M` Compute Unit tiers in SOL.
- **Transaction & Program Log Debugger:** Parses `getTransaction` (`jsonParsed`, `maxSupportedTransactionVersion: 1`), calculates per-account SOL deltas, and highlights common failures (`insufficient lamports`, Anchor `0x...` custom errors, CU limit exceeded, expired blockhash) with EN/VI fix hints.
- **Read-Only Wallet & Token Inspector:** Displays SOL balance, SPL Token & Token-2022 balances, and clickable recent signatures.
- **Zero External Frontend Dependencies:** Plain Node.js HTTP server (`src/server.js`) and static HTML/CSS/JS dashboard (`public/`).

## Quick Start

```bash
npm install
npm test
```

### CLI Usage

```bash
# Benchmark Devnet, Testnet, and Mainnet-Beta RPCs
node src/cli.js health

# Check priority fee percentiles (defaults to USDC local fee market on mainnet)
node src/cli.js fees devnet
node src/cli.js fees mainnet
node src/cli.js fees mainnet global

# Fetch and decode a recent confirmed transaction
node src/cli.js latest-tx devnet

# Inspect a specific signature or wallet address
node src/cli.js tx <SIGNATURE> devnet
node src/cli.js account <ADDRESS> devnet

# Run the ephemeral Devnet sandbox check
node src/cli.js sandbox
```

### Web Dashboard

```bash
npm start
# or run start-solpulse.bat on Windows
```

Open `http://127.0.0.1:3456`. Optionally set `SOLPULSE_SAMPLE_ADDRESS=<PUBKEY>` before starting if you want a one-click wallet button prefilled in the Inspector tab.

## Project Layout

```text
solpulse/
├── public/
│   ├── index.html
│   ├── styles.css
│   └── app.js
├── src/
│   ├── solana-rpc.js
│   ├── server.js
│   └── cli.js
├── test/
│   └── solpulse.test.js
├── package.json
├── start-solpulse.bat
└── README.md
```

## Next Steps

- Load custom Anchor IDL JSON files to map `custom program error` hex codes (`>= 6000`) to exact Rust error variant names.
- Support custom RPC URL comparison (Helius, QuickNode, Triton) side by side in the benchmark view.

## License

MIT
