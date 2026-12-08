'use strict';

const $ = (selector) => document.querySelector(selector);
const side = $('#side');
const primary = $('#primary');
const masthead = $('.masthead');
const map = $('#map-window');
const plane = $('#map-plane');
const narrow = matchMedia('(max-width: 800px), (orientation: portrait)');
const tabs = ['map', 'notes', 'directory'];
const stack = [];
let tab = 'map';
let editing = false;
let directoryQuery = '';

const defaultNote = {
  title: 'La deuda del barquero',
  body: 'La marea bajó antes del amanecer. En el embarcadero encontramos una cuerda cortada y un sello de cobre bajo las tablas.\n\nIria llevó al grupo hasta el almacén, pero pidió que nadie nombrara al barquero delante de los vigías.',
};
let note = { ...defaultNote };
try {
  const saved = JSON.parse(localStorage.getItem('valdumbria-session-07'));
  if (typeof saved?.title === 'string' && typeof saved?.body === 'string') note = saved;
} catch {
  // Some browser profiles disable storage for local files.
}

const records = {
  shop: { type: 'Tienda', name: 'El Farol de Cobre', context: 'Puerto Candil · Barrio del muelle' },
  bridge: { type: 'Lugar', name: 'Paso de la Garza', context: 'Río Somero' },
  lantern: { type: 'Objeto de catálogo', name: 'Linterna de marea', context: 'Equipo de viaje' },
  cord: { type: 'Objeto de catálogo', name: 'Cordel encerado', context: 'Equipo de viaje' },
  iria: { type: 'PNJ', name: 'Iria Salobre', context: 'Guardamuelles de Puerto Candil' },
};
const entry = (id, description = records[id].context) => `<button class="entry" data-open="${id}"><span>${records[id].name}<small>${description}</small></span><span aria-hidden="true">→</span></button>`;

function renderSide() {
  const current = stack.at(-1);
  const expanded = current?.id;
  document.querySelectorAll('.pin').forEach((pin) => {
    pin.setAttribute('aria-expanded', String(pin.dataset.open === expanded));
  });
  const overlay = narrow.matches && Boolean(current);
  document.body.classList.toggle('detail-open', overlay);
  primary.inert = overlay;
  masthead.inert = overlay;
  if (overlay) {
    side.setAttribute('role', 'dialog');
    side.setAttribute('aria-modal', 'true');
    side.setAttribute('aria-labelledby', 'record-title');
    side.removeAttribute('aria-label');
  } else {
    side.removeAttribute('role');
    side.removeAttribute('aria-modal');
    side.removeAttribute('aria-labelledby');
    side.setAttribute('aria-label', 'Referencia');
  }
  if (!current) {
    side.innerHTML = {
      map: `<p class="eyebrow">Referencia del mapa</p><div class="side-head"><h2>Lugares</h2></div>
        <p class="muted" id="era-summary"></p>${entry('shop')}${entry('bridge')}`,
      notes: `<p class="eyebrow">Referencia de sesión</p><div class="side-head"><h2>Vínculos</h2></div>${entry('iria')}`,
      directory: `<p class="eyebrow">Referencia</p><div class="side-head"><h2>Ficha</h2></div><p class="muted">Selecciona un registro para consultar sus detalles.</p>`,
    }[tab];
    updateEraSummary();
    return;
  }
  const { id } = current;
  const previous = stack.at(-2);
  const backLabel = previous ? records[previous.id].name : { map: 'Mapa', notes: 'Sesión 07', directory: 'Directorio' }[tab];
  side.innerHTML = `<button class="back" data-back>← ${backLabel}</button>
    <div class="side-head"><p class="eyebrow">${records[id].type}</p>
    <h2 tabindex="-1" id="record-title">${records[id].name}</h2><p class="muted">${records[id].context}</p></div>${recordContent(id)}`;
  side.scrollTop = current.scroll;
}

