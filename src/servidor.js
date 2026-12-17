import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { DIR, ahora, leerJson, escribirJson, SUSCRIPCIONES, CANDIDATOS } from './comun.js';
import { evaluar, estadoGlobal, avisos } from './cuota.js';
import { fusionar } from './lectores/claude.js';
import { decidir } from './router.js';
import { azar, huella, comprobarClave, comprobarTotp, cifrarClave, secretoTotp } from './seguridad.js';

export const CONFIG = path.join(DIR, 'server.json');
const WEB = path.join(import.meta.dirname, '..', 'web');
const TIPOS = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml' };
const SESION = 30 * 86400;

export function configurar({ clave, zona }) {
  const previa = leerJson(CONFIG) ?? {};
  const cfg = { puerto: 8787, host: '127.0.0.1', https: false, zona, suscripciones: SUSCRIPCIONES, candidatos: CANDIDATOS, ...previa };
  if (zona) cfg.zona = zona;
  cfg.clave = cifrarClave(clave); cfg.totp = secretoTotp();
  escribirJson(CONFIG, cfg);
  return cfg;
}

export function abrirDb(fichero = path.join(DIR, 'orq.db')) {
  const db = new DatabaseSync(fichero);
  if (fichero !== ':memory:') fs.chmodSync(fichero, 0o600);
  db.exec(`PRAGMA journal_mode=WAL; PRAGMA busy_timeout=5000;
    CREATE TABLE IF NOT EXISTS maquinas(id INTEGER PRIMARY KEY, nombre TEXT UNIQUE NOT NULL, token TEXT UNIQUE NOT NULL, visto INTEGER, datos TEXT);
    CREATE TABLE IF NOT EXISTS ventanas(sub TEXT, mins INTEGER, usado REAL, reinicio INTEGER, leido INTEGER, PRIMARY KEY(sub, mins));
    CREATE TABLE IF NOT EXISTS historial(sub TEXT, mins INTEGER, usado REAL, leido INTEGER);
    CREATE INDEX IF NOT EXISTS historial_i ON historial(sub, mins, leido);
    CREATE TABLE IF NOT EXISTS lecturas(sub TEXT, maquina INTEGER, leido INTEGER, error TEXT, resets TEXT, plan TEXT, PRIMARY KEY(sub, maquina));
    CREATE TABLE IF NOT EXISTS tokens(sub TEXT, maquina INTEGER, dia TEXT, modelo TEXT, nuevos INTEGER, cache INTEGER, PRIMARY KEY(sub, maquina, dia, modelo));
    CREATE TABLE IF NOT EXISTS decisiones(id INTEGER PRIMARY KEY, creada INTEGER, maquina INTEGER, tarea TEXT, dificultad TEXT, tam TEXT, elegido TEXT, nombre TEXT, sub TEXT, motivo TEXT, resultado TEXT, cerrada INTEGER);
    CREATE TABLE IF NOT EXISTS sesiones(token TEXT PRIMARY KEY, caduca INTEGER);
    CREATE TABLE IF NOT EXISTS ajustes(clave TEXT PRIMARY KEY, valor TEXT);`);
  return db;
}

export function crearMaquina(db, nombre) {
  if (!/^[\p{L}\p{N} ._-]{1,40}$/u.test(nombre)) throw new Error('Nombre no válido: usa letras, números, espacios, punto o guion');
  const token = azar();
  db.prepare('INSERT INTO maquinas(nombre, token) VALUES(?, ?) ON CONFLICT(nombre) DO UPDATE SET token=excluded.token').run(nombre, huella(token));
  return token;
}

const num = (x, min, max) => (Number.isFinite(x) && x >= min && x <= max ? x : null);
const txt = (x, n = 200) => (typeof x === 'string' ? x.slice(0, n) : '');

