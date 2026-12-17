#!/usr/bin/env bash
# Instala todo lo necesario en un VPS Ubuntu 24.04 y pone orq en marcha.
# Solo toca tu carpeta personal, salvo los paquetes curl, xz-utils y bubblewrap.
# No usa Docker ni los puertos 80 y 443. Se puede repetir sin perder datos.
set -euo pipefail
# --solo-instalar: sin preguntas; deja las claves en ~/.orq/acceso.txt y los accesos para después.
SOLO=no; [ "${1:-}" != --solo-instalar ] || { SOLO=si; shift; }
NOMBRE="${1:-VPS OVH}"
AQUI="$(cd "$(dirname "$0")" && pwd)"
L="$HOME/.local"; BIN="$L/bin"
paso(){ printf '\n\033[1m== %s\033[0m\n' "$*"; }
fin(){ echo; echo "PARADO: $*"; exit 1; }
trap 'echo; echo "Ha fallado en la línea $LINENO. Copia lo que ves desde el último «==» y pásamelo. Puedes repetir el mismo comando."' ERR

[ "$(id -u)" -ne 0 ] || fin "entra con el usuario ubuntu, no con root."
[ "$(uname -s)" = Linux ] || fin "esto se ejecuta en el VPS, no en tu ordenador."
[ $SOLO = si ] || [ -t 0 ] || fin "hace falta una terminal interactiva (ssh -t)."
case "$(uname -m)" in x86_64) ARQ=x64;; aarch64) ARQ=arm64;; *) fin "procesador no previsto: $(uname -m)";; esac

paso "1 de 6. Comprobaciones"
free -h | awk 'NR==2{print "RAM disponible: "$7}'; df -h "$HOME" | awk 'NR==2{print "Disco libre: "$4}'
[ "$(df -Pk "$HOME" | awk 'NR==2{print $4}')" -gt 3000000 ] || fin "hacen falta 3 GB libres."
export XDG_RUNTIME_DIR="${XDG_RUNTIME_DIR:-/run/user/$(id -u)}"
if [ -n "$(ss -ltnH 'sport = :8787')" ] && ! systemctl --user is-active -q orq-server 2>/dev/null; then fin "otro programa usa el puerto 8787."; fi

paso "2 de 6. Paquetes del sistema"
sudo apt-get update -qq
sudo DEBIAN_FRONTEND=noninteractive apt-get install -y -qq curl xz-utils bubblewrap >/dev/null
echo "Listos."

paso "3 de 6. Node, Claude Code y Codex"
mkdir -p "$BIN"; export PATH="$BIN:$PATH"
if ! node -e 'const[a,b]=process.versions.node.split(".").map(Number);process.exit(a>22||(a===22&&b>=13)?0:1)' 2>/dev/null; then
  T="$(mktemp -d)"; U=https://nodejs.org/dist/latest-v24.x
  curl -fsSL "$U/SHASUMS256.txt" -o "$T/sumas"
  F="$(awk -v f="linux-$ARQ.tar.xz" '$2 ~ f"$"{print $2}' "$T/sumas")"
  curl -fsSL "$U/$F" -o "$T/$F"
  (cd "$T" && grep " $F\$" sumas | sha256sum -c --quiet -) || fin "la descarga de Node no coincide con su suma."
  rm -rf "$L/share/orq-node"; mkdir -p "$L/share/orq-node"
  tar -xJf "$T/$F" -C "$L/share/orq-node" --strip-components=1; rm -rf "$T"
  for x in node npm npx; do ln -sfn "$L/share/orq-node/bin/$x" "$BIN/$x"; done
