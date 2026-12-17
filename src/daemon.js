import path from 'node:path';
import { DIR, leerJson } from './comun.js';
import { leerCuota, leerTokens } from './lectores/claude.js';
import { leerCodex } from './lectores/codex.js';
import { leerMaquina } from './lectores/maquina.js';

export const CLIENTE = path.join(DIR, 'client.json');
export function cliente() {
  const c = leerJson(CLIENTE);
  if (!c?.url || !c?.token) throw new Error('Esta máquina no está conectada. Ejecuta: orq connect URL TOKEN');
  return c;
}

export async function pedir(ruta, cuerpo) {
  const { url, token } = cliente();
  const r = await fetch(url + ruta, {
    method: cuerpo ? 'POST' : 'GET', signal: AbortSignal.timeout(15000), redirect: 'error',
    headers: { authorization: `Bearer ${token}`, ...(cuerpo && { 'content-type': 'application/json' }) },
    body: cuerpo && JSON.stringify(cuerpo),
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error || `El servidor responde ${r.status}`);
  return j;
}

const CADA = { informe: 30e3, codex: 5 * 60e3, tokens: 10 * 60e3 };

export async function daemon({ unaVez = false } = {}) {
  let codex = null, tCodex = 0, tokens = null, tTokens = 0, zona;
  let parar = false, despertar = () => {};
  for (const s of ['SIGTERM', 'SIGINT']) process.on(s, () => { parar = true; despertar(); });
  while (!parar) {
    const t = Date.now();
    try {
      if (!zona) zona = (await pedir('/api/hola')).zona;
      let envioCodex = null;
      if (t - tCodex >= CADA.codex) { envioCodex = codex = await leerCodex(); tCodex = t; }
      let envioTokens = null;
      if (t - tTokens >= CADA.tokens) { envioTokens = tokens = await leerTokens({ zona }); tTokens = t; }
      await pedir('/api/informe', {
        version: '0.1.0', maquina: leerMaquina(),
        subs: { claude: { ...leerCuota(), ...(envioTokens && { tokens: envioTokens }) }, ...(envioCodex && { codex: envioCodex }) },
      });
      if (unaVez) return { codex, tokens };
    } catch (e) {
      if (unaVez) throw e;
      tCodex = tTokens = 0; // lo que no llegó se vuelve a enviar
      console.error(`${new Date().toISOString()} ${e.cause?.code || e.message}`);
    }
    if (!parar) await new Promise((r) => { const x = setTimeout(r, CADA.informe); despertar = () => { clearTimeout(x); r(); }; });
  }
}