export function guardarInforme(db, maquina, inf, cfg, now = ahora()) {
  const m = inf.maquina ?? {};
  const datos = {
    version: txt(inf.version, 20), sistema: txt(m.sistema, 60), nucleos: num(m.nucleos, 1, 4096), cpu_pct: num(m.cpu_pct, 0, 100), ram_pct: num(m.ram_pct, 0, 100),
    ram_gb: num(m.ram_gb, 0, 1e5), disco_libre_gb: num(m.disco_libre_gb, 0, 1e7), encendida: num(m.encendida, 0, 1e10),
    agentes: (Array.isArray(m.agentes) ? m.agentes : []).slice(0, 100).map((a) => ({ herramienta: txt(a?.herramienta, 20), segundos: num(a?.segundos, 0, 1e9), mb: num(a?.mb, 0, 1e7) })),
  };
  db.exec('BEGIN IMMEDIATE');
  try {
    db.prepare('UPDATE maquinas SET visto=?, datos=? WHERE id=?').run(now, JSON.stringify(datos), maquina);
    for (const { id: sub } of cfg.suscripciones) {
      const s = inf.subs?.[sub];
      if (!s) continue;
      guardarVentanas(db, sub, s, now);
      const err = s.error ? JSON.stringify({ texto: txt(s.error.texto, 300), accion: txt(s.error.accion, 200), ausente: !!s.ausente }) : null;
      const resets = s.resets ? JSON.stringify({ disponibles: num(s.resets.disponibles, 0, 1000) ?? 0, caduca: num(s.resets.caduca, 0, 1e11) }) : null;
      db.prepare('INSERT OR REPLACE INTO lecturas VALUES(?,?,?,?,?,?)').run(sub, maquina, now, err, resets, txt(s.plan, 40) || null);
      if (Array.isArray(s.tokens)) {
        // Codex da el total de la cuenta: se guarda una sola vez (máquina 0), no por equipo.
        const de = sub === 'codex' ? 0 : maquina;
        const ins = db.prepare('INSERT OR REPLACE INTO tokens VALUES(?,?,?,?,?,?)');
        for (const t of s.tokens.slice(0, 5000)) {
          if (/^\d{4}-\d\d-\d\d$/.test(t?.dia)) ins.run(sub, de, t.dia, txt(t.modelo, 80), num(t.nuevos, 0, 1e15) ?? 0, num(t.cache, 0, 1e15) ?? 0);
        }
      }
    }
    db.exec('COMMIT');
  } catch (e) { db.exec('ROLLBACK'); throw e; }
}

function guardarVentanas(db, sub, s, now) {
  const nuevas = (Array.isArray(s.ventanas) ? s.ventanas : []).slice(0, 6)
    .map((v) => ({ mins: num(v?.mins, 1, 1e6), usado: num(v?.usado, 0, 1000), reinicio: num(v?.reinicio, 1, 1e11), leido: Math.min(num(v?.leido, 1, 1e11) ?? now, now) }))
    .filter((v) => v.mins && v.usado != null);
  if (!nuevas.length) return;
  const previas = db.prepare('SELECT mins, usado, reinicio, leido FROM ventanas WHERE sub=?').all(sub);
  // Codex es fuente única y completa: manda lo último. Claude llega de varias sesiones: se fusiona.
  const finales = s.completa ? nuevas : fusionar(previas, nuevas.filter((n) => n.leido >= (previas.find((p) => p.mins === n.mins)?.leido ?? 0)));
  if (s.completa) db.prepare('DELETE FROM ventanas WHERE sub=?').run(sub);
  const put = db.prepare('INSERT OR REPLACE INTO ventanas VALUES(?,?,?,?,?)');
  for (const v of finales) {
    const p = previas.find((x) => x.mins === v.mins);
    put.run(sub, v.mins, v.usado, v.reinicio, v.leido);
    if (!p || p.usado !== v.usado || p.reinicio !== v.reinicio) db.prepare('INSERT INTO historial VALUES(?,?,?,?)').run(sub, v.mins, v.usado, v.leido);
  }
}

