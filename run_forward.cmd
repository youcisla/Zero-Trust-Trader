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
REM record reads the scan artifact (no terminal); settle takes funnel.lock
REM itself and refuses while a scan owns the terminal, so the order is safe.
".venv\Scripts\python.exe" forward_log.py record >> forward_scheduler.out 2>&1
".venv\Scripts\python.exe" forward_log.py settle >> forward_scheduler.out 2>&1
exit /b 0
