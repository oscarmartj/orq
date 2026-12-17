#!/usr/bin/env bash
# Instala orq en Ubuntu/Debian para el usuario actual. Se puede repetir: no borra datos.
# Uso: ./instalar.sh [--zona Australia/Brisbane] [--nombre "VPS OVH"]
set -euo pipefail
ZONA="Australia/Brisbane"; NOMBRE="$(hostname -s)"; DOCTOR=si
while [ $# -gt 0 ]; do case "$1" in
  --zona) ZONA="$2"; shift 2;; --nombre) NOMBRE="$2"; shift 2;; --sin-doctor) DOCTOR=no; shift;;
  *) echo "Opción desconocida: $1"; exit 1;; esac; done

[ "$(id -u)" -ne 0 ] || { echo "No lo ejecutes como root. Usa tu usuario normal (por ejemplo, ubuntu)."; exit 1; }
NODE="$(command -v node || true)"
[ -n "$NODE" ] && "$NODE" -e 'const[a,b]=process.versions.node.split(".").map(Number);process.exit(a>22||(a===22&&b>=13)?0:1)' \
  || { echo "Hace falta Node 22.13 o posterior. Instálalo y repite."; exit 1; }
NODE="$("$NODE" -p process.execPath)"
command -v systemctl >/dev/null || { echo "Este instalador necesita systemd."; exit 1; }
export XDG_RUNTIME_DIR="${XDG_RUNTIME_DIR:-/run/user/$(id -u)}"

ORIGEN="$(cd "$(dirname "$0")" && pwd)"; DESTINO="$HOME/.local/share/orq"; BIN="$HOME/.local/bin"
if [ "$ORIGEN" != "$DESTINO" ]; then
  rm -rf "$DESTINO.nuevo"; mkdir -p "$DESTINO.nuevo"
  cp -R "$ORIGEN"/{bin,src,web,skill,package.json} "$DESTINO.nuevo"/
  rm -rf "$DESTINO"; mv "$DESTINO.nuevo" "$DESTINO"
fi
mkdir -p "$BIN" "$HOME/.config/systemd/user"
printf '#!/bin/sh\nexec "%s" --disable-warning=ExperimentalWarning "%s/bin/orq" "$@"\n' "$NODE" "$DESTINO" > "$BIN/orq"; chmod +x "$BIN/orq"
ORQ="$BIN/orq"

[ -f "$HOME/.orq/server.json" ] || "$ORQ" setup --zona "$ZONA"

# Node suele vivir fuera del PATH de systemd (nvm): se fija el PATH actual para encontrar claude y codex.
for s in server daemon; do cat > "$HOME/.config/systemd/user/orq-$s.service" <<U
[Unit]
Description=orq $s
$([ $s = daemon ] && echo "After=orq-server.service")
[Service]
ExecStart="$ORQ" $s
Environment="PATH=$PATH"
Restart=always
RestartSec=5
NoNewPrivileges=true
[Install]
WantedBy=default.target
U
done
sudo loginctl enable-linger "$USER" || echo "AVISO: sin linger, orq se parará al cerrar la sesión SSH."
systemctl --user daemon-reload
systemctl --user enable orq-server orq-daemon
systemctl --user restart orq-server
for _ in $(seq 20); do "$NODE" -e 'fetch("http://127.0.0.1:8787/").then(()=>process.exit(0),()=>process.exit(1))' && break; sleep .5; done
[ -f "$HOME/.orq/client.json" ] || "$ORQ" connect http://127.0.0.1:8787 "$("$ORQ" machine add "$NOMBRE" --solo-token)"
systemctl --user restart orq-daemon
"$ORQ" install-statusline; "$ORQ" install-skill
[ $DOCTOR = si ] || exit 0
echo; sleep 5; "$ORQ" doctor || true
cat <<F

Listo. Desde tu ordenador abre un túnel y entra en http://localhost:8787

  ssh -N -L 8787:127.0.0.1:8787 $USER@IP_DEL_VPS
F
