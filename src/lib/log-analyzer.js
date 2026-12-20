import { getProgramLabel } from './rpc-client.js';

export const SAMPLE_ANCHOR_IDL = {
  version: '0.1.0',
  name: 'vault_router',
  errors: [
    {
      code: 6000,
      name: 'InsufficientCollateral',
      msg: 'Deposit does not meet minimum collateral ratio',
    },
    {
      code: 6001,
      name: 'SlippageToleranceExceeded',
      msg: 'Output amount is below minimum slippage limit',
    },
    {
      code: 6002,
      name: 'UnauthorizedVaultAuthority',
      msg: 'Signer does not match vault authority PDA',
    },
  ],
};

export function parseProgramLogs(logMessages = [], idlJson = null) {
  const entries = [];
  const frameStack = [];
  const invocations = [];
  const computeByProgram = [];
  const cpiTree = [];
  const diagnostics = [];
  const seenDiagKeys = new Set();

  const idlErrorMap = new Map();
  if (idlJson && Array.isArray(idlJson.errors)) {
    for (const errDef of idlJson.errors) {
      const codeNum = Number(errDef?.code);
      if (Number.isFinite(codeNum) && errDef?.name) {
        idlErrorMap.set(codeNum, {
          name: String(errDef.name),
          msg: errDef.msg ? String(errDef.msg) : '',
        });
      }
    }
  }

  const addDiag = (severity, code, titleEn, titleVi, hintEn, hintVi, lineIndex, extra = {}) => {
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
      ...extra,
    });
  };

  for (let i = 0; i < logMessages.length; i += 1) {
    const raw = String(logMessages[i] ?? '');
    let type = 'info';
    let currentFrame = frameStack[frameStack.length - 1] || null;
    let programId = currentFrame?.programId || null;

    const invokeMatch = raw.match(/^Program (\S+) invoke \[(\d+)\]/);
    const successMatch = raw.match(/^Program (\S+) success$/);
    const failedMatch = raw.match(/^Program (\S+) failed: (.+)$/);
    const consumedMatch = raw.match(/^Program (\S+) consumed (\d+) of (\d+) compute units$/);
    const dataMatch = raw.match(/^Program data: (.+)$/);

    if (invokeMatch) {
      type = 'invoke';
      programId = invokeMatch[1];
      const depth = Number(invokeMatch[2]);
      const node = {
        index: cpiTree.length,
        depth,
        programId,
        programName: getProgramLabel(programId),
        status: 'running',
        consumedCu: 0,
        limitCu: 0,
        sharePct: 0,
        lineIndex: i,
      };
      cpiTree.push(node);
      frameStack.push(node);
      invocations.push({
        programId,
        programName: node.programName,
        depth,
        lineIndex: i,
      });
    } else if (successMatch) {
      type = 'success';
      programId = successMatch[1];
      if (frameStack.length) {
        const closed = frameStack.pop();
        closed.status = 'success';
      }
    } else if (failedMatch) {
      type = 'error';
      programId = failedMatch[1];
      if (frameStack.length) {
        const closed = frameStack.pop();
        closed.status = 'failed';
      }
    } else if (consumedMatch) {
      type = 'compute';
      programId = consumedMatch[1];
      const consumed = Number(consumedMatch[2]);
      const limit = Number(consumedMatch[3]);
      computeByProgram.push({
        programId,
        programName: getProgramLabel(programId),
        consumed,
        limit,
      });
      // Attach consumed CU to the matching open frame (or most recent node for this program)
      const matchingFrame =
        [...frameStack].reverse().find((n) => n.programId === programId) ||
        [...cpiTree].reverse().find((n) => n.programId === programId);
      if (matchingFrame) {
        matchingFrame.consumedCu = consumed;
        matchingFrame.limitCu = limit;
      }
    } else if (dataMatch) {
      type = 'data';
    } else if (/\b(failed|error|panicked|insufficient|exceeded)\b/i.test(raw)) {
      type = 'error';
    }

    // Diagnose common Solana runtime & Anchor/SPL program failures
    const insuffMatch = raw.match(/insufficient lamports (\d+), need (\d+)/i);
    if (insuffMatch) {
      const have = Number(insuffMatch[1]);
      const need = Number(insuffMatch[2]);
      addDiag(
        'error',
        'INSUFFICIENT_LAMPORTS',
        `Insufficient SOL: has ${have} lamports, needs ${need} lamports`,
        `Thiếu SOL để trả phí/rent: hiện có ${have} lamports, cần ${need} lamports`,
        'Fund the fee-payer or account with extra SOL (transfer or faucet) to cover rent + transfer amount.',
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
      const idlMatch = idlErrorMap.get(decimal);
      if (idlMatch) {
        const idlLabel = idlJson?.name ? `${idlJson.name}::${idlMatch.name}` : idlMatch.name;
        const msgSuffix = idlMatch.msg ? ` — "${idlMatch.msg}"` : '';
        addDiag(
          'error',
          'CUSTOM_PROGRAM_ERROR',
          `Anchor IDL Match [${idlLabel}] (${hex} / #${decimal})${msgSuffix}`,
          `Khớp Anchor IDL [${idlLabel}] (${hex} / #${decimal})${msgSuffix}`,
          `Exact Rust error variant "${idlMatch.name}" resolved from loaded IDL.${idlMatch.msg ? ` Fix condition: ${idlMatch.msg}.` : ''}`,
          `Đã giải mã chính xác tên lỗi Rust "${idlMatch.name}" từ file Anchor IDL.${idlMatch.msg ? ` Nguyên nhân: ${idlMatch.msg}.` : ''}`,
          i,
          {
            idlMatched: true,
            idlErrorName: idlMatch.name,
            idlErrorMsg: idlMatch.msg,
          },
        );
      } else {
        addDiag(
          'error',
          'CUSTOM_PROGRAM_ERROR',
          `Program returned custom error ${hex} (${decimal})${isAnchorError ? ' [Likely Anchor IDL Error]' : ''}`,
          `Program trả về mã lỗi ${hex} (${decimal})${isAnchorError ? ' [Thường là lỗi Anchor >= 6000]' : ''}`,
          isAnchorError
            ? `Load the program's Anchor IDL JSON above or check code ${decimal} in the #[error_code] enum.`
            : `Check the invoked program's error enum (e.g. SPL Token error #${decimal}) for exact constraint violation.`,
          isAnchorError
            ? `Nạp file Anchor IDL JSON ở khung phía trên hoặc tra mã ${decimal} trong enum #[error_code] của smart contract.`
            : `Kiểm tra enum lỗi của program được gọi (ví dụ SPL Token mã #${decimal}).`,
          i,
          { idlMatched: false },
        );
      }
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

  // Compute CU flame share % across top-level or all measured CPI nodes
  const totalMeasuredCu = cpiTree.reduce(
    (sum, node) => sum + (node.depth === 1 ? node.consumedCu : 0),
    0,
  ) || cpiTree.reduce((sum, node) => sum + node.consumedCu, 0);

  for (const node of cpiTree) {
    node.sharePct =
      totalMeasuredCu > 0 && node.consumedCu > 0
        ? Math.min(100, Number(((node.consumedCu / totalMeasuredCu) * 100).toFixed(1)))
        : 0;
  }

  return {
    totalLines: entries.length,
    totalMeasuredCu,
    invocations,
    computeByProgram,
    cpiTree,
    diagnostics,
    entries,
  };
}

export function getSampleDiagnosticTransaction(idlJson = null) {
  const sampleLogs = [
    'Program ComputeBudget111111111111111111111111111111 invoke [1]',
    'Program ComputeBudget111111111111111111111111111111 consumed 150 of 200000 compute units',
    'Program ComputeBudget111111111111111111111111111111 success',
    'Program 11111111111111111111111111111111 invoke [1]',
    'Transfer: insufficient lamports 120000, need 2039280',
    'Program 11111111111111111111111111111111 consumed 1850 of 199850 compute units',
    'Program 11111111111111111111111111111111 failed: custom program error: 0x1',
    'Program JUP6LkbZbjS1jKKwapdHNy74zcZ3tLUZoi5QNyVTaV4 invoke [1]',
    'Program log: Instruction: Route',
    'Program TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA invoke [2]',
    'Program log: Instruction: TransferChecked',
    'Program TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA consumed 6240 of 188000 compute units',
    'Program TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA success',
    'Program VaultRouter11111111111111111111111111111111 invoke [2]',
    'Program log: Instruction: CheckCollateralRatio',
    'Program VaultRouter11111111111111111111111111111111 consumed 38900 of 181760 compute units',
    'Program VaultRouter11111111111111111111111111111111 failed: custom program error: 0x1770 (Anchor error)',
    'Program JUP6LkbZbjS1jKKwapdHNy74zcZ3tLUZoi5QNyVTaV4 consumed 164800 of 198000 compute units',
    'Program JUP6LkbZbjS1jKKwapdHNy74zcZ3tLUZoi5QNyVTaV4 failed: exceeded CUs meter at BPF instruction',
  ];

  const logAnalysis = parseProgramLogs(sampleLogs, idlJson);
  const sampleSig =
    '5DemoDiagnosticSampleTxSolPulseProgramLogAnalyzer11111111111111111111111111111111111';
  return {
    isSample: true,
    sampleLabel: 'Built-in Multi-CPI Failure Diagnostic Demo',
    signature: sampleSig,
    network: 'devnet',
    endpoint: 'built-in://diagnostic-sample',
    solscanUrl: `https://solscan.io/tx/${sampleSig}?cluster=devnet`,
    latencyMs: 1,
    status: 'failed',
    error: { InstructionError: [1, { Custom: 6000 }] },
    version: 0,
    slot: 535150000,
    blockTime: Math.floor(Date.now() / 1000),
    blockTimeIso: new Date().toISOString(),
    feeLamports: 15000,
    feeSol: 0.000015,
    computeUnitsConsumed: 166800,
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
        summary: 'Route CPI -> SPL Token -> VaultRouter (failed at 0x1770)',
        accountsCount: 6,
      },
    ],
    logAnalysis,
  };
}
