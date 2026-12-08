const roster = [
  { id: 'iria', name: 'Iria del Junco', initials: 'IJ', art: 'iria', role: 'Aliada · Exploradora', initiative: 18, max: 28, defense: 14, move: 'Flecha de junco · +5 al ataque · 1d8 + 3 PG.' },
  { id: 'vigia', name: 'Vigía del Vado', initials: 'VV', art: 'vigia', role: 'Adversario · Guardián', initiative: 15, max: 34, defense: 16, move: 'Pica de peaje · +5 al ataque · 1d10 + 2 PG.' },
  { id: 'taro', name: 'Taro Candil', initials: 'TC', art: 'taro', role: 'Aliado · Farolero', initiative: 12, max: 22, defense: 12, move: 'Chispa de candil · +4 al ataque · 1d6 + 2 PG.' },
  { id: 'bruma', name: 'Bruma de Ceniza', initials: 'BC', art: 'bruma', role: 'Adversaria · Acechadora', initiative: 10, max: 18, defense: 13, move: 'Zarpazo de hollín · +4 al ataque · 1d6 + 2 PG.' },
  { id: 'eco', name: 'Eco de Escoria', initials: 'EE', role: 'Adversario · Esbirro', initiative: 7, max: 12, defense: 11, move: 'Piedra de escoria · +3 al ataque · 1d4 + 1 PG.' },
];

const byId = id => document.getElementById(id);
const preview = byId('preview');
const combat = byId('combat');
const turns = byId('turns');
const order = byId('order');
const undo = byId('undo');
const amount = byId('amount');
const duration = byId('duration');
const profile = byId('profile');
const history = [];
const conditionRules = {
  Aturdido: 'Revisa si puede actuar antes de resolver su turno.',
  Marcado: 'Recuerda comprobar qué efecto originó la marca.',
  Enredado: 'Revisa su movimiento antes de desplazar la miniatura.',
};
let state;
let selected;

function portrait(person) {
  const img = person.art ? `<img alt="" src="art/${person.art}.webp">` : '';
  return `<span class="portrait" aria-hidden="true">${person.initials}${img}</span>`;
}

document.addEventListener('error', event => {
  if (event.target.matches?.('.portrait img')) event.target.remove();
}, true);

function healthBar(person) {
  const percent = person.hp / person.max * 100;
  const low = percent <= 30 ? ' low' : '';
  return `<span class="hp"><span>${person.hp} / ${person.max} PG</span>
    <span class="hp-track" aria-hidden="true"><span class="hp-fill${low}" style="display:block;width:${percent}%"></span></span></span>`;
}

byId('preview-roster').innerHTML = roster.map(person => `
  <article class="roster-card">${portrait(person)}<div class="roster-copy">
    <strong>${person.name}</strong><span class="meta">${person.role.split(' · ')[0]} · ${person.max} PG</span>
    <label>Iniciativa<input type="number" step="1" value="${person.initiative}" aria-label="Iniciativa de ${person.name}"></label>
  </div></article>`).join('');

function turnCard(person, current) {
  return `<div class="turn-card${current ? ' active' : ''}">${portrait(person)}
    <div><p class="eyebrow">${current ? 'Turno activo' : 'Siguiente turno'}</p>
    <strong class="turn-name">${person.name}</strong>
    ${person.hp === 0 ? '<span class="tag downed">0 PG</span>' : ''}
    ${current && person.conditions.length ? `<span class="tag">${person.conditions.map(item => item.name).join(' · ')}</span>` : ''}</div></div>`;
}