function recordContent(id) {
  const past = $('#era').value === 'past';
  const content = {
    shop: `<img class="hero" src="farol.svg" alt="Tienda de madera con un farol encendido sobre la entrada">
      <p>${past ? 'La tienda aún ocupa el almacén antiguo del puerto.' : 'Una tienda de pertrechos bajo una techumbre de cobre. Abre con la primera campana del muelle.'}</p>
      <h3 id="stock-title">Inventario</h3>
      <table class="inventory" aria-labelledby="stock-title">
        <thead><tr><th scope="col">Objeto</th><th scope="col">Precio</th><th scope="col">Unidades</th></tr></thead>
        <tbody>
          <tr><td><button data-open="lantern">Linterna de marea</button></td><td>12 pc</td><td>${past ? 1 : 3}</td></tr>
          <tr><td><button data-open="cord">Cordel encerado</button></td><td>2 pc</td><td>${past ? 6 : 0}</td></tr>
        </tbody>
      </table><small>pc = piezas de cobre. El precio es por unidad.</small>`,
    lantern: `<p>Una lámpara de estaño con un cierre de rosca que protege la mecha del viento.</p>
      <dl><dt>Uso</dt><dd>Señalización nocturna y travesías costeras.</dd><dt>Material</dt><dd>Estaño y cristal ahumado</dd><dt>Precio de catálogo</dt><dd>12 piezas de cobre</dd></dl>`,
    cord: `<p>Diez metros de fibra trenzada y encerada para resistir la humedad.</p>
      <dl><dt>Precio de catálogo</dt><dd>2 piezas de cobre</dd><dt>Disponibilidad en El Farol de Cobre</dt><dd>${past ? '6 unidades' : 'Agotado'}</dd></dl>`,
    bridge: `<p>${past ? 'El vado antiguo permite cruzar el Somero en bajamar.' : 'La pasarela actual se levantó río abajo tras la crecida.'}</p>
      <h3>Registros vinculados</h3><p class="muted">Aún no hay registros vinculados.</p>`,
    iria: `<img class="hero" src="iria.svg" alt="Retrato ilustrado de Iria Salobre con chaqueta verde y broche de latón">
      <p>Conoce los turnos de los vigías y guarda una copia de las llaves del almacén.</p>
      <dl><dt>Ubicación habitual</dt><dd>Embarcadero norte · Puerto Candil</dd></dl>
      <h3>Relaciones</h3><ul><li><strong>Nuno Vela</strong> · le debe un favor al barquero.</li>
      <li><strong>Vigías del Junco</strong> · responde ante su capitana.</li></ul>`,
  };
  return content[id];
}

function openRecord(trigger) {
  const previous = stack.at(-1);
  if (previous) previous.scroll = side.scrollTop;
  stack.push({ id: trigger.dataset.open, trigger, fromSide: side.contains(trigger), scroll: 0 });
  renderSide();
  $('#record-title').focus({ preventScroll: true });
}

function back() {
  const closed = stack.pop();
  if (!closed) return;
  renderSide();
  const target = closed.fromSide
    ? side.querySelector(`[data-open="${closed.id}"]`)
    : closed.trigger;
  (target?.isConnected ? target : side.querySelector('[data-back]'))?.focus({ preventScroll: true });
}

function renderNote() {
  $('#notes').innerHTML = `<div class="section-head"><div><p class="eyebrow">Cuaderno de campaña</p><h1 id="notes-title" tabindex="-1">Sesiones</h1></div></div>
    <article class="reading"><p class="eyebrow">Sesión 07 · Puerto Candil</p>
    ${editing ? `<form id="note-form"><h2 tabindex="-1" id="note-heading">Editar nota</h2>
      <label>Título<input name="title" required maxlength="120"></label>
      <label>Nota<textarea name="body" required></textarea></label>
      <div class="actions"><button class="action" type="submit">Guardar cambios</button><button type="button" id="cancel-note">Cancelar</button></div>
    </form>` : `<h2 tabindex="-1" id="note-heading"></h2><div id="note-body"></div>
      <p>Pista pendiente: preguntar a <button class="text-link" data-open="iria">Iria Salobre</button> por el sello.</p>
      <div class="actions"><button id="edit-note">Editar nota</button></div>`}
      <div id="note-status" role="status"></div>
    </article>`;
  if (editing) {
    $('#note-form').elements.title.value = note.title;
    $('#note-form').elements.body.value = note.body;
    return;
  }
  $('#note-heading').textContent = note.title;
  for (const paragraph of note.body.split(/\n\s*\n/)) {
    const element = document.createElement('p');
    element.textContent = paragraph;
    $('#note-body').append(element);
  }
}

