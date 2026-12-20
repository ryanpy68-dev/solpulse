import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import {
  benchmarkRpcs,
  estimatePriorityFees,
  getLatestSampleTransaction,
  getSampleDiagnosticTransaction,
  inspectAccount,
  inspectTransaction,
  runDevnetSandboxTest,
} from './solana-rpc.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PUBLIC_DIR = path.resolve(__dirname, '..', 'public');

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
};

function sendJson(res, statusCode, data) {
  const body = JSON.stringify(data, null, 2);
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  });
  res.end(body);
}

function readPublicSampleAddress() {
  const addr = process.env.SOLPULSE_SAMPLE_ADDRESS?.trim();
  return addr || null;
}

function serveStaticFile(reqPath, res, headOnly = false) {
  const cleanPath = reqPath === '/' ? 'index.html' : reqPath.replace(/^\/+/, '');
  const resolved = path.resolve(PUBLIC_DIR, cleanPath);

  if (resolved !== PUBLIC_DIR && !resolved.startsWith(`${PUBLIC_DIR}${path.sep}`)) {
    sendJson(res, 403, { error: 'Forbidden path' });
    return;
  }

  if (!fs.existsSync(resolved) || fs.statSync(resolved).isDirectory()) {
    sendJson(res, 404, { error: 'Not found' });
    return;
  }

  const ext = path.extname(resolved).toLowerCase();
  const contentType = MIME_TYPES[ext] || 'application/octet-stream';
  const content = fs.readFileSync(resolved);

  res.writeHead(200, {
    'Content-Type': contentType,
    'Content-Length': String(content.length),
    'Cache-Control': 'no-store',
  });
  res.end(headOnly ? undefined : content);
}

export function createServer() {
  return http.createServer(async (req, res) => {
    try {
      const urlObj = new URL(req.url || '/', 'http://127.0.0.1');
      const pathname = decodeURIComponent(urlObj.pathname);
      const method = (req.method || 'GET').toUpperCase();

      if (method === 'GET' && pathname === '/api/health') {
        sendJson(res, 200, {
          ok: true,
          service: 'solpulse',
          version: '1.0.0',
          timestamp: new Date().toISOString(),
        });
        return;
      }

      if (method === 'GET' && pathname === '/api/config') {
        sendJson(res, 200, {
          defaultNetwork: 'devnet',
          samplePublicAddress: readPublicSampleAddress(),
          supportedNetworks: ['devnet', 'testnet', 'mainnet'],
        });
        return;
      }

      if (method === 'GET' && pathname === '/api/rpc-benchmark') {
        const data = await benchmarkRpcs();
        sendJson(res, 200, data);
        return;
      }

      if (method === 'GET' && pathname === '/api/priority-fees') {
        const network = urlObj.searchParams.get('network') || 'devnet';
        const account = urlObj.searchParams.get('account');
        const data = await estimatePriorityFees(network, account);
        sendJson(res, 200, data);
        return;
      }

      if (method === 'GET' && pathname.startsWith('/api/account/')) {
        const address = pathname.slice('/api/account/'.length);
        const network = urlObj.searchParams.get('network') || 'devnet';
        const data = await inspectAccount(address, network);
        sendJson(res, 200, data);
        return;
      }

      if (method === 'GET' && pathname.startsWith('/api/tx/')) {
        const signature = pathname.slice('/api/tx/'.length);
        const network = urlObj.searchParams.get('network') || 'devnet';
        const data = await inspectTransaction(signature, network);
        sendJson(res, 200, data);
        return;
      }

      if (method === 'GET' && pathname === '/api/latest-tx') {
        const network = urlObj.searchParams.get('network') || 'devnet';
        const data = await getLatestSampleTransaction(network);
        sendJson(res, 200, data);
        return;
      }

      if (method === 'GET' && pathname === '/api/demo-error-tx') {
        sendJson(res, 200, getSampleDiagnosticTransaction());
        return;
      }

      if (method === 'POST' && pathname === '/api/devnet-sandbox') {
        const data = await runDevnetSandboxTest();
        sendJson(res, 200, data);
        return;
      }

      if (pathname.startsWith('/api/')) {
        sendJson(res, 404, { error: `Unknown API route: ${method} ${pathname}` });
        return;
      }

      if (method === 'GET' || method === 'HEAD') {
        serveStaticFile(pathname, res, method === 'HEAD');
        return;
      }

      sendJson(res, 405, { error: 'Method not allowed' });
    } catch (err) {
      const status = Number.isInteger(err?.statusCode) ? err.statusCode : 500;
      sendJson(res, status, {
        error: err?.message || 'Internal server error',
      });
    }
  });
}

export function startServer(port = Number(process.env.PORT || 3456), host = '127.0.0.1') {
  const server = createServer();
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, host, () => {
      console.log(`SolPulse dashboard running at http://${host}:${port}`);
      resolve(server);
    });
  });
}

const isMain =
  process.argv[1] &&
  import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;

if (isMain) {
  const port = Number(process.env.PORT || 3456);
  startServer(port).catch((err) => {
    console.error('Failed to start SolPulse server:', err.message);
    process.exit(1);
  });
}