function render() {
  const active = state.people[state.turn];
  const next = state.people[(state.turn + 1) % state.people.length];
  const focused = document.activeElement;
  const nextFocused = focused.id === 'next';
  const focusedFighter = focused.dataset.fighter;
  const focusedRemoval = focused.dataset.remove;
  turns.innerHTML = `<div class="turnbar">
    <div class="round"><span class="eyebrow">Ronda</span><strong>${state.round}</strong></div>
    ${turnCard(active, true)}${turnCard(next, false)}
    <button class="primary" id="next" type="button">Avanzar turno <span aria-hidden="true">→</span></button>
  </div>`;
  order.innerHTML = state.people.map((person, index) => {
    const position = index === state.turn ? 'Turno activo' : person === next ? 'Siguiente' : '';
    return `<button class="fighter" data-fighter="${person.id}" aria-pressed="${person.id === selected}" type="button">
      <span class="initiative" aria-label="Iniciativa ${person.initiative}">${person.initiative}</span>${portrait(person)}
      <span><strong>${person.name}</strong><span class="meta">${person.role}</span><br>
      ${position ? `<span class="tag">${position}</span>` : ''}
      ${person.hp === 0 ? '<span class="tag downed">A 0 PG</span>' : ''}
      ${person.conditions.length ? `<span class="tag">${person.conditions.length} cond.</span>` : ''}</span>${healthBar(person)}
    </button>`;
  }).join('');

  const person = state.people.find(entry => entry.id === selected);
  const notices = [];
  if (person.hp === 0) notices.push('A 0 PG. Revisa si corresponde resolver su caída antes de continuar.');
  if (person.conditions.length && person === active) {
    notices.push(...person.conditions.map(item => conditionRules[item.name]));
  }
  profile.innerHTML = `<div class="profile">${portrait(person)}
    <p class="eyebrow">${person.role}</p><h2>${person.name}</h2>${healthBar(person)}</div>
    ${notices.length ? `<p class="alert${person.hp === 0 ? ' downed' : ''}">${notices.join(' ')}</p>` : ''}
    ${person.conditions.length ? `<ul class="conditions" aria-label="Condiciones vigentes">${person.conditions.map(item => `<li>
      <span>${item.name} · ${item.left} ${item.left === 1 ? 'turno' : 'turnos'}</span>
      <button data-remove="${item.name}" type="button" aria-label="Quitar ${item.name}">Quitar</button></li>`).join('')}</ul>` : ''}`;
  byId('reference').innerHTML = `<p>Defensa ${person.defense}</p><p>${person.move}</p>`;
  undo.disabled = history.length === 0;
  if (nextFocused) byId('next').focus({ preventScroll: true });
  if (focusedFighter) order.querySelector(`[data-fighter="${focusedFighter}"]`).focus({ preventScroll: true });
  if (focusedRemoval) {
    const replacement = profile.querySelector(`[data-remove="${focusedRemoval}"]`) ?? byId('condition-type');
    replacement.focus({ preventScroll: true });
  }
}

function announce(message) {
  byId('event').textContent = message;
}

function remember(label) {
  history.push({ state: structuredClone(state), selected, label });
}

function clearError(input) {
  const message = byId(input.getAttribute('aria-describedby'));
  message.hidden = true;
  message.textContent = '';
  input.removeAttribute('aria-invalid');
}

function readPositive(input, limit) {
  clearError(input);
  const value = Number(input.value.trim());
  if (/^\d+$/.test(input.value.trim()) && Number.isSafeInteger(value) && value >= 1 && value <= limit) return value;
  const message = byId(input.getAttribute('aria-describedby'));
  message.textContent = `Introduce un número entero entre 1 y ${limit}.`;
  message.hidden = false;
  input.setAttribute('aria-invalid', 'true');
  input.focus();
  return null;
}

