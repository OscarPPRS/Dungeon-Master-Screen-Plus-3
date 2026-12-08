const records = {
  estuario: {
    name: 'El Estuario de Sal',
    region: 'Costa de la Aguja',
    intro: 'La marea ha dejado al descubierto un camino de piedra. En el puerto, alguien lleva días vendiendo mapas de un lugar que todavía no existe.',
    session: 'La última campana',
    number: '04',
    agenda: 'Cruzar el espigón antes de la pleamar y decidir quién custodia el cuaderno de mareas.',
    entries: [
      ['farera', 'Iria Vela', 'Personaje', 'Cuaderno de campaña', 'La farera lleva tres noches oyendo la campana desde el agua. Cambiará la llave del depósito por una escolta hasta el espigón.', 'IV'],
      ['espigon', 'Espigón de las Nueve Linternas', 'Lugar', 'Atlas de campaña', 'El paso de piedra queda al aire durante una hora. En la novena linterna hay una caja de cobre con un cierre de presión.'],
      ['cuaderno', 'Cuaderno de mareas', 'Objeto', 'Bitácora de mesa', 'Las últimas tres páginas anotan una segunda pleamar a medianoche. En el margen figura el nombre de Iria Vela.'],
      ['senal', 'La señal del puerto', 'Nota', 'Bitácora de mesa', 'Dos destellos indican paso libre. Un tercer destello avisa de que alguien ya ha cruzado.']
    ]
  },
  brezal: {
    name: 'El Brezal de Vidrio',
    region: 'Valles del Norte',
    intro: 'Desde que heló en pleno verano, las sendas cambian de sitio al amanecer. Una caravana espera al otro lado de la garganta.',
    session: 'El puente de escarcha',
    number: '02',
    agenda: 'Encontrar una ruta hacia la caravana y averiguar quién mantiene encendidos los braseros del puente.',
    entries: [
      ['guia', 'Nuno Fresno', 'Personaje', 'Cuaderno de campaña', 'El guía recuerda un paso seco bajo el puente. Pide que nadie toque las piedras blancas.', 'NF'],
      ['puente', 'Puente de las Brasas', 'Lugar', 'Atlas de campaña', 'Los braseros marcan los tramos firmes. La garganta tiene un sendero de servicio en la pared oriental.'],
      ['espejo', 'Espejo del arriero', 'Objeto', 'Bitácora de mesa', 'Al reflejar las llamas muestra el contorno del camino de la mañana siguiente.'],
      ['caravana', 'Rastro de la caravana', 'Nota', 'Bitácora de mesa', 'Tres huellas de mula se desvían hacia un refugio marcado con una cinta verde.']
    ]
  }
};

const paths = {
  preparar: [
    ['portada', 'Portada', '⌂'], ['sesion', 'Sesiones', '▤'],
    ['lugares', 'Lugares', '◇'], ['personajes', 'Personajes', '○'], ['notas', 'Notas', '≡']
  ],
  dirigir: [
    ['portada', 'Portada', '⌂'], ['sesion', 'Mesa de juego', '▤'],
    ['lugares', 'Mapa y lugares', '◇'], ['personajes', 'Personajes', '○'], ['notas', 'Consulta rápida', '≡']
  ]
};
const sections = { lugares: ['Lugar'], personajes: ['Personaje'], notas: ['Objeto', 'Nota'] };
const main = document.querySelector('#main');
const nav = document.querySelector('#nav');
const campaignSelect = document.querySelector('#campaign');
const search = document.querySelector('#search');
const searchButton = document.querySelector('#open-search');
const query = document.querySelector('#query');
const results = document.querySelector('#results');
let campaignId = 'estuario';
let mode = 'preparar';

for (const [id, campaign] of Object.entries(records)) {
  campaignSelect.add(new Option(campaign.name, id));
}

const campaign = () => records[campaignId];
const page = () => location.hash.slice(1) || 'portada';

function map() {
  return '<figure class="map"><canvas aria-hidden="true"></canvas><figcaption>Mapa de campaña · Espacio para tu imagen</figcaption></figure>';
}

