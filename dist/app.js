'use strict';

const byId = id => document.getElementById(id);
const storageKey = 'gift-circle-v1';
let players = [];
let round = null;
try {
  const stored = JSON.parse(localStorage.getItem(storageKey));
  if (stored) ({ players, round } = stored);
} catch {
  byId('storage-status').textContent = 'Saved data could not be loaded.';
}

let spinning = false;
let editing = null;
let photo = '';
let photoRequest = 0;
let gameMessage = '';

function persist() {
  try {
    localStorage.setItem(storageKey, JSON.stringify({ players, round }));
    byId('storage-status').textContent = '';
  } catch {
    byId('storage-status').textContent = 'Browser storage is unavailable or full. Changes will last until you close or reload this page.';
  }
}

function shuffled(items) {
  const copy = [...items];
  for (let index = copy.length - 1; index > 0; index--) {
    const pick = Math.floor(Math.random() * (index + 1));
    [copy[index], copy[pick]] = [copy[pick], copy[index]];
  }
  return copy;
}

function eligible(giver, recipient) {
  return giver.id !== recipient.id && !giver.excludes.includes(recipient.id);
}

function assign(group) {
  const candidates = group.map(giver => shuffled(group.map((_, index) => index)
    .filter(index => eligible(giver, group[index]))));
  const owners = new Map();

  // Move an earlier giver to another recipient whenever it frees up a match.
  function match(giver, visited) {
    for (const recipient of candidates[giver]) {
      if (visited.has(recipient)) continue;
      visited.add(recipient);
      if (!owners.has(recipient) || match(owners.get(recipient), visited)) {
        owners.set(recipient, giver);
        return true;
      }
    }
    return false;
  }

  for (const giver of shuffled(group.map((_, index) => index))) {
    if (!match(giver, new Set())) return null;
  }
  const assignments = [];
  for (const [recipient, giver] of owners) assignments[giver] = recipient;
  return assignments;
}

function portrait(element, player, fallback = '?') {
  element.replaceChildren();
  if (player?.photo) {
    const image = document.createElement('img');
    image.src = player.photo;
    image.alt = '';
    element.append(image);
  } else {
    element.textContent = player ? player.name.split(/\s+/).slice(0, 2)
      .map(part => Array.from(part)[0]).join('').toUpperCase() : fallback;
  }
}

function renderGame() {
  const total = players.length;
  const count = round?.revealed ?? 0;
  const completed = Boolean(round && round.turn === total);
  const giver = round && players[completed ? total - 1 : round.turn];
  const hasReveal = Boolean(round && (completed || count > round.turn));
  const recipient = hasReveal ? players[round.assignments[completed ? total - 1 : round.turn]] : null;
  byId('count').textContent = `${count} of ${total} revealed`;
  byId('progress').max = total || 1;
  byId('progress').value = count;
  portrait(byId('giver-photo'), giver, '★');
  portrait(byId('recipient-photo'), recipient);
  byId('recipient-photo').classList.toggle('revealed', hasReveal);
  byId('giver-name').textContent = giver?.name ?? 'Waiting to start';
  byId('recipient-name').textContent = recipient?.name ?? 'Ready to reveal';
  byId('game-status').textContent = gameMessage || (completed ? 'Everyone has a gift to give and a gift to receive.' :
    recipient ? `${giver.name} gives a gift to ${recipient.name}.` :
    round ? `It’s ${giver.name}’s turn.` :
    total < 2 ? 'Add at least two players in Settings to begin.' : 'Ready to start the draw.');
  const action = byId('action');
  action.disabled = spinning;
  action.textContent = completed ? 'Start a new draw' : hasReveal ? (count === total ? 'Finish draw' : 'Next player') :
    round ? 'Spin to reveal' : total < 2 ? 'Go to Settings' : 'Start draw';

  byId('results').hidden = !completed;
  if (completed) {
    byId('pairings').replaceChildren(...players.map((player, index) => {
      const item = document.createElement('li');
      item.textContent = `${player.name} gives to ${players[round.assignments[index]].name}`;
      return item;
    }));
  }
}

function showSettings(open) {
  if (spinning) return;
  byId('settings').hidden = !open;
  byId('game').hidden = open;
  byId('game-tab').setAttribute('aria-pressed', !open);
  byId('settings-tab').setAttribute('aria-pressed', open);
  if (open) renderPlayers();
  else renderGame();
}

function spin() {
  const giver = players[round.turn];
  const taken = new Set(round.assignments.slice(0, round.turn));
  const possible = shuffled(players.filter((player, index) => !taken.has(index) && eligible(giver, player)));
  const finish = () => {
    round.revealed = round.turn + 1;
    spinning = false;
    gameMessage = '';
    byId('settings-tab').disabled = false;
    persist();
    renderGame();
  };
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) {
    finish();
    return;
  }
  spinning = true;
  byId('settings-tab').disabled = true;
  byId('action').disabled = true;
  byId('action').textContent = 'Drawing…';
  byId('game-status').textContent = 'Drawing a recipient…';
  let frame = 0;
  function tick() {
    const player = possible[frame % possible.length];
    portrait(byId('recipient-photo'), player);
    byId('recipient-name').textContent = player.name;
    frame++;
    setTimeout(frame === 15 ? finish : tick, 55 + frame * 8);
  }
  tick();
}

byId('action').onclick = () => {
  if (spinning) return;
  gameMessage = '';
  if (!round || round.turn === players.length) {
    if (players.length < 2) {
      showSettings(true);
      return;
    }
    const assignments = assign(players);
    if (!assignments) {
      gameMessage = 'These exclusions leave no complete draw. Update the exclusions in Settings and try again.';
    } else {
      round = { assignments, turn: 0, revealed: 0 };
      persist();
    }
  } else if (round.revealed > round.turn) {
    round.turn++;
    persist();
  } else {
    spin();
    return;
  }
  renderGame();
};

