import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { evaluar, estadoGlobal } from '../src/cuota.js';
import { decidir } from '../src/router.js';
import { fusionar, ventanasDeStatusline, leerTokens } from '../src/lectores/claude.js';
import { interpretar, leerCodex } from '../src/lectores/codex.js';
import { agentesDe } from '../src/lectores/maquina.js';
import { totp, comprobarTotp, cifrarClave, comprobarClave } from '../src/seguridad.js';
import { abrirDb, crearMaquina, crearServidor, guardarInforme, estado } from '../src/servidor.js';
import { SUSCRIPCIONES, CANDIDATOS } from '../src/comun.js';

const T = 1_800_000_000, SEM = 10080;
const v = (mins, usado, transcurrido, leido = T) => ({ mins, usado, reinicio: Math.round(T + mins * 60 * (1 - transcurrido)), leido });
const sub = (id, ...vs) => { const ventanas = vs.map((x) => evaluar(x, T)); return { id, nombre: id, ventanas, estado: estadoGlobal(ventanas) }; };
const pedir = (p, ...subs) => decidir(p, CANDIDATOS, subs);

test('proyección: 27 % usado con el 57 % de la semana pasada pierde un 53 %', () => {
  const r = evaluar(v(SEM, 27, 0.57), T);
  assert.equal(Math.round(r.perdida), 53); assert.equal(r.estado, 'sobra');
});
test('avisa si se agota antes del reinicio', () => {
  const r = evaluar(v(300, 60, 0.4), T);
  assert.equal(r.estado, 'vigila'); assert.ok(r.agota > T && r.agota < r.reinicio);
});
test('al principio de la ventana no proyecta', () => assert.equal(evaluar(v(SEM, 5, 0.03), T).estado, 'normal'));
test('el ritmo se mide al leer, no ahora', () => {
  const x = { mins: 300, usado: 50, reinicio: T + 3600, leido: T - 7200 };
  const r = evaluar(x, T); assert.ok(r.antigua); assert.equal(Math.round(r.proyeccion), 125);
});
test('ventana caducada: no inventa un porcentaje', () => assert.equal(evaluar({ mins: 300, usado: 80, reinicio: T - 1, leido: T - 100 }, T).estado, 'reiniciada'));
test('ventana sin fecha de reinicio', () => assert.equal(evaluar({ mins: 300, usado: 10, reinicio: null, leido: T }, T).estado, 'normal'));

test('statusline: ventanas ausentes o incompletas', () => {
  assert.deepEqual(ventanasDeStatusline({}, T), []);
  assert.deepEqual(ventanasDeStatusline(null, T), []);
  assert.equal(ventanasDeStatusline({ rate_limits: { seven_day: { used_percentage: 41.2, resets_at: T + 5 } } }, T).length, 1);
});
test('una sesión vieja no pisa el dato nuevo, y el reinicio sí baja el uso', () => {
  const a = { mins: 300, usado: 50, reinicio: T + 1000, leido: T };
  assert.equal(fusionar([a], [{ ...a, usado: 30, leido: T + 9 }])[0].usado, 50);
  assert.equal(fusionar([a], [{ ...a, usado: 99, reinicio: T - 17000, leido: T + 9 }])[0].usado, 50);
  assert.equal(fusionar([a], [{ ...a, usado: 2, reinicio: T + 19000, leido: T + 9 }])[0].usado, 2);
});

test('codex: identifica ventanas por duración y admite solo la semanal', () => {
  const r = interpretar({ rateLimits: { primary: { usedPercent: 6, windowDurationMins: SEM, resetsAt: T }, secondary: null } }, T);
  assert.deepEqual(r.ventanas.map((x) => x.mins), [SEM]);
});
test('codex: límite alcanzado cuenta como agotado', () =>
  assert.equal(interpretar({ rateLimits: { rateLimitReachedType: 'rate_limit_reached', primary: { usedPercent: 97, windowDurationMins: 300, resetsAt: T } } }, T).ventanas[0].usado, 100));