function renderDirectory() {
  $('#directory').innerHTML = `<div class="section-head"><div><p class="eyebrow">Archivo de campaña</p><h1 id="directory-title" tabindex="-1">Directorio</h1></div></div>
    <label class="directory-search">Buscar por nombre, tipo o lugar<input id="search" type="search" autocomplete="off"></label>
    <p id="results-count" class="muted" role="status"></p><div id="results"></div>`;
  $('#search').value = directoryQuery;
  filterDirectory();
}

function normalize(text) {
  return text.toLocaleLowerCase('es').normalize('NFD').replace(/\p{Diacritic}/gu, '');
}

function filterDirectory() {
  const query = normalize(directoryQuery.trim());
  const ids = Object.keys(records).filter((id) => normalize(Object.values(records[id]).join(' ')).includes(query));
  $('#results-count').textContent = ids.length === 1 ? '1 registro' : `${ids.length} registros`;
  $('#results').innerHTML = ids.length
    ? ids.map((id) => entry(id, `${records[id].type} · ${records[id].context}`)).join('')
    : '<p class="muted">No hay coincidencias. Prueba otro término.</p>';
}

function switchTab(next) {
  if (tab === next) return;
  stack.length = 0;
  tab = next;
  for (const name of tabs) {
    $('#' + name).hidden = name !== tab;
    const button = $(`[data-tab="${name}"]`);
    if (name === tab) button.setAttribute('aria-current', 'page');
    else button.removeAttribute('aria-current');
  }
  if (tab === 'notes' && !document.getElementById('note-heading')) renderNote();
  if (tab === 'directory') renderDirectory();
  if (tab === 'map') drawMap();
  renderSide();
  $(`#${tab}-title`).focus();
}

document.addEventListener('click', (event) => {
  const button = event.target.closest('button');
  if (!button) return;
  if (button.dataset.tab) switchTab(button.dataset.tab);
  if (button.hasAttribute('data-back')) back();
  if (button.dataset.open) openRecord(button);
  if (button.id === 'edit-note' || button.id === 'cancel-note') {
    editing = button.id === 'edit-note';
    renderNote();
    $(editing ? '#note-form input' : '#edit-note').focus();
  }
});

document.addEventListener('submit', (event) => {
  if (event.target.id !== 'note-form') return;
  event.preventDefault();
  const form = event.target;
  const title = form.elements.title.value.trim();
  const body = form.elements.body.value.trim();
  if (!title || !body) {
    const field = title ? form.elements.body : form.elements.title;
    field.setCustomValidity('Escribe algo antes de guardar.');
    field.reportValidity();
    return;
  }
  note = { title, body };
  let message = 'Cambios guardados en este navegador.';
  try {
    localStorage.setItem('valdumbria-session-07', JSON.stringify(note));
  } catch {
    message = 'Cambios aplicados durante esta visita.';
  }
  editing = false;
  renderNote();
  $('#note-heading').focus();
  $('#note-status').textContent = message;
});

document.addEventListener('input', (event) => {
  if (event.target.id === 'search') {
    directoryQuery = event.target.value;
    filterDirectory();
  }
  if (event.target.form?.id === 'note-form') event.target.setCustomValidity('');
});

document.addEventListener('keydown', (event) => {
  if (!stack.length) return;
  if (event.key === 'Escape') {
    event.preventDefault();
    back();
  }
  if (event.key !== 'Tab' || !narrow.matches) return;
  const controls = [...side.querySelectorAll('button:not(:disabled)')];
  const first = controls[0];
  const last = controls.at(-1);
  const focused = document.activeElement;
  if (focused === $('#record-title') && event.shiftKey) {
    event.preventDefault();
    first.focus();
  } else if (focused === last && !event.shiftKey || focused === first && event.shiftKey) {
    event.preventDefault();
    (event.shiftKey ? last : first).focus();
  }
});

narrow.addEventListener('change', () => {
  if (!stack.length) return;
  stack.at(-1).scroll = side.scrollTop;
  renderSide();
  $('#record-title').focus({ preventScroll: true });
});

const viewport = { x: 500, y: 325, zoom: 1 };
let drag;
const scale = () => Math.max(map.clientWidth / 1000, map.clientHeight / 650) * viewport.zoom;
const clamp = (value, min, max) => Math.min(max, Math.max(min, value));

