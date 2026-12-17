const app = document.getElementById('app');
const SVG = 'http://www.w3.org/2000/svg';
const PESTANAS = { uso: 'Uso', avisos: 'Avisos', tokens: 'Tokens', maquinas: 'Máquinas', decisiones: 'Decisiones' };
const ESTADO = { agotado: 'Agotada', vigila: 'Vigila', sobra: 'Va a sobrar', normal: 'Bien', reiniciada: 'Reiniciada', sin_dato: 'Sin dato' };
const TIPO = { agotado: 'Agotada', arregla: 'Arregla', vigila: 'Vigila', sobra: 'Aprovecha', info: 'Saber' };
let datos = null, caido = false, reco = null;
let pestana = PESTANAS[location.hash.slice(1)] ? location.hash.slice(1) : 'uso';

// Todo texto entra como nodo de texto, nunca como HTML.
function h(tag, at = {}, ...hijos) {
  const svg = ['svg', 'path', 'rect', 'line', 'text', 'circle', 'g'].includes(tag);
  const e = svg ? document.createElementNS(SVG, tag) : document.createElement(tag);
  for (const [k, v] of Object.entries(at)) {
    if (v == null || v === false) continue;
    if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
    else if (k === 'style') Object.assign(e.style, v);
    else e.setAttribute(k, v === true ? '' : v);
  }
  e.append(...hijos.flat(9).filter((x) => x != null && x !== false));
  return e;
}
const fecha = (s, o) => new Intl.DateTimeFormat('es-ES', { timeZone: datos?.zona, ...o }).format(new Date(s * 1000));
const cuando = (s) => fecha(s, { weekday: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' }).replace(',', '');
const pct = (n) => `${Math.round(n)} %`;
const corto = (n) => new Intl.NumberFormat('es-ES', { notation: 'compact', maximumFractionDigits: 1 }).format(n);
const dur = (s) => (s < 3600 ? `${Math.max(1, Math.round(s / 60))} min` : s < 86400 ? `${Math.floor(s / 3600)} h ${Math.round((s % 3600) / 60)} min` : `${Math.floor(s / 86400)} d ${Math.round((s % 86400) / 3600)} h`);
const color = (id) => (id === 'claude' ? 'var(--claude)' : 'var(--codex)');
const hoy = () => new Intl.DateTimeFormat('en-CA', { timeZone: datos.zona, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(datos.ahora * 1000));

async function api(ruta, cuerpo) {
  const r = await fetch(ruta, cuerpo && { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(cuerpo) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw Object.assign(new Error(j.error || 'El servidor no responde bien.'), { codigo: r.status });
  return j;
}

async function cargar() {
  try { datos = await api('/api/estado'); caido = false; }
  catch (e) { if (e.codigo === 401) { datos = null; return acceso(); } caido = true; if (!datos) { app.replaceChildren(h('p', { class: 'cargando' }, 'No puedo conectar con el servidor. Reintento en 30 s.')); return; } }
  if (!app.querySelector('form:focus-within, .graf:hover')) pintar();
}

function acceso() {
  if (app.querySelector('form.acceso')) return;
  const error = h('p', { class: 'error', role: 'alert' });
  const f = h('form', { class: 'acceso caja', onsubmit: async (ev) => {
    ev.preventDefault(); const b = f.querySelector('button'); b.disabled = true; error.textContent = '';
    try { await api('/api/login', { clave: f.clave.value, codigo: f.codigo.value }); f.remove(); await cargar(); }
    catch (e) { error.textContent = e.message; f.codigo.value = ''; f.codigo.focus(); } finally { b.disabled = false; }
  } },
  h('h1', {}, 'orq'),
  h('label', {}, 'Contraseña', h('input', { name: 'clave', type: 'password', autocomplete: 'current-password', required: true })),
  h('label', {}, 'Código de 6 cifras', h('input', { name: 'codigo', inputmode: 'numeric', autocomplete: 'one-time-code', maxlength: 7, required: true })),
  error, h('button', { class: 'boton pr' }, 'Entrar'));
  app.replaceChildren(h('main', {}, f)); f.clave.focus();
}

function pintar() {
  const n = datos.avisos.filter((a) => a.tipo !== 'info').length;
  document.title = n ? `(${n}) orq` : 'orq';
  const nav = h('nav', { 'aria-label': 'Secciones' }, Object.entries(PESTANAS).map(([k, t]) =>
    h('button', { 'aria-current': k === pestana ? 'page' : null, onclick: () => { pestana = k; history.replaceState(null, '', `#${k}`); pintar(); } }, t, k === 'avisos' && n ? [' ', h('span', { class: 'num' }, n)] : null)));
  const enfocado = document.activeElement?.closest?.('nav') && pestana;
  app.replaceChildren(
    h('header', {}, h('div', { class: 'barra' }, h('span', { class: 'marca' }, 'orq'), nav,
      h('button', { class: 'boton peq', onclick: async () => { await api('/api/salir', {}).catch(() => {}); datos = null; acceso(); } }, 'Salir'))),
    h('main', {}, caido && h('p', { class: 'caido', role: 'alert' }, `Sin conexión con el servidor. Estos datos son de ${cuando(datos.ahora)}.`), VISTAS[pestana]()));
  app.querySelector('nav [aria-current]')?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  if (enfocado) app.querySelector('nav [aria-current]')?.focus();
}

const cab = (t, s) => h('div', {}, h('h1', {}, t), s && h('p', { class: 'suave' }, s));

const VISTAS = {
  uso() {
    const total = {}; for (const s of datos.subs) total[s.moneda] = (total[s.moneda] ?? 0) + s.coste;
    const gasto = Object.entries(total).map(([m, v]) => new Intl.NumberFormat('es-ES', { style: 'currency', currency: m, maximumFractionDigits: 0 }).format(v)).join(' + ');
    return [h('div', { class: 'cab' }, cab('Uso', 'La línea vertical marca cuánto tiempo ha pasado. Si el color la adelanta, vas demasiado rápido.'),
      h('p', {}, h('span', { class: 'suave' }, 'Pagas al mes '), h('strong', {}, gasto))),
    h('div', { class: 'dos' }, datos.subs.map(tarjeta))];
  },
  avisos: () => [cab('Avisos', datos.avisos.length ? 'De más urgente a menos.' : null),
    h('div', { class: 'caja' }, datos.avisos.length ? datos.avisos.map((a) => h('div', { class: 'aviso' }, h('span', { class: `chip ${a.tipo}` }, TIPO[a.tipo]),
      h('div', {}, h('h3', {}, a.titulo), a.texto && h('p', { class: 'suave' }, a.texto), a.accion && h('p', {}, a.accion)))) : 'Nada que atender. Las cuotas van a buen ritmo.')],
  tokens() {
    const bloques = datos.subs.map((s) => {
      const filas = datos.tokens.filter((t) => t.sub === s.id);
      if (!filas.length) return h('section', { class: 'caja' }, h('h2', {}, s.nombre), h('p', { class: 'suave' }, 'Todavía no hay consumo registrado.'));
      const dias = new Map(), modelos = new Map();
      for (const t of filas) { dias.set(t.dia, (dias.get(t.dia) ?? 0) + t.nuevos); const m = modelos.get(t.modelo) ?? { nuevos: 0, cache: 0 }; m.nuevos += t.nuevos; m.cache += t.cache; modelos.set(t.modelo, m); }
      const suma = [...modelos.values()].reduce((a, m) => a + m.nuevos, 0);
      return h('section', { class: 'caja sub' }, h('div', { class: 'fila' }, h('h2', {}, s.nombre), h('span', {}, h('strong', {}, corto(suma)), h('span', { class: 'suave' }, ' en 30 días'))),
        barras(dias, color(s.id)),
        h('div', { class: 'desl' }, h('table', {}, h('thead', {}, h('tr', {}, h('th', {}, 'Modelo'), h('th', { class: 'der' }, s.id === 'codex' ? 'Tokens' : 'Tokens nuevos'), s.id !== 'codex' && h('th', { class: 'der' }, 'Leídos de caché'))),
          h('tbody', {}, [...modelos].sort((a, b) => b[1].nuevos - a[1].nuevos).map(([m, v]) => h('tr', {}, h('td', {}, m === 'codex' ? 'Total de la cuenta' : m), h('td', { class: 'der' }, corto(v.nuevos)), s.id !== 'codex' && h('td', { class: 'der' }, corto(v.cache))))))));
    });
    return [cab('Tokens', 'Claude se cuenta en tus máquinas conectadas. Codex es el total que informa tu cuenta, así que no son cifras comparables entre sí.'), h('div', { class: 'dos' }, bloques)];
  },
  maquinas: () => [cab('Máquinas'), h('div', { class: 'dos' }, datos.maquinas.length ? datos.maquinas.map((m) => h('section', { class: 'caja sub' },
    h('div', { class: 'fila' }, h('h2', {}, m.nombre), h('span', { class: `chip ${m.conectada ? 'sobra' : 'arregla'}` }, m.conectada ? 'Conectada' : 'Sin conexión')),
    m.sistema ? [h('p', { class: 'suave peq' }, `${m.sistema} · ${m.nucleos} núcleos · encendida ${dur(m.encendida)} · informe ${cuando(m.visto)}`),
      medidor('CPU', m.cpu_pct, pct(m.cpu_pct)), medidor('RAM', m.ram_pct, `${pct(m.ram_pct)} de ${m.ram_gb.toFixed(1).replace('.', ',')} GB`),
      m.disco_libre_gb != null && h('p', { class: 'peq' }, `Disco libre: ${Math.round(m.disco_libre_gb)} GB`),
      m.agentes.length ? h('table', {}, h('thead', {}, h('tr', {}, h('th', {}, 'Agente'), h('th', { class: 'der' }, 'Abierto'), h('th', { class: 'der' }, 'Memoria'))), h('tbody', {}, m.agentes.map((a) => h('tr', {}, h('td', {}, a.herramienta === 'claude' ? 'Claude Code' : 'Codex'), h('td', { class: 'der' }, dur(a.segundos)), h('td', { class: 'der' }, `${a.mb} MB`))))) : h('p', { class: 'suave peq' }, 'Ningún agente abierto.')]
      : h('p', { class: 'suave' }, 'Todavía no ha enviado ningún informe.'))) : h('p', { class: 'caja' }, 'No hay máquinas. Crea una con: orq machine add NOMBRE'))],
  decisiones: () => [cab('Decisiones', 'A quién conviene dar cada tarea y cómo salió.'), probar(),
    h('div', { class: 'caja desl' }, datos.decisiones.length ? h('table', {}, h('thead', {}, h('tr', {}, ['Nº', 'Tarea', 'Elegido', 'Motivo', 'Resultado'].map((t) => h('th', {}, t)))),
      h('tbody', {}, datos.decisiones.map((d) => h('tr', {}, h('td', {}, d.id), h('td', {}, d.tarea || 'Sin descripción', h('div', { class: 'suave peq' }, `${d.dificultad}, tamaño ${d.tam} · ${cuando(d.creada)}`)), h('td', {}, d.nombre), h('td', { class: 'peq motivo' }, d.motivo), h('td', {}, d.resultado ?? 'abierta')))))
      : h('p', {}, 'Aún no hay ninguna. Aparecerán cuando la skill use «orq route».'))],
};

function tarjeta(s) {
  return h('section', { class: 'caja sub' },
    h('div', { class: 'fila' }, h('h2', {}, s.nombre), h('span', { class: `chip ${s.estado}` }, ESTADO[s.estado])),
    s.ventanas.length ? s.ventanas.map((v) => ventana(v, s)) : h('div', {}, h('p', {}, s.error?.texto), h('p', { class: 'suave' }, s.error?.accion)),
    s.historial.length > 1 && linea(s));
}

function ventana(v, s) {
  if (v.estado === 'reiniciada') return h('div', { class: 'vent' }, h('h3', {}, titulo(v)), h('p', { class: 'suave' }, `Se reinició el ${cuando(v.reinicio)}. Falta una lectura nueva${s.id === 'claude' ? ': envía un mensaje en Claude Code' : ''}.`));
  let nota = null;
  if (v.estado === 'agotado') nota = 'Agotada hasta el reinicio.';
  else if (v.agota) nota = `A este ritmo se agota el ${cuando(Math.max(v.agota, datos.ahora))}.`;
  else if (v.proyeccion != null) nota = `A este ritmo llegarás al ${pct(v.proyeccion)}.`;
  return h('div', { class: 'vent' }, h('div', { class: 'fila' }, h('h3', {}, titulo(v)), h('span', { class: 'suave peq' }, v.reinicio ? `Se reinicia ${cuando(v.reinicio)}` : '')),
    h('p', {}, h('strong', {}, pct(v.usado)), h('span', { class: 'suave' }, ' usado', v.transcurrido != null ? ` · ha pasado el ${pct(v.transcurrido * 100)} del tiempo` : '')),
    h('div', { class: 'pista', role: 'img', 'aria-label': `${pct(v.usado)} usado${v.transcurrido != null ? `, ${pct(v.transcurrido * 100)} del tiempo transcurrido` : ''}` },
      h('div', { class: 'lleno', style: { width: `${Math.min(100, v.usado)}%`, background: color(s.id) } }),
      v.transcurrido != null && h('div', { class: 'ritmo', style: { left: `calc(${v.transcurrido * 100}% - 1px)` } })),
    h('p', { class: 'peq' }, nota, v.antigua && h('span', { class: 'suave' }, `${nota ? ' ' : ''}Leído el ${cuando(v.leido)}.`)));
}
const titulo = (v) => (v.nombre === 'semana' ? 'Semana' : `Ventana de ${v.nombre}`);
const medidor = (t, v, txt) => h('div', {}, h('div', { class: 'fila peq' }, h('span', {}, t), h('span', {}, txt)), h('div', { class: 'pista', style: { height: '8px' } }, h('div', { class: 'lleno', style: { width: `${v}%`, background: 'var(--suave)' } })));

function globo(caja, svg, W, puntos, texto) {
  const g = h('div', { class: 'globo', hidden: true }); caja.append(g);
  const mover = (ev) => {
    const r = svg.getBoundingClientRect(), x = ((ev.clientX - r.left) / r.width) * W;
    const p = puntos.reduce((a, b) => (Math.abs(b.x - x) < Math.abs(a.x - x) ? b : a));
    const e = r.width / W; g.hidden = false; g.textContent = texto(p);
    g.style.left = `${Math.min(r.width - 70, Math.max(70, p.x * e))}px`; g.style.top = `${p.y * e - 8}px`;
  };
  svg.addEventListener('pointermove', mover); svg.addEventListener('pointerdown', mover); svg.addEventListener('pointerleave', () => { g.hidden = true; });
}

function linea(s) {
  const W = 460, H = 120, A = 14, B = 98, fin = datos.ahora, ini = fin - 14 * 86400;
  const x = (t) => 4 + ((t - ini) / (fin - ini)) * (W - 40), y = (u) => B - (Math.min(100, u) / 100) * (B - A);
  const ps = s.historial.map((p) => ({ x: x(p.leido), y: y(p.usado), ...p }));
  // Escalones: entre lecturas el dato conocido no cambia.
  const d = ps.map((p, i) => (i ? `H${p.x.toFixed(1)}V${p.y.toFixed(1)}` : `M${p.x.toFixed(1)} ${p.y.toFixed(1)}`)).join('') + `H${x(fin)}`;
  const svg = h('svg', { viewBox: `0 0 ${W} ${H}`, role: 'img', 'aria-label': `Cuota semanal usada de ${s.nombre} en los últimos 14 días` },
    [0, 50, 100].map((u) => [h('line', { x1: 4, x2: W - 36, y1: y(u), y2: y(u), stroke: 'var(--linea)' }), h('text', { x: W - 30, y: y(u) + 4 }, `${u} %`)]),
    h('path', { d, fill: 'none', stroke: color(s.id), 'stroke-width': 2, 'stroke-linejoin': 'round' }),
    h('text', { x: 4, y: H - 4 }, fecha(ini, { day: 'numeric', month: 'short' })), h('text', { x: W - 36, y: H - 4, 'text-anchor': 'end' }, 'ahora'));
  const c = h('div', { class: 'graf' }, svg); globo(c, svg, W, ps, (p) => `${cuando(p.leido)}: ${pct(p.usado)}`);
  return h('div', {}, h('h3', { class: 'peq' }, 'Cuota semanal, últimos 14 días'), c);
}

function barras(mapa, col) {
  const W = 460, H = 150, A = 14, B = 126, dias = [], base = Date.parse(`${hoy()}T00:00:00Z`);
  for (let i = 29; i >= 0; i--) dias.push(new Date(base - i * 864e5).toISOString().slice(0, 10));
  const max = Math.max(1, ...dias.map((d) => mapa.get(d) ?? 0)), p = (W - 48) / 30;
  const et = (d) => new Intl.DateTimeFormat('es-ES', { timeZone: 'UTC', day: 'numeric', month: 'short' }).format(Date.parse(d));
  const ps = dias.map((d, i) => { const v = mapa.get(d) ?? 0; return { d, v, x: i * p + p / 2, y: B - (v / max) * (B - A) }; });
  const svg = h('svg', { viewBox: `0 0 ${W} ${H}`, role: 'img', 'aria-label': 'Tokens por día en los últimos 30 días' },
    [0, 0.5, 1].map((u) => { const yy = B - u * (B - A); return [h('line', { x1: 0, x2: W - 48, y1: yy, y2: yy, stroke: 'var(--linea)' }), h('text', { x: W - 42, y: yy + 4 }, corto(max * u))]; }),
    ps.filter((q) => q.v).map((q) => { const w = p - 3, x = q.x - w / 2, r = Math.min(3, B - q.y); return h('path', { d: `M${x} ${B}V${q.y + r}q0 ${-r} ${r} ${-r}h${w - 2 * r}q${r} 0 ${r} ${r}V${B}z`, fill: col }); }),
    h('text', { x: 0, y: H - 6 }, et(dias[0])), h('text', { x: W - 48, y: H - 6, 'text-anchor': 'end' }, 'hoy'));
  const c = h('div', { class: 'graf' }, svg); globo(c, svg, W, ps, (q) => `${et(q.d)}: ${corto(q.v)}`);
  return c;
}

function probar() {
  const sal = h('div', { 'aria-live': 'polite' }, reco);
  const sel = (n, t, xs, v) => h('label', {}, t, h('select', { name: n }, xs.map(([k, e]) => h('option', { value: k, selected: k === v }, e))));
  const f = h('form', { class: 'caja sub', onsubmit: async (ev) => {
    ev.preventDefault();
    try {
      const d = await api('/api/decidir', { dificultad: f.dificultad.value, tam: f.tam.value, prueba: true });
      reco = h('div', {}, h('h3', {}, d.elegido?.nombre ?? 'Ninguna opción'), h('p', {}, d.motivo),
        d.alternativas.length ? h('p', { class: 'suave peq' }, `Si falla: ${d.alternativas.map((a) => a.nombre).join(', ')}.`) : null,
        d.descartados.map((x) => h('p', { class: 'suave peq' }, `Descartado: ${x.nombre}, ${x.motivo}.`)));
    } catch (e) { reco = h('p', { class: 'error' }, e.message); }
    sal.replaceChildren(reco);
  } }, h('h2', {}, '¿A quién le doy esta tarea?'),
  h('div', { class: 'probar' }, sel('dificultad', 'Dificultad', [['baja', 'Baja'], ['media', 'Media'], ['alta', 'Alta']], 'media'), sel('tam', 'Tamaño', [['s', 'Pequeña'], ['m', 'Mediana'], ['l', 'Grande']], 'm'), h('button', { class: 'boton pr' }, 'Recomendar')), sal);
  return f;
}

cargar();
setInterval(() => { if (!document.hidden && datos !== null || caido) cargar(); }, 30000);
document.addEventListener('visibilitychange', () => { if (!document.hidden && datos) cargar(); });
