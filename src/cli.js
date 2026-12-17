import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { parseArgs } from 'node:util';
import { DIR, leerJson, escribirJson, fechaCorta } from './comun.js';

const AYUDA = `orq: cuotas y reparto entre Claude Code y Codex

Uso diario
  orq status                     Cuotas, avisos y máquinas
  orq route "tarea" [opciones]   Recomienda modelo y suscripción
      --dificultad baja|media|alta   --tam s|m|l   --excluir claude,codex   --json
  orq done ID [--resultado hecha|"a medias"|fallida]
  orq report                     Resultados por modelo

Instalación
  orq setup [--zona Australia/Brisbane]   Contraseña y código del panel
  orq server                              Arranca el servidor y el panel
  orq machine add NOMBRE                  Crea el token de una máquina
  orq connect URL TOKEN                   Conecta esta máquina
  orq daemon [--una-vez]                  Informa de esta máquina
  orq install-statusline                  Lee la cuota desde Claude Code
  orq install-skill                       Instala la skill del orquestador
  orq doctor                              Comprueba la instalación`;

const [orden, ...resto] = process.argv.slice(2);
const op = (options, args = resto) => parseArgs({ args, options, allowPositionals: true });
const ESTADO = { agotado: 'AGOTADA', vigila: 'VIGILA', sobra: 'SOBRA', normal: 'bien', reiniciada: 'reiniciada', sin_dato: 'SIN DATO' };

