import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export const DIR = process.env.ORQ_HOME || path.join(os.homedir(), '.orq');
export const ahora = () => Math.floor(Date.now() / 1000);

export function leerJson(fichero, defecto = null) {
  try { return JSON.parse(fs.readFileSync(fichero, 'utf8')); } catch { return defecto; }
}

// Escritura atómica: un corte a mitad nunca deja un fichero a medias.
export function escribirJson(fichero, datos, modo = 0o600) {
  fs.mkdirSync(path.dirname(fichero), { recursive: true, mode: 0o700 });
  const tmp = `${fichero}.${process.pid}.${Math.random().toString(36).slice(2)}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(datos, null, 2) + '\n', { mode: modo });
  fs.renameSync(tmp, fichero);
}

// Suscripciones por defecto. Se pueden cambiar en ~/.orq/server.json.
export const SUSCRIPCIONES = [
  { id: 'claude', nombre: 'Claude Max', coste: 100, moneda: 'USD' },
  { id: 'codex', nombre: 'ChatGPT Plus (Codex)', coste: 20, moneda: 'USD' },
];

// nivel: 1 tareas simples, 2 trabajo normal, 3 lo más difícil.
// gasto: cuánto se come de SU cuota una misma tarea (1 poco, 5 mucho).
// Son valores de partida, no benchmarks: ajústalos con tu experiencia.
export const CANDIDATOS = [
  { id: 'claude-sonnet', sub: 'claude', herramienta: 'claude', modelo: 'sonnet', nombre: 'Claude Sonnet', nivel: 2, gasto: 1 },
  { id: 'claude-opus', sub: 'claude', herramienta: 'claude', modelo: 'opus', nombre: 'Claude Opus', nivel: 3, gasto: 3 },
  { id: 'codex', sub: 'codex', herramienta: 'codex', modelo: null, nombre: 'Codex (tu modelo por defecto)', nivel: 3, gasto: 4 },
];

export function fechaCorta(seg, zona) {
  return new Intl.DateTimeFormat('es-ES', { timeZone: zona, weekday: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })
    .format(new Date(seg * 1000)).replace(',', '');
}