function drawMap() {
  if (!map.clientWidth) return;
  const factor = scale();
  const halfWidth = map.clientWidth / factor / 2;
  const halfHeight = map.clientHeight / factor / 2;
  viewport.x = clamp(viewport.x, halfWidth, 1000 - halfWidth);
  viewport.y = clamp(viewport.y, halfHeight, 650 - halfHeight);
  plane.style.transform = `translate(${map.clientWidth / 2 - viewport.x * factor}px, ${map.clientHeight / 2 - viewport.y * factor}px) scale(${factor})`;
  plane.style.setProperty('--counter-scale', 1 / factor);
  const zoomLabel = `${Math.round(viewport.zoom * 100)} %`;
  if ($('#zoom-level').value !== zoomLabel) $('#zoom-level').value = zoomLabel;
  $('#zoom-in').disabled = viewport.zoom >= 3;
  $('#zoom-out').disabled = viewport.zoom <= 1;
}

function zoom(multiplier, offsetX = 0, offsetY = 0) {
  const before = scale();
  viewport.zoom = clamp(Math.round(viewport.zoom * multiplier * 100) / 100, 1, 3);
  const shift = 1 / before - 1 / scale();
  viewport.x += offsetX * shift;
  viewport.y += offsetY * shift;
  drawMap();
}

$('#zoom-in').onclick = () => zoom(1.25);
$('#zoom-out').onclick = () => zoom(.8);
$('#zoom-reset').onclick = () => {
  Object.assign(viewport, { x: 500, y: 325, zoom: 1 });
  drawMap();
};

map.addEventListener('wheel', (event) => {
  if (event.ctrlKey || event.metaKey || event.target.closest('.map-tools')) return;
  event.preventDefault();
  const bounds = map.getBoundingClientRect();
  zoom(event.deltaY < 0 ? 1.12 : 1 / 1.12,
    event.clientX - bounds.left - map.clientWidth / 2,
    event.clientY - bounds.top - map.clientHeight / 2);
}, { passive: false });

map.addEventListener('pointerdown', (event) => {
  if (!event.isPrimary || event.button !== 0 || event.target.closest('button')) return;
  drag = { id: event.pointerId, x: event.clientX, y: event.clientY };
  map.setPointerCapture(drag.id);
  map.classList.add('dragging');
});
map.addEventListener('pointermove', (event) => {
  if (drag?.id !== event.pointerId) return;
  viewport.x -= (event.clientX - drag.x) / scale();
  viewport.y -= (event.clientY - drag.y) / scale();
  drag.x = event.clientX;
  drag.y = event.clientY;
  drawMap();
});
map.addEventListener('lostpointercapture', () => {
  drag = undefined;
  map.classList.remove('dragging');
});

const arrows = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
map.addEventListener('keydown', (event) => {
  if (event.target !== map) return;
  const direction = arrows[event.key];
  if (!direction && !['+', '=', '-'].includes(event.key)) return;
  event.preventDefault();
  if (direction) {
    viewport.x += direction[0] * 44 / scale();
    viewport.y += direction[1] * 44 / scale();
    drawMap();
  } else {
    zoom(event.key === '-' ? .8 : 1.25);
  }
});

map.addEventListener('focusin', (event) => {
  if (!event.target.classList.contains('pin')) return;
  const pin = event.target;
  // Bring a keyboard-reached marker into view if panning has clipped it.
  const bounds = map.getBoundingClientRect();
  const marker = pin.getBoundingClientRect();
  if (marker.left < bounds.left || marker.right > bounds.right || marker.top < bounds.top || marker.bottom > bounds.bottom) {
    viewport.x = pin.offsetLeft;
    viewport.y = pin.offsetTop;
    drawMap();
  }
  map.scrollLeft = 0;
  map.scrollTop = 0;
});

function updateEraSummary() {
  const summary = $('#era-summary');
  if (summary) summary.textContent = $('#era').value === 'past'
    ? 'Antes de la crecida, el camino cruza el río por el vado antiguo.'
    : 'La pasarela de la Garza conecta el muelle con el camino del salitre.';
}

$('#era').addEventListener('change', (event) => {
  map.dataset.era = event.target.value;
  if (stack.length) renderSide();
  else updateEraSummary();
});
new ResizeObserver(drawMap).observe(map);
renderSide();
