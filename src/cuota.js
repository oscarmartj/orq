// Cálculo de cuotas: ritmo, proyección y avisos. Sin estado ni entrada/salida.
import { fechaCorta } from './comun.js';

export const ANTIGUA = 15 * 60;
const DIA = 86400;

export const nombreVentana = (mins) =>
  mins === 300 ? '5 horas' : mins === 10080 ? 'semana' : mins % 1440 === 0 ? `${mins / 1440} días` : `${Math.round(mins / 60)} horas`;

/**
 * v = { mins, usado (0-100), reinicio (s unix o null), leido (s unix) }
 * El ritmo se mide en el momento de la lectura, no ahora: el % es de entonces.
 */
export function evaluar(v, now) {
  const r = { ...v, nombre: nombreVentana(v.mins), antigua: now - v.leido > ANTIGUA, transcurrido: null, proyeccion: null, perdida: null, agota: null };
  if (v.reinicio && v.reinicio <= now) return { ...r, estado: 'reiniciada' };
  if (v.usado >= 100) return { ...r, estado: 'agotado', transcurrido: v.reinicio ? fraccion(v, now) : null };
  if (!v.reinicio) return { ...r, estado: v.usado >= 90 ? 'vigila' : 'normal' };

  const dur = v.mins * 60;
  const inicio = v.reinicio - dur;
  const alLeer = fraccion(v, Math.min(now, v.leido));
  r.transcurrido = fraccion(v, now);
  // Con menos del 10 % de la ventana pasada, la proyección es ruido.
  if (alLeer >= 0.1) {
    r.proyeccion = v.usado / alLeer;
    r.perdida = Math.max(0, 100 - r.proyeccion);
    if (r.proyeccion > 100) r.agota = Math.round(inicio + (alLeer * dur * 100) / v.usado);
  }
  if (v.usado >= 90 || (r.agota && v.usado >= 25)) r.estado = 'vigila';
  else if (dur >= DIA && alLeer >= 0.4 && r.perdida >= 35) r.estado = 'sobra';
  else r.estado = 'normal';
  return r;
}

function fraccion(v, t) {
  const dur = v.mins * 60;
  return Math.min(1, Math.max(0, (t - (v.reinicio - dur)) / dur));
}

const ORDEN = ['agotado', 'vigila', 'sobra', 'normal', 'reiniciada'];
export function estadoGlobal(ventanas) {
  if (!ventanas.length) return 'sin_dato';
  return ORDEN.find((e) => ventanas.some((v) => v.estado === e)) ?? 'sin_dato';
}

export function avisos(subs, maquinas, now, zona) {
  const out = [];
  const cuando = (s) => fechaCorta(s, zona);
  const pct = (n) => `${Math.round(n)} %`;
  for (const s of subs) {
    const otras = subs.filter((o) => o.id !== s.id && !['agotado', 'sin_dato'].includes(o.estado)).map((o) => o.nombre);
    for (const v of s.ventanas) {
      const deQue = v.nombre === 'semana' ? 'semanal' : `de ${v.nombre}`;
      if (v.estado === 'agotado') {
        out.push({ tipo: 'agotado', sub: s.id, titulo: `${s.nombre}: cuota ${deQue} agotada`,
          texto: v.reinicio ? `Vuelve el ${cuando(v.reinicio)}.` : 'No indica cuándo vuelve.',
          accion: otras.length ? `Mientras tanto, usa ${otras.join(' o ')}.` : 'No queda otra suscripción con cuota.' });
      } else if (v.estado === 'vigila') {
        out.push({ tipo: 'vigila', sub: s.id, titulo: `${s.nombre}: ${pct(v.usado)} de la cuota ${deQue}`,
          texto: v.agota ? `A este ritmo se agota el ${cuando(Math.max(v.agota, now))}, antes del reinicio (${cuando(v.reinicio)}).`
            : v.reinicio ? `Se reinicia el ${cuando(v.reinicio)}.` : '',
          accion: 'Reserva lo que queda para tareas difíciles.' });
      } else if (v.estado === 'sobra') {
        out.push({ tipo: 'sobra', sub: s.id, titulo: `${s.nombre}: perderás cerca del ${pct(v.perdida)} de la cuota ${deQue}`,
          texto: `Vas al ${pct(v.usado)} y se reinicia el ${cuando(v.reinicio)}.`,
          accion: 'Lanza aquí las tareas largas o de volumen.' });
      }
    }
    if (s.error && (s.estado === 'sin_dato' || s.error.grave)) {
      out.push({ tipo: 'arregla', sub: s.id, titulo: `${s.nombre}: no puedo leer la cuota`, texto: s.error.texto, accion: s.error.accion || '' });
    } else if (s.id === 'claude' && s.ventanas.length && s.ventanas.every((v) => now - v.leido > DIA)) {
      out.push({ tipo: 'arregla', sub: s.id, titulo: `${s.nombre}: lectura de hace más de un día`,
        texto: 'La cuota de Claude solo se actualiza cuando usas Claude Code en una máquina conectada.', accion: 'Abre Claude Code y envía un mensaje.' });
    }
    if (s.resets?.disponibles > 0) {
      const n = s.resets.disponibles;
      out.push({ tipo: 'info', sub: s.id, titulo: `${s.nombre}: ${n} ${n === 1 ? 'reset guardado' : 'resets guardados'}`,
        texto: s.resets.caduca ? `El primero caduca el ${new Intl.DateTimeFormat('es-ES', { timeZone: zona, day: 'numeric', month: 'long' }).format(new Date(s.resets.caduca * 1000))}.` : '',
        accion: 'orq nunca lo gasta por ti.' });
    }
  }
  for (const m of maquinas) {
    if (!m.conectada) out.push({ tipo: 'arregla', titulo: `${m.nombre}: sin conexión`, texto: m.visto ? `Último informe: ${cuando(m.visto)}.` : 'Todavía no ha enviado ningún informe.', accion: 'Comprueba el daemon con: orq doctor' });
    else {
      if (m.ram_pct >= 90) out.push({ tipo: 'vigila', titulo: `${m.nombre}: RAM al ${pct(m.ram_pct)}`, texto: 'Un agente más puede quedarse sin memoria.', accion: '' });
      if (m.disco_libre_gb != null && m.disco_libre_gb < 3) out.push({ tipo: 'vigila', titulo: `${m.nombre}: quedan ${m.disco_libre_gb.toFixed(1)} GB de disco`, texto: '', accion: '' });
    }
  }
  const peso = { agotado: 0, arregla: 1, vigila: 2, sobra: 3, info: 4 };
  return out.sort((a, b) => peso[a.tipo] - peso[b.tipo]);
}
