@echo off
title SolPulse - Solana Devnet Debugger & RPC Benchmarker
cd /d "%~dp0"
echo ============================================================
echo  Starting SolPulse Dashboard on http://127.0.0.1:3456
echo  Press Ctrl+C in this window to stop the server.
echo ============================================================
start "" cmd /c "timeout /t 2 /nobreak >nul & start http://127.0.0.1:3456"
node src/server.js
pause
