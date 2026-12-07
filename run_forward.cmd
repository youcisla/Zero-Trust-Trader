@echo off
REM Forward-test recorder/settler for FORWARD-0001. No order path: it appends
REM shadow rows to docs\forward\signals-0001.jsonl and settles them with the
REM supervisor's exit policy. Register it as HermesMT5ForwardLog (see
REM docs\forward\FORWARD-0001.md) - registration is a human step, not a side
REM effect of this file.
cd /d "%~dp0"
if exist ".ztt-maintenance" exit /b 0
if not exist ".venv\Scripts\python.exe" (
    echo Missing project interpreter. Run: py -3.14 -m venv .venv
    exit /b 2
)
REM Settle before record: close finished shadow trades first, then open new
REM ones on the newest artifact. settle takes funnel.lock itself and refuses
REM while a scan owns the terminal (exit 3) or another forward-log writer holds
REM the log lock (exit 4). Both are benign: the next 15-minute run retries, so
REM neither fails this launcher. Any other non-zero exit is propagated.
".venv\Scripts\python.exe" forward_log.py settle >> forward_scheduler.out 2>&1
set "SETTLE_RC=%ERRORLEVEL%"
if "%SETTLE_RC%"=="3" set "SETTLE_RC=0"
if "%SETTLE_RC%"=="4" set "SETTLE_RC=0"
if not "%SETTLE_RC%"=="0" exit /b %SETTLE_RC%
REM record reads the scan artifact (no terminal) and refuses a stale one.
".venv\Scripts\python.exe" forward_log.py record >> forward_scheduler.out 2>&1
exit /b %ERRORLEVEL%
