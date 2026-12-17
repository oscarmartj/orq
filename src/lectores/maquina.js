import fs from 'node:fs';
import os from 'node:os';
import { execFileSync } from 'node:child_process';

function ramUsada() {
  const total = os.totalmem();
  try {
    const m = /MemAvailable:\s+(\d+)/.exec(fs.readFileSync('/proc/meminfo', 'utf8'));
    if (m) return 100 * (1 - (m[1] * 1024) / total);
  } catch { /* macOS */ }
  return 100 * (1 - os.freemem() / total);
}

const aSegundos = (t) => {
  const [d, h] = t.includes('-') ? t.split('-') : [0, t];
  return d * 86400 + h.split(':').reverse().reduce((a, x, i) => a + x * 60 ** i, 0);
};

export function agentesDe(ps) {
  const procs = [];
  for (const l of ps.split('\n')) {
    const m = /^\s*(\d+)\s+(\d+)\s+(\S+)\s+(\d+)\s+(.*)$/.exec(l);
    if (!m) continue;
    const args = m[5];
    if (/app-server|statusline|\borq (daemon|server)\b/.test(args)) continue;
    const prog = args.split(/\s+/).slice(0, 2).map((x) => x.split('/').pop());
    const herramienta = prog.find((x) => x === 'claude' || x === 'codex');
    if (herramienta) procs.push({ pid: +m[1], ppid: +m[2], herramienta, segundos: aSegundos(m[3]), mb: Math.round(m[4] / 1024) });
  }
  const ids = new Set(procs.map((p) => p.pid));
  // Un lanzador y su proceso hijo son un solo agente.
  return procs.filter((p) => !ids.has(p.ppid)).map(({ herramienta, segundos, mb }) => ({ herramienta, segundos, mb }));
}

export function leerMaquina() {
  let agentes = [], disco = null;
  try { agentes = agentesDe(execFileSync('ps', ['-axo', 'pid=,ppid=,etime=,rss=,args='], { encoding: 'utf8', maxBuffer: 16e6 })); } catch { /* sin ps */ }
  try { const s = fs.statfsSync(os.homedir()); disco = (s.bavail * s.bsize) / 1e9; } catch { /* no disponible */ }
  const n = os.cpus().length || 1;
  return {
    sistema: `${os.type() === 'Darwin' ? 'macOS' : os.type()} ${os.arch()}`, nucleos: n,
    cpu_pct: Math.min(100, (100 * os.loadavg()[0]) / n), ram_pct: ramUsada(), ram_gb: os.totalmem() / 1e9,
    disco_libre_gb: disco, encendida: Math.round(os.uptime()), agentes,
  };
}
