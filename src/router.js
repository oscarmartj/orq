// Decide qué modelo y qué suscripción conviene para una tarea. Función pura.
export const MINIMO = { baja: 1, media: 2, alta: 3 };
const RESERVA = { baja: 10, media: 5, alta: 0 };  // % de cuota que no se toca con tareas fáciles
const TAM = { s: 1, m: 2, l: 3 };

// 0 = no queda o se va a agotar; 1 = se va a desperdiciar.
export function holgura(sub) {
  if (!sub.ventanas.length) return { valor: 0.4, causa: 'sin_dato' };
  let peor = { valor: 1, causa: 'normal' };
  for (const v of sub.ventanas) {
    let valor;
    if (v.estado === 'reiniciada') valor = 0.8;
    else {
      const libre = (100 - v.usado) / 100;
      valor = v.proyeccion == null ? libre : Math.min(libre, Math.max(0, (100 - v.proyeccion) / 100) + libre * 0.3);
    }
    if (valor < peor.valor) peor = { valor, causa: v.estado, ventana: v };
  }
  return peor;
}

export function decidir({ dificultad = 'media', tam = 'm', excluir = [] }, candidatos, subs) {
  const min = MINIMO[dificultad];
  if (!min) throw new Error('dificultad debe ser baja, media o alta');
  if (!TAM[tam]) throw new Error('tam debe ser s, m o l');
  const validos = [], descartados = [];
  for (const c of candidatos) {
    const sub = subs.find((s) => s.id === c.sub);
    const fuera = (motivo) => descartados.push({ id: c.id, nombre: c.nombre, motivo });
    if (c.activo === false) { fuera('desactivado'); continue; }
    if (!sub) { fuera('suscripción no configurada'); continue; }
    if (excluir.includes(c.id) || excluir.includes(c.sub)) { fuera('excluido en la petición'); continue; }
    if (c.nivel < min) { fuera(`nivel ${c.nivel}, la tarea pide ${min}`); continue; }
    const sinCuota = sub.ventanas.find((v) => v.estado === 'agotado');
    if (sinCuota) { fuera(`cuota de ${sinCuota.nombre} agotada`); continue; }
    const justa = sub.ventanas.find((v) => v.estado !== 'reiniciada' && 100 - v.usado < RESERVA[dificultad]);
    if (justa) { fuera(`queda menos del ${RESERVA[dificultad]} % de la cuota de ${justa.nombre}`); continue; }
    const h = holgura(sub);
    const ajuste = 1 - 0.35 * (c.nivel - min);                         // no mandar lo fácil al modelo caro
    const ahorro = 1 - Math.min(1, (c.gasto * TAM[tam]) / 15);
    const puntos = 40 * ajuste + 40 * h.valor + 20 * ahorro;
    validos.push({ id: c.id, nombre: c.nombre, sub: c.sub, herramienta: c.herramienta, modelo: c.modelo, puntos: Math.round(puntos * 10) / 10, h });
  }
  validos.sort((a, b) => b.puntos - a.puntos);
  const g = validos[0];
  if (!g) return { elegido: null, motivo: 'Ninguna opción cumple los requisitos.', alternativas: [], descartados };
  const sub = subs.find((s) => s.id === g.sub);
  const limpio = ({ h, ...r }) => r;
  return { elegido: { ...limpio(g), como: comoLanzar(g) }, motivo: explicar(g, sub, dificultad), alternativas: validos.slice(1).map(limpio), descartados };
}

function explicar(g, sub, dificultad) {
  const sobra = sub.ventanas.find((v) => v.estado === 'sobra');
  const base = `${g.nombre} llega al nivel que pide una tarea ${dificultad}`;
  if (sobra) return `${base} y en ${sub.nombre} perderías cerca del ${Math.round(sobra.perdida)} % de la ${sobra.nombre}.`;
  if (g.h.causa === 'sin_dato') return `${base}. Ojo: no hay lectura de cuota de ${sub.nombre}.`;
  if (g.h.causa === 'vigila') return `${base}, aunque ${sub.nombre} va justa de cuota.`;
  return `${base} y ${sub.nombre} tiene cuota de sobra para terminarla.`;
}

function comoLanzar(g) {
  if (g.herramienta === 'codex') return 'codex exec --worktree -s workspace-write - < encargo.md';
  return `Subagente con model: ${g.modelo}`;
}