test('codex: conversación completa con un servidor simulado', async () => {
  const r = await leerCodex({ comando: path.join(import.meta.dirname, 'codex-falso') });
  assert.equal(r.ventanas.length, 2); assert.equal(r.resets.disponibles, 1); assert.equal(r.tokens[0].nuevos, 1234567); assert.ok(!r.error);
});
test('codex ausente da un error con arreglo', async () => { const r = await leerCodex({ comando: 'no-existe-codex' }); assert.ok(r.ausente && r.error.accion); });

test('router: lo normal va a Sonnet', () => assert.equal(pedir({ dificultad: 'media' }, sub('claude', v(SEM, 40, 0.5)), sub('codex', v(SEM, 40, 0.5))).elegido.id, 'claude-sonnet'));
test('router: lo difícil nunca va a Sonnet', () => { const d = pedir({ dificultad: 'alta' }, sub('claude', v(SEM, 40, 0.5)), sub('codex', v(SEM, 40, 0.5))); assert.equal(d.elegido.id, 'claude-opus'); assert.ok(d.descartados.some((x) => x.id === 'claude-sonnet')); });
test('router: con Claude agotado usa Codex', () => assert.equal(pedir({ dificultad: 'media' }, sub('claude', v(300, 100, 0.5), v(SEM, 20, 0.5)), sub('codex', v(SEM, 40, 0.5))).elegido.id, 'codex'));
test('router: si Claude se va a agotar y Codex sobra, difícil a Codex', () => assert.equal(pedir({ dificultad: 'alta' }, sub('claude', v(SEM, 80, 0.5)), sub('codex', v(SEM, 10, 0.6))).elegido.id, 'codex'));
test('router: todo agotado no elige nada', () => assert.equal(pedir({ dificultad: 'baja' }, sub('claude', v(SEM, 100, 0.5)), sub('codex', v(SEM, 100, 0.5))).elegido, null));
test('router: excluir para una segunda opinión', () => assert.equal(pedir({ dificultad: 'alta', excluir: ['claude'] }, sub('claude', v(SEM, 1, 0.5)), sub('codex', v(SEM, 40, 0.5))).elegido.id, 'codex'));
test('router: sin datos lo dice', () => assert.match(pedir({ dificultad: 'media' }, sub('claude'), sub('codex')).motivo, /no hay lectura/));

test('tokens: no cuenta dos veces el mismo mensaje', async () => {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'orq-')); const d = path.join(base, 'projects', 'p', 's', 'subagents'); fs.mkdirSync(d, { recursive: true });
  const l = (id, out, model = 'claude-sonnet-5-5') => JSON.stringify({ type: 'assistant', uuid: id + out, requestId: 'r' + id, timestamp: new Date().toISOString(), message: { id, model, usage: { input_tokens: 10, output_tokens: out, cache_read_input_tokens: 1000 } } });
  fs.writeFileSync(path.join(base, 'projects', 'p', 'a.jsonl'), [l('1', 5), l('1', 50), '{roto', l('3', 9, '<synthetic>')].join('\n'));
  fs.writeFileSync(path.join(d, 'b.jsonl'), [l('1', 50), l('2', 7)].join('\n'));
  const r = await leerTokens({ zona: 'Australia/Brisbane', base });
  assert.deepEqual(r.map(({ nuevos, cache }) => ({ nuevos, cache })), [{ nuevos: 77, cache: 2000 }]);
});
test('agentes: agrupa lanzador e hijo y se ignora a sí mismo', () => {
  const r = agentesDe(`  10 1 01:02:03 204800 /usr/bin/node /home/u/.local/bin/codex\n 11 10 01:02:00 99999 /x/codex\n 12 1 2-00:00:05 1024 claude\n 13 1 00:05 1024 codex app-server\n 14 1 00:05 1024 vim claude.md`);
  assert.deepEqual(r.map((x) => [x.herramienta, x.segundos]), [['codex', 3723], ['claude', 172805]]);
});

test('TOTP coincide con los vectores del RFC 6238 y no se reutiliza', () => {
  const s = 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ';
  assert.equal(totp(s, 1), '287082'); assert.equal(totp(s, Math.floor(1111111109 / 30)), '081804');
  assert.equal(comprobarTotp(s, '287 082', 59), 1); assert.equal(comprobarTotp(s, '287082', 59, 1), null);
});