const ordenes = {
  async setup() {
    const { values } = op({ zona: { type: 'string', default: Intl.DateTimeFormat().resolvedOptions().timeZone } });
    new Intl.DateTimeFormat('es', { timeZone: values.zona });
    const { configurar, CONFIG } = await import('./servidor.js');
    const { azar } = await import('./seguridad.js');
    const clave = azar(15);
    const c = configurar({ clave, zona: values.zona });
    if (fs.existsSync(path.join(DIR, 'orq.db'))) { const { abrirDb } = await import('./servidor.js'); abrirDb().exec('DELETE FROM sesiones'); }
    console.log(`Guarda estos dos datos en tu gestor de contraseñas. No se vuelven a mostrar.

  Contraseña del panel:   ${clave}
  Clave de autenticación: ${c.totp}

La segunda va en tu app de códigos (Google Authenticator, Aegis...):
añadir cuenta, introducir clave a mano, tipo «basada en hora».

Configuración: ${CONFIG}   Zona horaria: ${c.zona}`);
  },
  async server() {
    const { CONFIG, abrirDb, crearServidor } = await import('./servidor.js');
    const cfg = leerJson(CONFIG);
    if (!cfg?.clave) throw new Error('Falta la configuración. Ejecuta: orq setup');
    const s = crearServidor(cfg, abrirDb());
    s.on('error', (e) => { console.error(`orq: ${e.code === 'EADDRINUSE' ? `el puerto ${cfg.puerto} ya está ocupado` : e.message}`); process.exit(1); });
    s.listen(cfg.puerto, cfg.host, () => console.log(`Panel en http://${cfg.host}:${cfg.puerto}`));
    for (const x of ['SIGTERM', 'SIGINT']) process.on(x, () => { s.close(() => process.exit(0)); s.closeAllConnections(); });
  },
  async machine() {
    if (resto[0] !== 'add' || !resto[1]) throw new Error('Uso: orq machine add NOMBRE');
    const { abrirDb, crearMaquina, CONFIG } = await import('./servidor.js');
    const cfg = leerJson(CONFIG); if (!cfg) throw new Error('Ejecuta esto en el servidor, después de: orq setup');
    const t = crearMaquina(abrirDb(), resto[1]);
    if (resto.includes('--solo-token')) return console.log(t);
    console.log(`En esa máquina ejecuta:\n\n  orq connect http://127.0.0.1:${cfg.puerto} ${t}\n\nCambia la URL si no es la misma máquina que el servidor. Repetir el nombre anula el token anterior.`);
  },
  async connect() {
    const [url, token] = resto; if (!url || !token) throw new Error('Uso: orq connect URL TOKEN');
    const u = new URL(url);
    if (u.protocol !== 'https:' && !['127.0.0.1', 'localhost', '[::1]'].includes(u.hostname)) throw new Error('Fuera de esta máquina usa https o un túnel SSH: el token viajaría sin cifrar.');
    const { CLIENTE, pedir } = await import('./daemon.js');
    const previo = leerJson(CLIENTE);
    escribirJson(CLIENTE, { url: u.origin, token });
    try { await pedir('/api/hola'); } catch (e) { previo ? escribirJson(CLIENTE, previo) : fs.rmSync(CLIENTE); throw e; }
    console.log('Conectada.');
  },
  async daemon() {
    const { values } = op({ 'una-vez': { type: 'boolean' } });
    const { daemon } = await import('./daemon.js');
    await daemon({ unaVez: values['una-vez'] });
    if (values['una-vez']) console.log('Informe enviado.');
  },
  async status() {
    const { pedir } = await import('./daemon.js');
    const e = await pedir('/api/estado');
    if (resto.includes('--json')) return console.log(JSON.stringify({ subs: e.subs.map(({ historial, ...s }) => s), avisos: e.avisos, maquinas: e.maquinas }));
    for (const s of e.subs) {
      console.log(`${s.nombre}: ${ESTADO[s.estado]}`);
      if (!s.ventanas.length) console.log(`  ${s.error?.texto ?? ''} ${s.error?.accion ?? ''}`);
      for (const v of s.ventanas) console.log(`  ${v.nombre.padEnd(8)} ${v.estado === 'reiniciada' ? 'reiniciada, sin lectura nueva' : `${String(Math.round(v.usado)).padStart(3)} % usado${v.reinicio ? `, se reinicia ${fechaCorta(v.reinicio, e.zona)}` : ''}`}${v.antigua ? ` (leído ${fechaCorta(v.leido, e.zona)})` : ''}`);
    }
    if (e.avisos.length) console.log('\nAvisos');
    for (const a of e.avisos) console.log(`- ${a.titulo}. ${a.texto} ${a.accion}`.trimEnd());
    console.log('\nMáquinas');
    for (const m of e.maquinas) console.log(`- ${m.nombre}: ${m.conectada ? `RAM ${Math.round(m.ram_pct)} %, ${m.agentes.length} ${m.agentes.length === 1 ? 'agente' : 'agentes'}` : 'sin conexión'}`);
  },
  async route() {
    const { values: v, positionals } = op({ dificultad: { type: 'string', default: 'media' }, tam: { type: 'string', default: 'm' }, excluir: { type: 'string', default: '' }, json: { type: 'boolean' }, prueba: { type: 'boolean' } });
    const { pedir } = await import('./daemon.js');
    const d = await pedir('/api/decidir', { tarea: positionals.join(' '), dificultad: v.dificultad, tam: v.tam, excluir: v.excluir.split(',').filter(Boolean), prueba: v.prueba });
    if (v.json) return console.log(JSON.stringify(d));
    if (!d.elegido) { console.log(d.motivo); process.exitCode = 2; }
    else console.log(`${d.elegido.nombre}${d.id ? `  [decisión ${d.id}]` : ''}\n  Motivo: ${d.motivo}\n  Cómo:   ${d.elegido.como}`);
    for (const a of d.alternativas) console.log(`  Si falla: ${a.nombre} (${a.puntos} puntos)`);
    for (const x of d.descartados) console.log(`  Descartado: ${x.nombre}, ${x.motivo}`);
  },
  async done() {
    const { values, positionals } = op({ resultado: { type: 'string', default: 'hecha' } });
    const { pedir } = await import('./daemon.js');
    await pedir('/api/cerrar', { id: Number(positionals[0]), resultado: values.resultado });
    console.log(`Decisión ${positionals[0]}: ${values.resultado}`);
  },
  async report() {
    const { pedir } = await import('./daemon.js');
    const { decisiones } = await pedir('/api/estado');
    const m = new Map();
    for (const d of decisiones) { const x = m.get(d.nombre) ?? { total: 0, hecha: 0, 'a medias': 0, fallida: 0, abierta: 0 }; x.total++; x[d.resultado ?? 'abierta']++; m.set(d.nombre, x); }
    if (!m.size) return console.log('Todavía no hay decisiones registradas.');
    for (const [n, x] of m) console.log(`${n}: total ${x.total}, bien ${x.hecha}, a medias ${x['a medias']}, mal ${x.fallida}, sin cerrar ${x.abierta}`);
  },
  // La ejecuta Claude Code tras cada respuesta. No debe fallar nunca ni tardar.
  async statusline() {
    const entrada = fs.readFileSync(0, 'utf8');
    let j = {}; try { j = JSON.parse(entrada); } catch { /* sin datos */ }
    try { const { guardarStatusline } = await import('./lectores/claude.js'); guardarStatusline(j); } catch { /* no molestar */ }
    const previa = leerJson(path.join(DIR, 'statusline-previa.json'))?.command;
    if (previa) { const r = spawnSync('/bin/sh', ['-c', previa], { input: entrada, encoding: 'utf8', timeout: 5000 }); process.stdout.write(r.stdout ?? ''); return; }
    const p = (k, n) => { const x = j.rate_limits?.[k]?.used_percentage; return Number.isFinite(x) ? `${n} ${Math.round(x)} %` : null; };
    console.log([j.model?.display_name, p('five_hour', '5 h'), p('seven_day', 'semana')].filter(Boolean).join(' · '));
  },
  'install-statusline'() {
    const f = path.join(process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), '.claude'), 'settings.json');
    const existe = fs.existsSync(f); const s = existe ? leerJson(f) : {};
    if (!s) throw new Error(`${f} no es JSON válido. Corrígelo y repite.`);
    const command = `"${process.execPath}" "${process.argv[1]}" statusline`;
    if (s.statusLine?.command?.includes('orq')) return console.log('Ya estaba instalada.');
    if (existe) fs.copyFileSync(f, `${f}.antes-de-orq`);
    if (s.statusLine?.command) { escribirJson(path.join(DIR, 'statusline-previa.json'), s.statusLine); console.log('Conservo tu línea de estado: orq lee la cuota y después la muestra.'); }
    s.statusLine = { ...s.statusLine, type: 'command', command };
    escribirJson(f, s); console.log(`Instalada en ${f}. Abre Claude Code y envía un mensaje.`);
  },
  'install-skill'() {
    const d = path.join(process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), '.claude'), 'skills', 'orquestador');
    fs.mkdirSync(d, { recursive: true });
    const f = path.join(d, 'SKILL.md');
    if (fs.existsSync(f)) fs.copyFileSync(f, `${f}.anterior`);
    fs.copyFileSync(path.join(import.meta.dirname, '..', 'skill', 'SKILL.md'), f); console.log(`Skill instalada en ${f}`);
  },
  async doctor() {
    const ok = (b, t, arreglo) => console.log(`${b ? 'bien ' : 'FALTA'}  ${t}${b || !arreglo ? '' : `\n       ${arreglo}`}`);
    const v = process.versions.node.split('.').map(Number);
    ok(v[0] > 22 || (v[0] === 22 && v[1] >= 13), `Node ${process.versions.node}`, 'Hace falta Node 22.13 o posterior');
    const { pedir } = await import('./daemon.js');
    let e; try { e = await pedir('/api/estado'); ok(true, 'Conexión con el servidor'); } catch (x) { ok(false, `Conexión con el servidor: ${x.cause?.code || x.message}`, 'Revisa orq server y orq connect'); }
    if (e) ok(e.maquinas.some((m) => m.conectada), 'Algún daemon ha informado en los últimos 3 minutos', 'Arranca: orq daemon');
    const { leerCuota } = await import('./lectores/claude.js'); const c = leerCuota();
    ok(!c.error, 'Cuota de Claude', c.error?.accion);
    const { leerCodex } = await import('./lectores/codex.js'); const x = await leerCodex();
    ok(!x.error, `Cuota de Codex${x.error ? `: ${x.error.texto}` : ''}`, x.error?.accion);
  },
};

if (!orden || ['help', '--help', '-h'].includes(orden)) console.log(AYUDA);
else if (!Object.hasOwn(ordenes, orden)) { console.error(`No conozco «${orden}».\n\n${AYUDA}`); process.exitCode = 1; }
else try { await ordenes[orden](); } catch (e) { console.error(`orq: ${e.cause?.code === 'ECONNREFUSED' ? 'el servidor no responde' : e.message}`); process.exitCode = 1; }
