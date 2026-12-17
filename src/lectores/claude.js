// Cuota de Claude: la entrega Claude Code a su línea de estado (campo rate_limits).
// Tokens: se suman de los registros locales. Nunca se envía texto de conversaciones.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DIR, ahora, leerJson, escribirJson } from '../comun.js';

const FICHERO = path.join(DIR, 'claude-cuota.json');
const MINS = { five_hour: 300, seven_day: 10080 };
const MISMA = 600; // dos reinicios a menos de 10 min son la misma ventana

export function ventanasDeStatusline(json, now = ahora()) {
  const out = [];
  for (const [k, mins] of Object.entries(MINS)) {
    const w = json?.rate_limits?.[k];
    if (w && Number.isFinite(w.used_percentage)) out.push({ mins, usado: w.used_percentage, reinicio: Number.isFinite(w.resets_at) ? w.resets_at : null, leido: now });
  }
  return out;
}

// Una sesión parada puede repetir un dato viejo. En una misma ventana el uso solo sube.
export function fusionar(previas, nuevas) {
  const m = new Map(previas.map((v) => [v.mins, v]));
  for (const n of nuevas) {
    const p = m.get(n.mins);
    if (p?.reinicio && n.reinicio) {
      if (n.reinicio < p.reinicio - MISMA) continue;
      if (Math.abs(n.reinicio - p.reinicio) <= MISMA && n.usado < p.usado) continue;
    }
    m.set(n.mins, n);
  }
  return [...m.values()];
}

export function guardarStatusline(json) {
  const nuevas = ventanasDeStatusline(json);
  if (nuevas.length) escribirJson(FICHERO, { ventanas: fusionar(leerJson(FICHERO)?.ventanas ?? [], nuevas) });
  return nuevas;
}

export function leerCuota() {
  const d = leerJson(FICHERO);
  if (!d?.ventanas?.length) {
    return { ventanas: [], error: { texto: 'Claude Code aún no ha enviado datos en esta máquina.', accion: 'Ejecuta «orq install-statusline», abre Claude Code y envía un mensaje.' } };
  }
  return { ventanas: d.ventanas };
}

const cache = new Map(); // fichero -> { firma, filas }

function* ficheros(dir) {
  let xs; try { xs = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
  for (const x of xs) {
    const p = path.join(dir, x.name);
    if (x.isDirectory()) yield* ficheros(p);
    else if (x.isFile() && x.name.endsWith('.jsonl')) yield p;
  }
}

export async function leerTokens({ dias = 30, zona, base } = {}) {
  const raiz = path.join(base || process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), '.claude'), 'projects');
  const corte = Date.now() - dias * 864e5;
  const dia = porDia(zona);
  const vivos = new Set();
  for (const f of ficheros(raiz)) {
    let st; try { st = fs.statSync(f); } catch { continue; }
    if (st.mtimeMs < corte) continue;
    vivos.add(f);
    const firma = `${st.size}:${st.mtimeMs}`;
    if (cache.get(f)?.firma === firma) continue;
    cache.set(f, { firma, filas: await leerFichero(f, dia) });
  }
  for (const f of cache.keys()) if (!vivos.has(f)) cache.delete(f);

  // El mismo mensaje se escribe varias veces (streaming, sesiones reanudadas): cuenta una.
  const unicos = new Map();
  for (const { filas } of cache.values()) for (const [k, v] of filas) {
    const p = unicos.get(k);
    if (!p || v.salida > p.salida) unicos.set(k, v);
  }
  const limite = dia(corte);
  const suma = new Map();
  for (const v of unicos.values()) {
    if (v.dia < limite) continue;
    const k = `${v.dia}|${v.modelo}`;
    const s = suma.get(k) ?? { dia: v.dia, modelo: v.modelo, nuevos: 0, cache: 0 };
    s.nuevos += v.entrada + v.salida + v.cacheEsc; s.cache += v.cacheLec;
    suma.set(k, s);
  }
  return [...suma.values()];
}

async function leerFichero(f, dia) {
  const filas = new Map();
  const { createInterface } = await import('node:readline');
  const rl = createInterface({ input: fs.createReadStream(f), crlfDelay: Infinity });
  for await (const l of rl) {
    if (!l.includes('"usage"')) continue;
    let j; try { j = JSON.parse(l); } catch { continue; }
    const m = j.message, u = m?.usage, t = Date.parse(j.timestamp);
    if (j.type !== 'assistant' || !u || !m.model || m.model === '<synthetic>' || !t) continue;
    const k = m.id ? `${m.id}:${j.requestId ?? ''}` : `${f}:${j.uuid}`;
    const v = { dia: dia(t), modelo: m.model, entrada: u.input_tokens | 0, salida: u.output_tokens | 0, cacheEsc: u.cache_creation_input_tokens | 0, cacheLec: u.cache_read_input_tokens | 0 };
    const p = filas.get(k);
    if (!p || v.salida >= p.salida) filas.set(k, v);
  }
  return filas;
}

export function porDia(zona) {
  const f = new Intl.DateTimeFormat('en-CA', { timeZone: zona, year: 'numeric', month: '2-digit', day: '2-digit' });
  const memo = new Map();
  return (ms) => {
    const q = Math.floor(ms / 9e5); // cuartos de hora: válido en cualquier zona
    if (!memo.has(q)) memo.set(q, f.format(q * 9e5));
    return memo.get(q);
  };
}