function item([id, name, type, origin]) {
  return '<li><a class="item" href="#' + id + '"><span><strong>' + name +
    '</strong><small class="meta">' + type + ' · ' + origin +
    '</small></span><span class="item-arrow" aria-hidden="true">→</span></a></li>';
}

function items(entries) {
  return '<ul class="items">' + entries.map(item).join('') + '</ul>';
}

function cover(data) {
  return '<section class="hero"><div class="hero-copy"><p class="eyebrow">' + data.region +
    '</p><h1>' + data.name + '</h1><p>' + data.intro +
    '</p><a class="action primary" href="#sesion">' + (mode === 'dirigir' ? 'Abrir mesa de juego' : 'Preparar la sesión') +
    ' <span aria-hidden="true">&nbsp; →</span></a></div>' + map() +
    '</section><div class="dashboard"><section class="panel session"><p class="eyebrow">' +
    (mode === 'dirigir' ? 'En mesa' : 'Próxima sesión') + ' · ' + data.number +
    '</p><h2>' + data.session + '</h2><p class="muted">' + data.agenda +
    '</p><a class="action" href="#sesion">Ver agenda</a></section>' +
    '<section class="panel"><div class="section-head"><h2>Referencias de sesión</h2></div>' +
    items(data.entries.slice(0, 3)) + '</section></div>';
}

function heading(label, title) {
  return '<header class="view-head"><p class="eyebrow">' + label + '</p><h1>' + title + '</h1></header>';
}

function render() {
  const data = campaign();
  const current = page();
  const entry = data.entries.find(([id]) => id === current);
  const links = paths[mode];
  const activeSection = entry
    ? Object.keys(sections).find(key => sections[key].includes(entry[2]))
    : current;
  nav.innerHTML = links.map(([id, label, icon]) =>
    '<a href="#' + id + '"' + (activeSection === id ? ' aria-current="page"' : '') +
    '><span aria-hidden="true">' + icon + '</span>' + label + '</a>').join('');

  if (entry) {
    const [, name, type, origin, description, initials] = entry;
    main.innerHTML = heading(type + ' · ' + origin, name) + '<section class="panel detail"><p>' +
      description + '</p>' + (initials ? '<figure class="portrait"><figcaption><b aria-hidden="true">' +
      initials + '</b>Espacio para tu retrato</figcaption></figure>' : '') + '</section>';
  } else if (current === 'sesion') {
    main.innerHTML = heading('Sesión ' + data.number, data.session) +
      '<div class="dashboard"><section class="panel session"><h2>Agenda</h2><p>' + data.agenda +
      '</p></section><section class="panel"><div class="section-head"><h2>Referencias de sesión</h2></div>' +
      items(data.entries) + '</section></div>';
  } else if (Object.hasOwn(sections, current)) {
    const [, title] = links.find(([id]) => id === current);
    main.innerHTML = heading(data.name, title) +
      (current === 'lugares' ? '<div class="hero">' + map() + '<section class="panel">' : '<section class="panel">') +
      items(data.entries.filter(entry => sections[current].includes(entry[2]))) + '</section>' +
      (current === 'lugares' ? '</div>' : '');
  } else {
    main.innerHTML = cover(data);
  }
  observeMap();
}

function normalized(value) {
  return value.toLocaleLowerCase('es').normalize('NFD').replace(/\p{Diacritic}/gu, '');
}

function updateResults() {
  const terms = normalized(query.value).trim().split(/\s+/).filter(Boolean);
  const data = campaign();
  const entries = [
    ['sesion', data.session, 'Sesión', 'Agenda de campaña'],
    ...data.entries
  ];
  const matches = entries.filter(([, name, type, origin]) => {
    const searchable = normalized([name, type, origin].join(' '));
    return terms.every(term => searchable.includes(term));
  });
  document.querySelector('#search-count').textContent = matches.length === 1
    ? '1 resultado' : matches.length + ' resultados';
  results.innerHTML = matches.map(item).join('');
}

function openSearch() {
  query.value = '';
  updateResults();
  search.showModal();
  query.focus();
}