document.querySelector('[data-start]').addEventListener('click', () => {
  const inputs = [...preview.querySelectorAll('input')];
  const invalid = inputs.find(input => !input.validity.valid || input.value === '');
  if (invalid) {
    invalid.required = true;
    invalid.reportValidity();
    invalid.focus();
    return;
  }
  const people = roster.map((person, index) => ({
    ...person, initiative: inputs[index].valueAsNumber, hp: person.max, conditions: [],
  })).sort((a, b) => b.initiative - a.initiative);
  state = { people, turn: 0, round: 1 };
  selected = people[0].id;
  preview.hidden = true;
  combat.hidden = turns.hidden = undo.hidden = byId('event').hidden = false;
  render();
  byId('order-title').tabIndex = -1;
  byId('order-title').focus();
  announce(`Ronda 1. Empieza ${people[0].name}.`);
});

order.addEventListener('click', event => {
  const button = event.target.closest('[data-fighter]');
  if (!button) return;
  selected = button.dataset.fighter;
  amount.value = '';
  clearError(amount);
  clearError(duration);
  render();
  announce(`Ficha de ${state.people.find(person => person.id === selected).name} abierta.`);
});

turns.addEventListener('click', event => {
  if (!event.target.closest('#next')) return;
  remember('avance de turno');
  const leaving = state.people[state.turn];
  const expired = leaving.conditions.filter(item => --item.left === 0);
  leaving.conditions = leaving.conditions.filter(item => item.left > 0);
  state.turn = (state.turn + 1) % state.people.length;
  if (state.turn === 0) state.round++;
  const active = state.people[state.turn];
  selected = active.id;
  amount.value = '';
  clearError(amount);
  clearError(duration);
  render();
  const end = expired.length ? ` Fin de ${expired.map(item => item.name).join(' y ')} para ${leaving.name}.` : '';
  announce(`Ronda ${state.round}. Turno de ${active.name}.${active.hp === 0 ? ' Está a 0 PG.' : ''}${end}`);
});

byId('health').addEventListener('submit', event => {
  event.preventDefault();
  const value = readPositive(amount, 999);
  if (value === null) return;
  const person = state.people.find(entry => entry.id === selected);
  const isHeal = event.submitter?.value === 'heal';
  const updated = Math.min(person.max, Math.max(0, person.hp + (isHeal ? value : -value)));
  if (updated === person.hp) {
    announce(`${person.name} ya está ${isHeal ? 'al máximo de PG' : 'a 0 PG'}.`);
    return;
  }
  remember(isHeal ? 'curación' : 'daño');
  const delta = Math.abs(updated - person.hp);
  person.hp = updated;
  amount.value = '';
  render();
  announce(`${person.name} ${isHeal ? 'recupera' : 'pierde'} ${delta} PG. ${person.hp} de ${person.max} PG.`);
});

byId('condition').addEventListener('submit', event => {
  event.preventDefault();
  const left = readPositive(duration, 99);
  if (left === null) return;
  const person = state.people.find(entry => entry.id === selected);
  const name = byId('condition-type').value;
  const previous = person.conditions.find(item => item.name === name);
  if (previous?.left === left) {
    announce(`${person.name} ya tiene esa condición con esa duración.`);
    return;
  }
  remember('cambio de condición');
  if (previous) previous.left = left;
  else person.conditions.push({ name, left });
  render();
  announce(`${name} en ${person.name} durante ${left} ${left === 1 ? 'turno propio' : 'turnos propios'}.`);
});

profile.addEventListener('click', event => {
  const name = event.target.closest('[data-remove]')?.dataset.remove;
  if (!name) return;
  const person = state.people.find(entry => entry.id === selected);
  remember('retirada de condición');
  person.conditions = person.conditions.filter(item => item.name !== name);
  render();
  announce(`${person.name} pierde la condición ${name}.`);
});

undo.addEventListener('click', () => {
  const snapshot = history.pop();
  if (!snapshot) return;
  ({ state, selected } = snapshot);
  amount.value = '';
  clearError(amount);
  clearError(duration);
  render();
  if (undo.disabled) byId('next').focus({ preventScroll: true });
  announce(`Se ha deshecho: ${snapshot.label}.`);
});

amount.addEventListener('input', () => clearError(amount));
duration.addEventListener('input', () => clearError(duration));
