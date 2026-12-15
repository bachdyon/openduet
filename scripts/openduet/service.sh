#!/bin/bash
# Runs openduet (the shared dev server, `vp run dev --share`) as a macOS login service, so the
# phone keeps working when the Claude app restarts. Usage: service.sh install|uninstall|restart|status|log
set -euo pipefail

LABEL=com.bachdyon.openduet
REPO="$(cd "$(dirname "$0")/../.." && pwd)"
HOME_DIR="$REPO/.t3/dev"
LOG="$HOME_DIR/logs/service.log"
PLIST="$HOME/Library/LaunchAgents/$LABEL.plist"
RUNNER="$HOME_DIR/run-service.sh"
DOMAIN="gui/$(id -u)"

write_runner() {
  mkdir -p "$(dirname "$LOG")"
  # launchd starts with a bare PATH; the server needs vp, node and the provider CLIs (claude, codex).
  cat >"$RUNNER" <<EOF
#!/bin/bash
export PATH="$HOME/.local/share/vite-plus/bin:$PATH"
export HOME="$HOME"
cd "$REPO"
# vp does not pass SIGTERM on to the Vite and server processes it starts: run it in its own
# process group and stop the whole group, or the next start finds port 5733 taken.
set -m
vp run dev --share --home-dir "$HOME_DIR" &
GROUP=\$!
trap 'kill -TERM -- -\$GROUP 2>/dev/null; wait \$GROUP; exit 0' TERM INT
wait \$GROUP
EOF
  chmod +x "$RUNNER"
}

write_plist() {
  cat >"$PLIST" <<EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>Label</key><string>$LABEL</string>
  <key>ProgramArguments</key><array><string>$RUNNER</string></array>
  <key>WorkingDirectory</key><string>$REPO</string>
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key><true/>
  <key>ThrottleInterval</key><integer>20</integer>
  <key>StandardOutPath</key><string>$LOG</string>
  <key>StandardErrorPath</key><string>$LOG</string>
</dict></plist>
EOF
}

case "${1:-status}" in
  install)
    if lsof -nP -iTCP:5733 -sTCP:LISTEN >/dev/null 2>&1; then
      echo "Port 5733 is in use: stop the other openduet server first." >&2
      exit 1
    fi
    write_runner
    write_plist
    launchctl bootout "$DOMAIN/$LABEL" 2>/dev/null || true
    launchctl bootstrap "$DOMAIN" "$PLIST"
    echo "Installed $LABEL; log: $LOG"
    ;;
  uninstall)
    launchctl bootout "$DOMAIN/$LABEL" 2>/dev/null || true
    rm -f "$PLIST" "$RUNNER"
    echo "Removed $LABEL"
    ;;
  restart)
    launchctl kickstart -k "$DOMAIN/$LABEL"
    ;;
  status)
    launchctl print "$DOMAIN/$LABEL" 2>/dev/null | grep -E "state =|pid =|last exit" || echo "not installed"
    ;;
  log)
    tail -n 60 "$LOG"
    ;;
  *)
    echo "usage: $0 install|uninstall|restart|status|log" >&2
    exit 2
    ;;
esac
