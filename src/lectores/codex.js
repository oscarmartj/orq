// Cuota y tokens de Codex, por su protocolo local: codex app-server (JSON-RPC por stdio).
import { spawn } from 'node:child_process';
import { ahora } from '../comun.js';

const COMANDO = process.env.ORQ_CODEX || 'codex';

export function consultar(metodos, { espera = 20000, comando = COMANDO } = {}) {
  return new Promise((ok, mal) => {
    const p = spawn(comando, ['app-server'], { stdio: ['pipe', 'pipe', 'ignore'] });
    const res = {}; let resto = '', fin = false;
    const acabar = (e) => { if (fin) return; fin = true; clearTimeout(t); p.kill(); e ? mal(e) : ok(res); };
    const t = setTimeout(() => acabar(new Error('Codex no ha respondido a tiempo')), espera);
    p.on('error', (e) => acabar(e.code === 'ENOENT' ? Object.assign(new Error('Codex no está instalado'), { code: 'ENOENT' }) : e));
    p.on('exit', () => acabar(new Error('Codex se ha cerrado sin responder')));
    p.stdin.on('error', () => {});
    const enviar = (o) => p.stdin.write(JSON.stringify(o) + '\n');
    p.stdout.setEncoding('utf8');
    p.stdout.on('data', (d) => {
      resto += d; const ls = resto.split('\n'); resto = ls.pop();
      for (const l of ls) {
        let j; try { j = JSON.parse(l); } catch { continue; }
        if (j.id === 0) {
          if (j.error) return acabar(new Error(j.error.message));
          enviar({ method: 'initialized' });
          metodos.forEach((m, i) => enviar({ id: i + 1, method: m }));
        } else if (j.id > 0 && !j.method) {
          res[metodos[j.id - 1]] = j.error ? { error: j.error.message } : { valor: j.result };
          if (Object.keys(res).length === metodos.length) acabar();
        }
      }
    });
    enviar({ id: 0, method: 'initialize', params: { clientInfo: { name: 'orq', version: '0.1.0' } } });
  });
}

export function interpretar(r, now = ahora()) {
  const s = r.rateLimits ?? {};
  // primary/secondary cambian según el plan: se identifican por su duración.
  const ventanas = [s.primary, s.secondary].filter((w) => w && w.windowDurationMins)
    .map((w) => ({ mins: w.windowDurationMins, usado: w.usedPercent, reinicio: w.resetsAt ?? null, leido: now }));
  if (s.rateLimitReachedType && ventanas.length && !ventanas.some((v) => v.usado >= 100)) {
    ventanas.reduce((a, b) => (b.usado > a.usado ? b : a)).usado = 100;
  }
  const c = r.rateLimitResetCredits;
  const caducan = (c?.credits ?? []).filter((x) => x.status === 'available' && x.expiresAt).map((x) => x.expiresAt);
  return { ventanas, completa: true, plan: s.planType ?? null,
    resets: c ? { disponibles: c.availableCount, caduca: caducan.length ? Math.min(...caducan) : null } : null };
}

export async function leerCodex(op) {
  let r;
  try { r = await consultar(['account/rateLimits/read', 'account/usage/read'], op); }
  catch (e) {
    const no = e.code === 'ENOENT';
    return { ventanas: [], ausente: no, error: { texto: e.message + '.', accion: no ? 'Instálalo con: npm install -g @openai/codex' : 'Prueba a ejecutar «codex» en esa máquina.' } };
  }
  const q = r['account/rateLimits/read'];
  if (q.error) {
    const login = /auth/i.test(q.error);
    return { ventanas: [], error: { texto: login ? 'Codex no tiene la sesión iniciada en esta máquina.' : `Codex responde: ${q.error}`, accion: login ? 'Ejecuta: codex login --device-auth' : '' } };
  }
  const out = interpretar(q.valor);
  if (!out.ventanas.length) out.error = { texto: 'Codex no ha devuelto ninguna ventana de cuota.', accion: '' };
  const dias = r['account/usage/read'].valor?.dailyUsageBuckets;
  if (dias) out.tokens = dias.map((b) => ({ dia: String(b.startDate).slice(0, 10), modelo: 'codex', nuevos: b.tokens, cache: 0 }));
  return out;
}