const cfg = () => ({ zona: 'Australia/Brisbane', clave: cifrarClave('correcta'), totp: 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ', suscripciones: SUSCRIPCIONES, candidatos: CANDIDATOS });
async function montar() {
  const c = cfg(), db = abrirDb(':memory:'), s = crearServidor(c, db); await new Promise((r) => s.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${s.address().port}`;
  const p = async (ruta, cuerpo, cab = {}) => { const r = await fetch(base + ruta, { method: cuerpo ? 'POST' : 'GET', headers: { 'content-type': 'application/json', ...cab }, body: cuerpo && JSON.stringify(cuerpo) }); return { s: r.status, j: await r.json().catch(() => null), c: r.headers.get('set-cookie') }; };
  return { c, db, s, p };
}
test('servidor: acceso, sesión, tokens y bloqueo', async (t) => {
  const { c, db, s, p } = await montar(); t.after(() => { s.closeAllConnections(); s.close(); });
  for (const r of ['/api/estado', '/api/hola']) assert.equal((await p(r)).s, 401);
  assert.equal((await p('/api/informe', {})).s, 401);
  assert.equal((await p('/api/estado', null, { authorization: 'Bearer x' })).s, 401);
  const cod = () => totp(c.totp, Math.floor(Date.now() / 30000));
  assert.equal((await p('/api/login', { clave: 'correcta', codigo: '000000' })).s, 401);
  const ok = await p('/api/login', { clave: 'correcta', codigo: cod() });
  assert.equal(ok.s, 200); assert.match(ok.c, /HttpOnly; SameSite=Strict/);
  const ck = { cookie: ok.c.split(';')[0] };
  assert.equal((await p('/api/estado', null, ck)).s, 200);
  assert.equal((await p('/api/informe', {}, ck)).s, 403);
  assert.equal((await p('/api/salir', {}, { ...ck, 'sec-fetch-site': 'cross-site' })).s, 403);
  const tk = crearMaquina(db, 'VPS'); const au = { authorization: `Bearer ${tk}` };
  assert.equal((await p('/api/informe', { maquina: {}, subs: {} }, au)).s, 200);
  const d = await p('/api/decidir', { dificultad: 'media', tarea: 'x' }, au); assert.equal(d.j.id, 1);
  assert.equal((await p('/api/cerrar', { id: 1, resultado: 'hecha' }, au)).s, 200);
  assert.equal((await p('/api/cerrar', { id: 9, resultado: 'hecha' }, au)).s, 404);
  assert.equal((await p('/api/decidir', { dificultad: 'imposible' }, au)).s, 400);
  crearMaquina(db, 'VPS'); assert.equal((await p('/api/hola', null, au)).s, 401);
  await p('/api/salir', {}, ck); assert.equal((await p('/api/estado', null, ck)).s, 401);
  for (let i = 0; i < 5; i++) await p('/api/login', { clave: 'mala', codigo: '1' });
  assert.equal((await p('/api/login', { clave: 'correcta', codigo: cod() })).s, 429);
});
test('servidor: dos máquinas, un fallo no tapa una lectura buena, y datos raros no rompen', () => {
  const c = cfg(), db = abrirDb(':memory:'); crearMaquina(db, 'a'); crearMaquina(db, 'b');
  const w = v(SEM, 48, 0.5);
  guardarInforme(db, 1, { maquina: {}, subs: { codex: { completa: true, ventanas: [w], tokens: [{ dia: '2027-01-14', modelo: 'codex', nuevos: 5 }] } } }, c, T);
  guardarInforme(db, 2, { maquina: { agentes: 'x', ram_pct: 'y' }, subs: { codex: { ventanas: [], ausente: true, error: { texto: 'no instalado' }, tokens: [{ dia: '2027-01-14', modelo: 'codex', nuevos: 5 }, { dia: "'; DROP" }] }, claude: { ventanas: [{ mins: 'a' }, null] } } }, c, T);
  const e = estado(db, c, T), x = e.subs.find((s) => s.id === 'codex');
  assert.equal(x.ventanas[0].usado, 48); assert.equal(x.error, null); assert.equal(e.tokens.reduce((a, t) => a + t.nuevos, 0), 5);
  assert.equal(e.subs[0].estado, 'sin_dato');
});
test('contraseña', () => { const g = cifrarClave('a'); assert.ok(comprobarClave('a', g)); assert.ok(!comprobarClave('b', g)); });
