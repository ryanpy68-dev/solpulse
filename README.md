# SolPulse

Local CLI and web developer toolkit for benchmarking Solana RPC clusters, simulating transactions before sending (Compute Unit optimization), estimating local-fee-market priority fees, and decoding legacy/v0/v1 transactions with Anchor IDL error resolution.

Built by [Ryan Dev](https://github.com/ryanpy68-dev) in Ho Chi Minh City for Superteam Vietnam Build Station: Winter Challenge.

## What Makes SolPulse Different

1. **Pre-Send Dry-Run Simulator & CU Optimizer:** Runs live `simulateTransaction` (`sigVerify: false`, `replaceRecentBlockhash: true`) with zero SOL spent, profiles exact Compute Units consumed across nested CPI calls, and generates a ready-to-paste `@solana/web3.js` `ComputeBudgetProgram.setComputeUnitLimit` snippet (+15% headroom) — often cutting reserved CU by 80–90% vs the 200,000 default.
2. **Mainnet Local Fee Market Comparison (Before/After):** Unscoped `getRecentPrioritizationFees` returns `0` across all 150 slots even on Mainnet. SolPulse scopes queries to active writable accounts (USDC, SPL Token, or custom addresses), flags outlier skew when the naive mean is multiples above `p50`, and generates `setComputeUnitPrice` snippets for `p50 / p75 / p90`.
3. **CPI Call-Tree Flame Breakdown & Anchor IDL Error Resolver:** Visualizes per-program CU share across CPI depths `[1] -> [2] -> [3]`, maps Anchor `custom program error: 0x...` hex codes directly to exact Rust error names and messages from any Anchor IDL JSON, exports Markdown bug reports, and links directly to Solscan.
4. **Custom 3-Probe RPC Benchmarker:** Measures `min / p50 / max` latency, jitter, and slot lag for any HTTP/HTTPS Solana RPC endpoint (including local Lantern nodes, Helius, or QuickNode).

## Quick Start

```bash
npm install
npm test
```

### CLI Commands

```bash
# Benchmark Devnet, Testnet, and Mainnet-Beta RPCs
node src/cli.js health

# Run a 3-probe latency, jitter & slot benchmark on any custom RPC URL
node src/cli.js bench-url https://api.devnet.solana.com

# Check priority fee percentiles (defaults to USDC local fee market on mainnet)
node src/cli.js fees mainnet
node src/cli.js fees mainnet global

# Build & dry-run a live Devnet Memo + ComputeBudget transaction (0 SOL spent)
node src/cli.js simulate-demo "hello devnet"

# Fetch & decode a recent confirmed transaction (supports legacy, v0, and v1)
node src/cli.js latest-tx devnet

# Inspect any wallet or specific transaction
node src/cli.js account <ADDRESS> devnet
node src/cli.js tx <SIGNATURE> devnet

# Run the ephemeral Devnet sandbox check
node src/cli.js sandbox
```

### Web Dashboard

```bash
npm start
# or double-click start-solpulse.bat on Windows
```

Open `http://127.0.0.1:3456`. Optionally set `SOLPULSE_SAMPLE_ADDRESS=<PUBKEY>` before starting to prefill a one-click wallet button in the Inspector tab.

## Architecture

```text
solpulse/
├── src/
│   ├── lib/
│   │   ├── rpc-client.js      # JSON-RPC transport with 429/503 retry & backoff + validators
│   │   ├── fee-estimator.js   # Local fee markets, percentiles, skew ratio & web3.js snippets
│   │   ├── log-analyzer.js    # CPI call-tree, CU flame breakdown, Anchor IDL error resolver
│   │   ├── tx-simulator.js    # Dry-run simulateTransaction & CU limit optimizer
│   │   └── inspector.js       # Cluster/custom RPC benchmarks, account & v0/v1 tx decoding
│   ├── solana-rpc.js          # Clean barrel re-exports
│   ├── server.js              # Local HTTP server with security headers & graceful shutdown
│   └── cli.js                 # Terminal CLI
├── public/                    # Zero-dependency dark Pro DevTools UI
│   ├── index.html
│   ├── styles.css
│   └── app.js
├── test/
│   ├── unit.test.js           # Deterministic offline unit tests
│   └── integration.test.js    # Live Devnet/Mainnet HTTP API integration suite
├── package.json
├── start-solpulse.bat
└── README.md
```

## License

MIT