export function estado(db, cfg, now = ahora()) {
  const subs = cfg.suscripciones.map((c) => {
    const ventanas = db.prepare('SELECT mins, usado, reinicio, leido FROM ventanas WHERE sub=? ORDER BY mins').all(c.id).map((v) => evaluar(v, now));
    const ls = db.prepare('SELECT * FROM lecturas WHERE sub=? ORDER BY error IS NOT NULL, leido DESC').all(c.id);
    // Si alguna máquina lee bien, el fallo de otra no importa.
    const error = ls.length && ls[0].error ? JSON.parse((ls.find((l) => !JSON.parse(l.error).ausente) ?? ls[0]).error) : !ls.length ? { texto: 'Ninguna máquina ha enviado datos todavía.', accion: 'Arranca el daemon: orq daemon' } : null;
    return { ...c, ventanas, estado: estadoGlobal(ventanas), error: error && { ...error, grave: c.id === 'codex' }, plan: ls[0]?.plan ?? null, resets: ls[0]?.resets ? JSON.parse(ls[0].resets) : null,
      historial: db.prepare('SELECT usado, leido FROM historial WHERE sub=? AND mins=10080 AND leido>? ORDER BY leido').all(c.id, now - 14 * 86400) };
  });
  const maquinas = db.prepare('SELECT nombre, visto, datos FROM maquinas ORDER BY id').all()
    .map((m) => ({ nombre: m.nombre, visto: m.visto, conectada: !!m.visto && now - m.visto < 180, ...JSON.parse(m.datos ?? '{}') }));
  const desde = new Date((now - 30 * 86400) * 1000).toISOString().slice(0, 10);
  return {
    ahora: now, zona: cfg.zona, subs, maquinas, avisos: avisos(subs, maquinas, now, cfg.zona),
    tokens: db.prepare('SELECT sub, dia, modelo, SUM(nuevos) nuevos, SUM(cache) cache FROM tokens WHERE dia>=? GROUP BY sub, dia, modelo ORDER BY dia').all(desde),
    decisiones: db.prepare('SELECT id, creada, tarea, dificultad, tam, nombre, sub, motivo, resultado FROM decisiones ORDER BY id DESC LIMIT 100').all(),
  };
}