fi
echo "Node $(node -v)"
falta=(); command -v claude >/dev/null || falta+=(@anthropic-ai/claude-code); command -v codex >/dev/null || falta+=(@openai/codex)
[ ${#falta[@]} -eq 0 ] || npm install -g --prefix "$L" --no-fund --no-audit --loglevel=error --no-update-notifier --progress=false "${falta[@]}"
echo "Claude Code $(claude --version)"; codex --version
grep -qs 'orq: programas' "$HOME/.bashrc" || printf '\n# orq: programas\nexport PATH="$HOME/.local/bin:$PATH"\n' >> "$HOME/.bashrc"
# La sandbox de Codex necesita espacios de nombres, que Ubuntu 24.04 limita.
prueba(){ bwrap --unshare-user --ro-bind / / true 2>/dev/null; }
if [ $SOLO = no ] && ! prueba; then
  echo "Ubuntu 24.04 bloquea la sandbox de Codex. La solución oficial es cargar un perfil de AppArmor solo para bubblewrap."
  read -rp "¿Lo cargo? [s/N] " R
  if [[ "$R" =~ ^[sS] ]]; then
    sudo DEBIAN_FRONTEND=noninteractive apt-get install -y -qq apparmor-profiles apparmor-utils >/dev/null
    sudo install -m 0644 /usr/share/apparmor/extra-profiles/bwrap-userns-restrict /etc/apparmor.d/bwrap-userns-restrict
    sudo apparmor_parser -r /etc/apparmor.d/bwrap-userns-restrict
  fi
fi
if [ $SOLO = si ]; then :; elif prueba; then echo "Sandbox de Codex: bien"; else SANDBOX=no; echo "Sandbox de Codex: no arranca. Las cuotas funcionan igual."; fi

paso "4 de 6. orq"
ACCESO="$HOME/.orq/acceso.txt"
if [ $SOLO = si ]; then
  (umask 077; mkdir -p "$HOME/.orq"; bash "$AQUI/instalar.sh" --nombre "$NOMBRE" --sin-doctor > "$HOME/.orq/instalacion.log" 2>&1) || fin "mira ~/.orq/instalacion.log"
  if grep -q 'Contraseña del panel' "$HOME/.orq/instalacion.log"; then
    (umask 077; grep -E 'Contraseña del panel|Clave de autenticación' "$HOME/.orq/instalacion.log" > "$ACCESO")
    sed -i -E '/Contraseña del panel|Clave de autenticación/d' "$HOME/.orq/instalacion.log"
  fi
  echo "orq instalado: $(systemctl --user is-active orq-server orq-daemon | paste -sd' ')"
  echo "Faltan tus accesos. Por SSH: bash ~/orq/desplegar.sh"
  exit 0
fi
bash "$AQUI/instalar.sh" --nombre "$NOMBRE" --sin-doctor
if [ -s "$ACCESO" ]; then echo "Guarda estos dos datos. Se borran del VPS al continuar:"; cat "$ACCESO"; fi
read -rp "Pulsa Intro cuando hayas guardado la contraseña y la clave, si han aparecido. "
rm -f "$ACCESO"

paso "5 de 6. Entrar en Codex con tu ChatGPT"
if codex login status >/dev/null 2>&1; then echo "Ya habías entrado."
else codex login --device-auth || echo "Sin entrar. Puedes hacerlo después con: codex login --device-auth"; fi

paso "6 de 6. Entrar en Claude"
if [ -s "$HOME/.orq/claude-cuota.json" ]; then echo "Ya hay una lectura de Claude."; else
echo "Se abre Claude Code. Entra con tu cuenta, escribe «hola», espera la respuesta y sal con /exit."
read -rp "Pulsa Intro para abrirlo. "
mkdir -p "$HOME/orq-prueba"; (cd "$HOME/orq-prueba" && claude) || true
fi

paso "Resultado"
systemctl --user restart orq-daemon; sleep 8
"$BIN/orq" doctor || true
[ "${SANDBOX:-}" != no ] || echo "AVISO: la sandbox de Codex no arranca. Para delegarle trabajo, repite y acepta el perfil de AppArmor."
echo; echo "Abre http://localhost:8787 en tu ordenador. El panel se ve mientras esta ventana siga abierta."
read -rp "Pulsa Intro para cerrar el túnel. orq seguirá funcionando en el VPS. "
