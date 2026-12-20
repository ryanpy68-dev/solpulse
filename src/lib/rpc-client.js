import { PublicKey } from '@solana/web3.js';
import bs58 from 'bs58';

export const LAMPORTS_PER_SOL = 1_000_000_000;
export const TOKEN_PROGRAM_ID = 'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA';
export const TOKEN_2022_PROGRAM_ID = 'TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb';
export const MEMO_PROGRAM_ID = 'MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr';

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
  [MEMO_PROGRAM_ID]: 'Memo Program v2',
  Memo1UhkJRfHyvLMcVucJwxXeuD728EqVDDwQDxFMNo: 'Memo Program v1',
  Vote111111111111111111111111111111111111111: 'Vote Program',
  Stake11111111111111111111111111111111111111: 'Stake Program',
  SysvarRent111111111111111111111111111111111: 'Sysvar Rent',
  JUP6LkbZbjS1jKKwapdHNy74zcZ3tLUZoi5QNyVTaV4: 'Jupiter v6 Aggregator',
  whirLbMiicVdio4qvUfM5KAg6Ct8VwpYzGff3uctyCc: 'Orca Whirlpool',
  '675kPX9MHTjS2zt1qfr1NYHuzeLXfQM9H24wFSUt1Mp8': 'Raydium AMM v4',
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

export function getProgramLabel(programId) {
  if (!programId || typeof programId !== 'string') {
    return 'Unknown Program';
  }
  return KNOWN_PROGRAMS[programId] || `${programId.slice(0, 6)}...${programId.slice(-4)}`;
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export async function rpcCall(url, method, params = [], timeoutMs = 10_000, maxRetries = 2) {
  const backoffMs = [400, 900];
  let lastError = null;

  for (let attempt = 0; attempt <= maxRetries; attempt += 1) {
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

        if ((response.status === 429 || response.status === 503) && attempt < maxRetries) {
          lastError = err;
          await sleep(backoffMs[attempt] ?? 900);
          continue;
        }
        throw err;
      }

      const payload = await response.json();
      if (payload.error) {
        const err = new Error(`RPC error (${payload.error.code}): ${payload.error.message}`);
        err.rpcCode = payload.error.code;
        err.statusCode = 502;
        if (payload.error.code === 429 && attempt < maxRetries) {
          lastError = err;
          await sleep(backoffMs[attempt] ?? 900);
          continue;
        }
        throw err;
      }

      return {
        result: payload.result,
        latencyMs,
        endpoint: url,
        attempts: attempt + 1,
      };
    } catch (err) {
      if (err.name === 'AbortError') {
        const timeoutErr = new Error(`RPC timeout after ${timeoutMs}ms calling ${method} on ${url}`);
        timeoutErr.statusCode = 504;
        lastError = timeoutErr;
        if (attempt < maxRetries) {
          await sleep(backoffMs[attempt] ?? 900);
          continue;
        }
        throw timeoutErr;
      }
      throw err;
    } finally {
      clearTimeout(timer);
    }
  }

  throw lastError || new Error(`RPC call failed for ${method}`);
}
