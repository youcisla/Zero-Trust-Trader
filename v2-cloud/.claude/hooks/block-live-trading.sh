#!/bin/sh
# PreToolUse hook: block commands that touch live trading, broker keys, or main.
# Input is JSON on stdin; the command is in .tool_input.command.
cmd=$(cat | python3 -c "import sys,json; print(json.load(sys.stdin).get('tool_input',{}).get('command',''))" 2>/dev/null)
case "$cmd" in
  *live*trade*|*push*main*|*ETORO_API_KEY*|*DEEPSEEK_API_KEY*|*OPENROUTER_API_KEY*)
    echo "Blocked by trading-safety hook: live trading / broker keys / push to main are not allowed." >&2
    exit 2
    ;;
esac
exit 0