function renderPlayers() {
  byId('player-count').textContent = `(${players.length})`;
  const rows = players.map(player => {
    const row = document.createElement('div');
    row.className = 'player';
    const avatar = document.createElement('div');
    avatar.className = 'small portrait';
    portrait(avatar, player);
    const info = document.createElement('div');
    info.className = 'player-info';
    const name = document.createElement('strong');
    name.textContent = player.name;
    const exclusions = document.createElement('p');
    const names = players.filter(other => player.excludes.includes(other.id)).map(other => other.name);
    exclusions.textContent = names.length ? `Excludes ${names.join(', ')}` : 'No exclusions';
    info.append(name, exclusions);
    const edit = document.createElement('button');
    edit.textContent = 'Edit';
    edit.setAttribute('aria-label', `Edit ${player.name}`);
    edit.onclick = () => openEditor(player);
    const remove = document.createElement('button');
    remove.textContent = 'Delete';
    remove.setAttribute('aria-label', `Delete ${player.name}`);
    remove.onclick = () => {
      const consequence = round ? ' This will also clear the current draw.' : '';
      if (!confirm(`Delete ${player.name}?${consequence}`)) return;
      players = players.filter(other => other.id !== player.id);
      for (const other of players) other.excludes = other.excludes.filter(id => id !== player.id);
      saveRoster();
    };
    row.append(avatar, info, edit, remove);
    return row;
  });
  if (!rows.length) {
    const empty = document.createElement('p');
    empty.className = 'status';
    empty.textContent = 'No players yet.';
    rows.push(empty);
  }
  byId('players').replaceChildren(...rows);
}

function saveRoster() {
  round = null;
  gameMessage = '';
  persist();
  renderPlayers();
}

function updatePhoto() {
  portrait(byId('photo-preview'), { photo, name: byId('player-name').value.trim() || '?' });
  byId('remove-photo').hidden = !photo;
}

function openEditor(player = null) {
  photoRequest++;
  editing = player;
  photo = player?.photo ?? '';
  byId('editor-title').textContent = player ? 'Edit player' : 'Add player';
  byId('player-form').reset();
  byId('player-name').setCustomValidity('');
  byId('player-name').value = player?.name ?? '';
  byId('editor-status').textContent = round ? 'Saving player changes will clear the current draw.' : '';
  byId('save').disabled = false;
  const choices = players.filter(other => other.id !== player?.id).map(other => {
    const label = document.createElement('label');
    const input = document.createElement('input');
    input.type = 'checkbox';
    input.value = other.id;
    input.checked = player?.excludes.includes(other.id) ?? false;
    label.append(input, ` ${other.name}`);
    return label;
  });
  byId('exclusions').replaceChildren(...(choices.length ? choices : ['Add more players to set exclusions.']));
  updatePhoto();
  byId('editor').showModal();
}

byId('player-photo').onchange = async event => {
  const request = ++photoRequest;
  const input = event.target;
  const file = input.files[0];
  byId('save').disabled = Boolean(file);
  if (!file) return;
  try {
    const image = new Image();
    const url = URL.createObjectURL(file);
    try {
      image.src = url;
      await image.decode();
      if (request !== photoRequest || !byId('editor').open) return;
      const canvas = document.createElement('canvas');
      const size = Math.min(image.naturalWidth, image.naturalHeight);
      canvas.width = canvas.height = Math.min(400, size);
      canvas.getContext('2d').drawImage(image, (image.naturalWidth - size) / 2,
        (image.naturalHeight - size) / 2, size, size, 0, 0, canvas.width, canvas.height);
      photo = canvas.toDataURL('image/webp', 0.82);
      updatePhoto();
      byId('editor-status').textContent = round ? 'Saving player changes will clear the current draw.' : '';
    } finally {
      URL.revokeObjectURL(url);
    }
  } catch {
    if (request === photoRequest) {
      input.value = '';
      byId('editor-status').textContent = 'This image could not be opened. Choose another photo.';
    }
  } finally {
    if (request === photoRequest) byId('save').disabled = false;
  }
};

byId('remove-photo').onclick = () => {
  photoRequest++;
  photo = '';
  byId('player-photo').value = '';
  byId('save').disabled = false;
  updatePhoto();
};
byId('player-name').oninput = event => {
  event.target.setCustomValidity('');
  updatePhoto();
};
byId('player-form').onsubmit = event => {
  event.preventDefault();
  if (byId('save').disabled) return;
  const input = byId('player-name');
  const name = input.value.trim();
  if (!name || players.some(player => player.id !== editing?.id && player.name.toLowerCase() === name.toLowerCase())) {
    input.setCustomValidity(name ? 'Use a distinct name for each player.' : 'Enter a player name.');
    input.reportValidity();
    return;
  }
  const excludes = Array.from(byId('exclusions').querySelectorAll('input:checked'), item => item.value);
  if (editing) Object.assign(editing, { name, photo, excludes });
  else {
    const bytes = crypto.getRandomValues(new Uint32Array(4));
    players.push({ id: Array.from(bytes, value => value.toString(16).padStart(8, '0')).join(''), name, photo, excludes });
  }
  byId('editor').close();
  saveRoster();
};
byId('cancel').onclick = () => byId('editor').close();
byId('add').onclick = () => openEditor();
byId('game-tab').onclick = () => showSettings(false);
byId('settings-tab').onclick = () => showSettings(true);
renderGame();
