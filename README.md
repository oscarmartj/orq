# orq

Panel privado con la cuota de Claude Max y ChatGPT Plus (Codex), avisos y recomendación de a quién dar cada tarea. No usa librerías externas: solo Node.

## Instalar en un VPS con Ubuntu 24.04

Desde la terminal de tu ordenador, con `orq.zip` en Descargas:

    scp ~/Downloads/orq.zip ubuntu@IP:
    ssh -t -L 8787:127.0.0.1:8787 ubuntu@IP 'python3 -m zipfile -e orq.zip . && bash orq/desplegar.sh "Mi VPS"'

Instala Node, Claude Code, Codex y orq, y te pide entrar en tus dos cuentas. Mientras esa ventana siga abierta, el panel está en http://localhost:8787. Otro día, abre solo el túnel:

    ssh -N -L 8787:127.0.0.1:8787 ubuntu@IP

Si ya tienes Node 22.13, Claude Code y Codex, basta con `./instalar.sh`.

`orq doctor` dice qué falta y cómo arreglarlo.

## Qué modifica

- Copia el programa en `~/.local/share/orq` y guarda sus datos en `~/.orq`.
- Crea dos servicios de usuario: `orq-server` y `orq-daemon`.
- Añade la línea de estado a `~/.claude/settings.json`. Deja una copia en `settings.json.antes-de-orq` y conserva la línea que ya tuvieras.
- Instala la skill en `~/.claude/skills/orquestador`.

## Usarlo

En Claude Code, pide por ejemplo: «usa el orquestador para esta tarea». También desde la terminal:

    orq status
    orq route "añadir filtros al buscador" --dificultad media --tam m
    orq done 1 --resultado hecha

## Ajustar

En `~/.orq/server.json` están los precios, la zona horaria y los candidatos. Cada candidato tiene un `nivel` (1 a 3) y un `gasto` (1 a 5). Son valores de partida, no benchmarks: cámbialos con tu experiencia y ejecuta `systemctl --user restart orq-server`.

## Añadir otra máquina

En el servidor, `orq machine add "Otro VPS"` da un token. En la otra máquina hace falta un túnel hacia el servidor (`ssh -N -L 8787:127.0.0.1:8787 usuario@SERVIDOR`) o un dominio con HTTPS. Después: `orq connect http://127.0.0.1:8787 TOKEN`, `orq install-statusline` y `orq daemon`.

Con dominio, pon `"https": true` en `server.json` y un proxy como Caddy delante. No abras el puerto 8787 a internet.

## Qué sale de cada máquina

Porcentajes de cuota, totales de tokens por modelo y día, CPU, RAM, disco y qué agentes están abiertos. Nunca credenciales, rutas, encargos ni conversaciones. El texto corto que escribes en `orq route` sí se guarda.

## Límites conocidos

- La cuota de Claude solo se actualiza cuando usas Claude Code en una máquina conectada. Lo que gastes en la web o el móvil aparece en el siguiente mensaje.
- Los tokens de Claude son los de tus máquinas conectadas. Los de Codex son el total que informa tu cuenta.
- orq recomienda y registra; quien lanza el trabajo es Claude Code, en la misma máquina. Todavía no reparte entre equipos.

## Problemas

    systemctl --user status orq-server orq-daemon
    journalctl --user -u orq-daemon -n 50

Contraseña perdida: `orq setup --zona Australia/Brisbane` crea otra y cierra las sesiones. Después, `systemctl --user restart orq-server`.

Quitarlo todo:

    systemctl --user disable --now orq-server orq-daemon
    rm -rf ~/.local/share/orq ~/.local/bin/orq ~/.orq ~/.config/systemd/user/orq-*.service ~/.claude/skills/orquestador

y borra `statusLine` de `~/.claude/settings.json`.

Pruebas: `npm test`