searchButton.addEventListener('click', openSearch);
document.querySelector('#close-search').addEventListener('click', () => search.close());
search.addEventListener('close', () => {
  if (!search.returnValue) searchButton.focus();
  search.returnValue = '';
});
query.addEventListener('input', updateResults);
results.addEventListener('click', event => {
  const link = event.target.closest('a');
  if (!link || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
  event.preventDefault();
  search.close('result');
  if (location.hash === link.hash) main.focus();
  else location.hash = link.hash;
});
document.addEventListener('keydown', event => {
  if (event.key !== '/' || event.ctrlKey || event.altKey || event.metaKey || search.open ||
      event.target.closest('input, textarea, select, [contenteditable]')) return;
  event.preventDefault();
  openSearch();
});
campaignSelect.addEventListener('change', () => {
  campaignId = campaignSelect.value;
  if (page() !== 'portada') {
    history.replaceState(null, '', '#portada');
  }
  render();
});
document.querySelector('.modes').addEventListener('change', event => {
  mode = event.target.value;
  render();
});
document.querySelector('.compare').addEventListener('click', event => {
  const button = event.target.closest('button');
  if (!button) return;
  document.documentElement.dataset.direction = button.dataset.direction;
  for (const option of document.querySelectorAll('.compare button')) {
    option.setAttribute('aria-pressed', String(option === button));
  }
  drawMap();
});
window.addEventListener('hashchange', () => {
  render();
  main.focus();
});

const mapObserver = new ResizeObserver(drawMap);
function observeMap() {
  mapObserver.disconnect();
  const canvas = main.querySelector('canvas');
  if (canvas) mapObserver.observe(canvas);
}

function drawMap() {
  const canvas = main.querySelector('canvas');
  if (!canvas) return;
  const { width, height } = canvas.getBoundingClientRect();
  const scale = window.devicePixelRatio || 1;
  canvas.width = width * scale;
  canvas.height = height * scale;
  const context = canvas.getContext('2d');
  context.scale(scale, scale);
  const palette = getComputedStyle(canvas);
  const color = key => palette.getPropertyValue('--map-' + key).trim();
  const gradient = context.createRadialGradient(width * .6, height * .35, 10, width * .6, height * .45, width * .65);
  gradient.addColorStop(0, palette.getPropertyValue('--map').trim());
  gradient.addColorStop(1, color('edge'));
  context.fillStyle = gradient;
  context.fillRect(0, 0, width, height);

  context.strokeStyle = color('line');
  context.globalAlpha = .18;
  for (let x = 20; x < width; x += 24) {
    context.beginPath();
    context.moveTo(x, 0);
    context.lineTo(x, height);
    context.stroke();
  }
  for (let y = 16; y < height; y += 24) {
    context.beginPath();
    context.moveTo(0, y);
    context.lineTo(width, y);
    context.stroke();
  }
  const hills = campaignId === 'estuario'
    ? [[.27, .32, 1], [.76, .68, 2]]
    : [[.68, .28, 4], [.3, .71, 5]];
  context.globalAlpha = .59;
  for (const [cx, cy, phase] of hills) {
    for (let ring = 1; ring < 12; ring++) {
      const radius = ring * Math.min(width, height) * .029;
      context.beginPath();
      for (let step = 0; step <= 120; step++) {
        const angle = step / 120 * Math.PI * 2;
        const wave = 1 + .21 * Math.sin(angle * 3 + phase) + .09 * Math.cos(angle * 5 + ring / 6);
        const x = cx * width + Math.cos(angle) * radius * wave * 1.5;
        const y = cy * height + Math.sin(angle) * radius * wave;
        if (step === 0) context.moveTo(x, y);
        else context.lineTo(x, y);
      }
      context.closePath();
      context.stroke();
    }
  }
  context.globalAlpha = .95;
  context.setLineDash([4, 5]);
  context.beginPath();
  context.moveTo(width * .13, height * .69);
  context.bezierCurveTo(width * .52, height * .81, width * .39, height * .18, width * .76, height * .26);
  context.stroke();
  context.setLineDash([]);
  context.fillStyle = color('line');
  for (const [x, y] of [[.13, .69], [.76, .26]]) {
    context.beginPath();
    context.arc(width * x, height * y, 4, 0, Math.PI * 2);
    context.fill();
  }
  context.font = '17px Georgia';
  context.textAlign = 'center';
  context.fillText('✦', width - 32, 36);
}
render();