export function crearServidor(cfg, db) {
  const fallos = { n: 0, hasta: 0 };
  const cookie = cfg.https ? '__Host-orq' : 'orq';
  const atributos = `Path=/; HttpOnly; SameSite=Strict${cfg.https ? '; Secure' : ''}`;

  const quien = (req) => {
    const b = /^Bearer (.+)$/.exec(req.headers.authorization ?? '');
    if (b) { const m = db.prepare('SELECT id FROM maquinas WHERE token=?').get(huella(b[1])); return m ? { maquina: m.id } : null; }
    const c = (req.headers.cookie ?? '').split(/; */).find((x) => x.startsWith(cookie + '='));
    if (!c) return null;
    const token = huella(c.slice(cookie.length + 1));
    return db.prepare('SELECT 1 FROM sesiones WHERE token=? AND caduca>?').get(token, ahora()) ? { sesion: token } : null;
  };

  const rutas = {
    'POST /api/login': async (req, res, { cuerpo }) => {
      const now = ahora();
      if (now < fallos.hasta) return json(res, 429, { error: `Demasiados intentos. Espera ${Math.ceil((fallos.hasta - now) / 60)} min.` });
      const ultimo = +(db.prepare("SELECT valor FROM ajustes WHERE clave='totp'").get()?.valor ?? 0);
      const bien = comprobarClave(cuerpo.clave ?? '', cfg.clave);
      const paso = comprobarTotp(cfg.totp, cuerpo.codigo ?? '', now, ultimo);
      if (!bien || !paso) {
        if (++fallos.n >= 5) { fallos.n = 0; fallos.hasta = now + 900; }
        return json(res, 401, { error: 'La contraseña o el código no son correctos.' });
      }
      fallos.n = 0;
      db.prepare("INSERT OR REPLACE INTO ajustes VALUES('totp', ?)").run(String(paso));
      db.prepare('DELETE FROM sesiones WHERE caduca<?').run(now);
      const t = azar();
      db.prepare('INSERT INTO sesiones VALUES(?,?)').run(huella(t), now + SESION);
      res.setHeader('set-cookie', `${cookie}=${t}; Max-Age=${SESION}; ${atributos}`);
      json(res, 200, { ok: true });
    },
    'POST /api/salir': (req, res, { yo }) => {
      if (yo?.sesion) db.prepare('DELETE FROM sesiones WHERE token=?').run(yo.sesion);
      res.setHeader('set-cookie', `${cookie}=; Max-Age=0; ${atributos}`);
      json(res, 200, { ok: true });
    },
    'GET /api/hola': (req, res) => json(res, 200, { zona: cfg.zona }),
    'GET /api/estado': (req, res) => json(res, 200, estado(db, cfg)),
    'POST /api/informe': (req, res, { yo, cuerpo }) => {
      if (!yo.maquina) return json(res, 403, { error: 'Solo una máquina puede enviar informes.' });
      guardarInforme(db, yo.maquina, cuerpo, cfg); json(res, 200, { ok: true });
    },
    'POST /api/decidir': (req, res, { yo, cuerpo }) => {
      const excluir = (Array.isArray(cuerpo.excluir) ? cuerpo.excluir : []).map(String);
      let d; try { d = decidir({ dificultad: cuerpo.dificultad, tam: cuerpo.tam, excluir }, cfg.candidatos, estado(db, cfg).subs); }
      catch (e) { return json(res, 400, { error: e.message }); }
      if (d.elegido && !cuerpo.prueba) {
        const r = db.prepare('INSERT INTO decisiones(creada, maquina, tarea, dificultad, tam, elegido, nombre, sub, motivo) VALUES(?,?,?,?,?,?,?,?,?)')
          .run(ahora(), yo.maquina ?? null, txt(cuerpo.tarea, 200), cuerpo.dificultad ?? 'media', cuerpo.tam ?? 'm', d.elegido.id, d.elegido.nombre, d.elegido.sub, d.motivo);
        d.id = Number(r.lastInsertRowid);
      }
      json(res, 200, d);
    },
    'POST /api/cerrar': (req, res, { cuerpo }) => {
      if (!['hecha', 'a medias', 'fallida'].includes(cuerpo.resultado)) return json(res, 400, { error: 'resultado debe ser hecha, a medias o fallida' });
      const r = db.prepare('UPDATE decisiones SET resultado=?, cerrada=? WHERE id=?').run(cuerpo.resultado, ahora(), num(cuerpo.id, 1, 1e12));
      json(res, r.changes ? 200 : 404, r.changes ? { ok: true } : { error: 'No existe esa decisión.' });
    },
  };

  return http.createServer(async (req, res) => {
    res.setHeader('content-security-policy', "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; connect-src 'self'; img-src 'self' data:; form-action 'self'; frame-ancestors 'none'; base-uri 'none'");
    res.setHeader('x-content-type-options', 'nosniff');
    res.setHeader('referrer-policy', 'no-referrer');
    res.setHeader('cache-control', 'no-store');
    try {
      const ruta = new URL(req.url, 'http://x').pathname;
      if (!ruta.startsWith('/api/')) return estatico(req, res, ruta);
      const f = rutas[`${req.method} ${ruta}`];
      if (!f) return json(res, 404, { error: 'No existe.' });
      const sitio = req.headers['sec-fetch-site'];
      if (req.method === 'POST' && sitio && sitio !== 'same-origin') return json(res, 403, { error: 'Petición de otro sitio.' });
      const yo = quien(req);
      if (!yo && ruta !== '/api/login') return json(res, 401, { error: 'Sin acceso.' });
      await f(req, res, { yo, cuerpo: req.method === 'POST' ? await leerCuerpo(req) : null });
    } catch (e) {
      if (!e.http) console.error(e);
      if (!res.headersSent) json(res, e.http ?? 500, { error: e.http ? e.message : 'Error interno.' });
    }
  });
}

function json(res, codigo, o) { res.writeHead(codigo, { 'content-type': 'application/json; charset=utf-8' }); res.end(JSON.stringify(o)); }

async function leerCuerpo(req) {
  if (!/^application\/json/.test(req.headers['content-type'] ?? '')) throw Object.assign(new Error('Se espera JSON.'), { http: 415 });
  let n = 0; const xs = [];
  for await (const x of req) { n += x.length; if (n > 2e6) throw Object.assign(new Error('Petición demasiado grande.'), { http: 413 }); xs.push(x); }
  try { const j = JSON.parse(Buffer.concat(xs)); if (j && typeof j === 'object') return j; } catch { /* abajo */ }
  throw Object.assign(new Error('JSON no válido.'), { http: 400 });
}

function estatico(req, res, ruta) {
  const f = { '/': 'index.html', '/app.js': 'app.js', '/estilo.css': 'estilo.css', '/icono.svg': 'icono.svg' }[ruta];
  if (!f || req.method !== 'GET') { res.writeHead(404); return res.end(); }
  res.writeHead(200, { 'content-type': TIPOS[path.extname(f)] }); res.end(fs.readFileSync(path.join(WEB, f)));
}
