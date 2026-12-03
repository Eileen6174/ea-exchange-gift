'use strict';

const byId = id => document.getElementById(id);
const storageKey = 'gift-circle-v1';
let events = [];
let activeEvent;
let players = [];
let round = null;
let families = [];
let saved;
try {
  saved = JSON.parse(localStorage.getItem(storageKey));
} catch {
  byId('storage-status').textContent = 'Saved data could not be loaded.';
}

let spinning = false;
let editing = null;
let editingFamily = null;
let photo = '';
let photoRequest = 0;
let photoSource = '';
let photoAdjustment = null;
let editorImage = null;
let cropDrag = null;
let resizeDrag = null;
let gameMessage = '';
let firstPlayerId = '';
let fullScreen = false;

function openEvent(event) {
  activeEvent = event;
  ({ players, round, families, firstPlayerId = '' } = event);
  families = [...familyGroups().values()];
  gameMessage = '';
  if (round && !round.order && round.turn !== players.length) {
    round = null;
    gameMessage = 'Choose the first gift giver to start a new draw with the updated turn order.';
  }
  if (round && round.turn < players.length &&
      players.some((giver, index) => !eligible(giver, players[round.assignments[index]]))) {
    round = null;
    gameMessage = 'The previous draw included a gift within the same family. Choose the first gift giver to start a new draw.';
  }
  byId('event-heading').textContent = event.name;
  applyTheme(event.theme);
}

function applyTheme(theme) {
  const selected = theme === 'event' ? 'event' : 'christmas';
  activeEvent.theme = selected;
  document.documentElement.dataset.theme = selected;
  byId('theme-select').value = selected;
}

function newId() {
  const bytes = crypto.getRandomValues(new Uint32Array(4));
  return Array.from(bytes, value => value.toString(16).padStart(8, '0')).join('');
}

function persist() {
  Object.assign(activeEvent, { players, round, families, firstPlayerId });
  try {
    localStorage.setItem(storageKey, JSON.stringify({ events, activeEventId: activeEvent.id }));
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
  const family = familyKey(recipient.family);
  return giver.id !== recipient.id && !giver.excludes.includes(recipient.id) &&
    (!family || (family !== familyKey(giver.family) && !giver.excludedFamilies?.includes(family)));
}

function familyKey(name = '') {
  return name.trim().toLowerCase();
}

function familyGroups() {
  const groups = new Map(families.map(name => [familyKey(name), name]));
  for (const { family } of players) {
    if (family && !groups.has(familyKey(family))) groups.set(familyKey(family), family);
  }
  return groups;
}

function findOrder(group, first) {
  const indices = group.map((_, index) => index);
  const candidates = group.map(giver => {
    const forced = group.findIndex(player => player.id === giver.manualRecipientId);
    return shuffled(indices.filter(index => eligible(giver, group[index]) &&
      (forced === -1 || index === forced)));
  });
  const order = [first];
  const remaining = new Set(indices.filter(index => index !== first));

  function extend(giver) {
    if (!remaining.size) return candidates[giver].includes(first);

    // Each player still to be placed needs both an incoming and an outgoing gift.
    for (const player of remaining) {
      if (!candidates[player].some(next => next === first || remaining.has(next))) return false;
      if (!candidates[giver].includes(player) &&
          !Array.from(remaining).some(previous => candidates[previous].includes(player))) return false;
    }
    for (const recipient of candidates[giver]) {
      if (!remaining.delete(recipient)) continue;
      order.push(recipient);
      if (extend(recipient)) return true;
      order.pop();
      remaining.add(recipient);
    }
    return false;
  }

  return extend(first) ? order : null;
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
  const turn = completed ? total - 1 : round?.turn;
  const giverIndex = round?.order?.[turn] ?? turn;
  const giver = round && players[giverIndex];
  const hasReveal = Boolean(round && (completed || count > round.turn));
  const recipient = hasReveal ? players[round.assignments[giverIndex]] : null;
  const canSelectFirst = total >= 2 && (!round || completed);
  const select = byId('first-player');
  byId('first-player-field').hidden = !canSelectFirst;
  if (canSelectFirst) {
    select.replaceChildren(new Option('Choose a player', ''), ...players.map(player => new Option(player.name, player.id)));
    if (!players.some(player => player.id === firstPlayerId)) firstPlayerId = '';
    select.value = firstPlayerId;
  }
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
    total < 2 ? 'Add at least two players in Settings to begin.' : 'Choose who will give the first gift.');
  const action = byId('action');
  action.disabled = spinning || (canSelectFirst && !firstPlayerId);
  action.textContent = completed ? 'Start a new draw' : hasReveal ? (count === total ? 'Finish draw' : `Continue with ${recipient.name}`) :
    round ? 'Spin to reveal' : total < 2 ? 'Go to Settings' : 'Start draw';
  byId('reset-game').hidden = !round;
  byId('reset-game').disabled = spinning;
  renderFullScreenControls();

  byId('results').hidden = !completed;
  if (completed) {
    const order = round.order ?? players.map((_, index) => index);
    byId('pairings').replaceChildren(...order.map(index => {
      const item = document.createElement('li');
      item.textContent = `${players[index].name} gives to ${players[round.assignments[index]].name}`;
      return item;
    }));
  }
}

function renderFullScreenControls() {
  const stage = byId('stage');
  const hint = byId('fullscreen-hint');
  const start = byId('fullscreen-start');
  const active = fullScreen && round && round.turn < players.length;
  start.hidden = !fullScreen || Boolean(active);
  start.disabled = players.length < 2 || !firstPlayerId;
  start.textContent = round && !active ? 'Start a new draw' : 'Start draw';
  hint.hidden = !fullScreen;
  if (active) {
    stage.setAttribute('role', 'button');
    stage.setAttribute('aria-label', `${byId('giver-name').textContent} giving to ${byId('recipient-name').textContent}. ${byId('action').textContent}`);
    stage.setAttribute('aria-disabled', String(spinning));
    stage.tabIndex = 0;
    hint.textContent = spinning ? '' : `Tap the game board to ${byId('action').textContent.toLowerCase()}.`;
  } else {
    stage.removeAttribute('role');
    stage.removeAttribute('aria-label');
    stage.removeAttribute('aria-disabled');
    stage.removeAttribute('tabindex');
    hint.textContent = !fullScreen || !start.disabled ? '' :
      players.length < 2 ? 'Exit full screen to add at least two players in Settings.' :
      'Exit full screen to choose the first gift giver.';
  }
}

function showFullScreen(active) {
  fullScreen = active;
  document.body.classList.toggle('game-fullscreen', active);
  byId('exit-fullscreen').hidden = !active;
  renderFullScreenControls();
  byId(active ? 'exit-fullscreen' : 'fullscreen-tab').focus();
}

function showSettings(open) {
  if (spinning) return;
  byId('settings').hidden = !open;
  byId('game').hidden = open;
  byId('game-tab').setAttribute('aria-pressed', !open);
  byId('settings-tab').setAttribute('aria-pressed', open);
  if (open) renderSettings();
  else renderGame();
}

function spin() {
  const giver = players[round.order[round.turn]];
  const taken = new Set(round.order.slice(0, round.turn).map(index => round.assignments[index]));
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
  byId('reset-game').disabled = true;
  byId('action').textContent = 'Drawing…';
  byId('game-status').textContent = 'Drawing a recipient…';
  renderFullScreenControls();
  const duration = 15000;
  const started = performance.now();
  let frame = 0;
  function tick() {
    const elapsed = performance.now() - started;
    if (elapsed >= duration) {
      finish();
      return;
    }
    const player = possible.length > 1 ? possible[frame % possible.length] : null;
    portrait(byId('recipient-photo'), player, frame % 2 ? '✦' : '?');
    byId('recipient-name').textContent = player?.name ?? 'Drawing…';
    frame++;
    const delay = 65 + 1100 * (elapsed / duration) ** 3;
    setTimeout(tick, Math.min(delay, duration - elapsed));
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
    const first = players.findIndex(player => player.id === firstPlayerId);
    if (first === -1) return;
    const order = findOrder(players, first);
    if (!order) {
      gameMessage = 'These exclusions prevent a draw where each recipient can give next. Update the exclusions in Settings and try again.';
    } else {
      const assignments = [];
      order.forEach((giver, index) => {
        assignments[giver] = order[(index + 1) % order.length];
      });
      round = { order, assignments, turn: 0, revealed: 0 };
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
  const groups = familyGroups();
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
    const family = document.createElement('p');
    family.textContent = player.family ? `Family group · ${player.family}` : 'No family group';
    const recipientPreference = document.createElement('p');
    const chosenRecipient = players.find(other => other.id === player.manualRecipientId);
    recipientPreference.textContent = chosenRecipient ? 'Gives to · ' + chosenRecipient.name : 'Recipient · Auto by system';
    const exclusions = document.createElement('p');
    const names = players.filter(other => player.excludes.includes(other.id)).map(other => other.name);
    exclusions.textContent = names.length ? `Excludes ${names.join(', ')}` : 'No exclusions';
    const ownFamily = familyKey(player.family);
    const keys = new Set(player.excludedFamilies ?? []);
    if (ownFamily) keys.add(ownFamily);
    const excludedGroups = Array.from(keys, key => {
      const name = groups.get(key) ?? key;
      return key === ownFamily ? `${name} (own family)` : name;
    });
    if (excludedGroups.length) {
      exclusions.textContent = [names.length ? `People · ${names.join(', ')}` : '',
        `Excluded groups · ${excludedGroups.join(', ')}`].filter(Boolean).join(' | ');
    }
    info.append(name, family, recipientPreference, exclusions);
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

function renderSettings() {
  const select = byId('event-select');
  select.replaceChildren(...events.map(event => new Option(event.name, event.id)));
  select.value = activeEvent.id;
  renderPlayers();
  const rows = Array.from(familyGroups(), ([key, name]) => {
    const row = document.createElement('div');
    row.className = 'player';
    const info = document.createElement('div');
    info.className = 'player-info';
    const title = document.createElement('strong');
    title.textContent = name;
    const members = document.createElement('p');
    const memberNames = players.filter(player => familyKey(player.family) === key).map(player => player.name);
    members.textContent = memberNames.join(', ') || 'No members yet';
    info.append(title, members);
    const edit = document.createElement('button');
    edit.textContent = 'Edit group';
    edit.setAttribute('aria-label', `Edit family group ${name}`);
    edit.onclick = () => openFamilyEditor(key, name);
    row.append(info, edit);
    return row;
  });
  if (!rows.length) {
    const empty = document.createElement('p');
    empty.className = 'status';
    empty.textContent = 'No family groups yet.';
    rows.push(empty);
  }
  byId('families').replaceChildren(...rows);
}

function switchEvent(event) {
  if (spinning || !event) return;
  persist();
  openEvent(event);
  persist();
  renderSettings();
  renderGame();
}

function saveRoster() {
  round = null;
  gameMessage = '';
  persist();
  renderSettings();
}

function updatePhoto() {
  portrait(byId('photo-preview'), {
    photo,
    name: byId('player-name').value.trim() || '?'
  });
  byId('remove-photo').hidden = !photo;
}

function placeCropSelection() {
  if (!editorImage) return;
  const image = byId('crop-image');
  const selection = byId('crop-selection');
  image.style.width = editorImage.width + 'px';
  image.style.height = editorImage.height + 'px';
  image.style.left = editorImage.x + 'px';
  image.style.top = editorImage.y + 'px';
  selection.style.left = editorImage.x + 'px';
  selection.style.top = editorImage.y + 'px';
  selection.style.width = editorImage.width + 'px';
  selection.style.height = editorImage.height + 'px';
}

function resetPhotoEditor() {
  const stage = byId('crop-stage');
  const image = byId('crop-image');
  const scale = Math.min(stage.clientWidth / image.naturalWidth, stage.clientHeight / image.naturalHeight);
  editorImage = {
    x: (stage.clientWidth - image.naturalWidth * scale) / 2,
    y: (stage.clientHeight - image.naturalHeight * scale) / 2,
    width: image.naturalWidth * scale,
    height: image.naturalHeight * scale
  };
  placeCropSelection();
}

function getFrameMetrics() {
  const stage = byId('crop-stage').getBoundingClientRect();
  const frame = byId('fixed-frame').getBoundingClientRect();
  return {
    x: frame.left - stage.left,
    y: frame.top - stage.top,
    width: frame.width,
    height: frame.height
  };
}

function openCropEditor() {
  if (!photoSource) return;
  const image = byId('crop-image');
  image.onload = () => {
    byId('crop-editor').showModal();
    requestAnimationFrame(() => {
      resetPhotoEditor();
      const saved = photoAdjustment;
      if (saved) {
        const frame = getFrameMetrics();
        editorImage = {
          x: frame.x + saved.x * frame.width,
          y: frame.y + saved.y * frame.height,
          width: saved.width * frame.width,
          height: saved.height * frame.height
        };
        placeCropSelection();
      }
    });
  };
  image.src = photoSource;
}

function beginPhotoDrag(event) {
  if (event.target.closest('.crop-handle')) return;
  event.preventDefault();
  cropDrag = {
    mode: event.type.startsWith('pointer') ? 'pointer' : 'mouse',
    startX: event.clientX, startY: event.clientY,
    x: editorImage.x, y: editorImage.y
  };
}

function beginPhotoResize(event) {
  event.preventDefault();
  event.stopPropagation();
  const handle = event.currentTarget.dataset.handle;
  resizeDrag = {
    mode: event.type.startsWith('pointer') ? 'pointer' : 'mouse',
    handle, startX: event.clientX, startY: event.clientY,
    image: { ...editorImage }, ratio: editorImage.width / editorImage.height
  };
}

function movePhotoDrag(event) {
  if (cropDrag) {
    if (cropDrag.mode === 'pointer' && event.type !== 'pointermove') return;
    if (cropDrag.mode === 'mouse' && event.type !== 'mousemove') return;
    editorImage.x = cropDrag.x + event.clientX - cropDrag.startX;
    editorImage.y = cropDrag.y + event.clientY - cropDrag.startY;
    placeCropSelection();
    return;
  }
  if (!resizeDrag) return;
  if (resizeDrag.mode === 'pointer' && event.type !== 'pointermove') return;
  if (resizeDrag.mode === 'mouse' && event.type !== 'mousemove') return;
  const original = resizeDrag.image;
  const dx = event.clientX - resizeDrag.startX;
  const dy = event.clientY - resizeDrag.startY;
  const handle = resizeDrag.handle;
  let width = original.width;
  if (handle.includes('e')) width = original.width + dx;
  if (handle.includes('w')) width = original.width - dx;
  width = Math.max(40, width);
  const height = width / resizeDrag.ratio;
  editorImage.width = width;
  editorImage.height = height;
  editorImage.x = handle.includes('w') ? original.x + original.width - width : original.x;
  editorImage.y = handle.includes('n') ? original.y + original.height - height : original.y;
  placeCropSelection();
}

byId('crop-image').onpointerdown = beginPhotoDrag;
byId('crop-image').onmousedown = beginPhotoDrag;
byId('crop-selection').querySelectorAll('.crop-handle').forEach(handle => {
  handle.onpointerdown = beginPhotoResize;
  handle.onmousedown = beginPhotoResize;
});
document.addEventListener('pointermove', movePhotoDrag);
document.addEventListener('mousemove', movePhotoDrag);
document.addEventListener('pointerup', () => { cropDrag = null; resizeDrag = null; });
document.addEventListener('mouseup', () => { cropDrag = null; resizeDrag = null; });
document.addEventListener('pointercancel', () => { cropDrag = null; resizeDrag = null; });
byId('reset-crop').onclick = resetPhotoEditor;
byId('apply-crop').onclick = () => {
  if (!editorImage) return;
  const frame = getFrameMetrics();
  const image = byId('crop-image');
  const canvas = document.createElement('canvas');
  canvas.width = 600;
  canvas.height = 800;
  const scale = canvas.width / frame.width;
  canvas.getContext('2d').drawImage(image,
    (editorImage.x - frame.x) * scale, (editorImage.y - frame.y) * scale,
    editorImage.width * scale, editorImage.height * scale);
  photo = canvas.toDataURL('image/webp', 0.88);
  photoSource = photoSource || photo;
  editing = editing || {};
  photoAdjustment = {
    x: (editorImage.x - frame.x) / frame.width,
    y: (editorImage.y - frame.y) / frame.height,
    width: editorImage.width / frame.width,
    height: editorImage.height / frame.height
  };
  byId('crop-editor').close();
  updatePhoto();
};
byId('cancel-crop').onclick = () => byId('crop-editor').close();
byId('photo-preview').onclick = openCropEditor;
byId('photo-preview').onkeydown = event => {
  if (event.key === 'Enter' || event.key === ' ') {
    event.preventDefault();
    openCropEditor();
  }
};

function checkedValues(id) {
  return Array.from(byId(id).querySelectorAll('input:checked'), item => item.value);
}

function selectedFamilyExclusions() {
  return Array.from(byId('family-exclusions').querySelectorAll('input[data-selected], input:checked:not(:disabled)'),
    item => item.value);
}

function exclusionChoice(value, name, checked) {
  const label = document.createElement('label');
  const input = document.createElement('input');
  input.type = 'checkbox';
  input.value = value;
  input.checked = checked;
  label.append(input, ` ${name}`);
  return label;
}

function renderFamilyChoices(selected) {
  const groups = familyGroups();
  const ownFamily = byId('family-group').value;
  for (const key of selected) {
    if (!groups.has(key)) groups.set(key, key);
  }
  const choices = Array.from(groups, ([key, name]) => {
    const own = key === ownFamily;
    const label = exclusionChoice(key, own ? `${name} (own family)` : name, own || selected.includes(key));
    if (own) {
      const checkbox = label.firstChild;
      checkbox.disabled = true;
      if (selected.includes(key)) checkbox.dataset.selected = '';
    }
    return label;
  });
  byId('family-exclusions').replaceChildren(...(choices.length ? choices : ['Add a family group to set group exclusions.']));
}

function renderRecipientChoices(player = null) {
  const select = byId('recipient-person');
  const choices = players
    .filter(other => other.id !== player?.id)
    .map(other => new Option(other.name, other.id));
  select.replaceChildren(new Option('Choose a recipient', ''), ...choices);
  select.value = player?.manualRecipientId ?? '';
  select.disabled = byId('recipient-mode').value !== 'manual';
}

function openEditor(player = null) {
  photoRequest++;
  editing = player;
  photo = player?.photo ?? '';
  photoSource = player?.photoSource ?? photo;
  photoAdjustment = player?.photoAdjustment ?? null;
  byId('editor-title').textContent = player ? 'Edit player' : 'Add player';
  byId('player-form').reset();
  byId('player-name').setCustomValidity('');
  byId('player-name').value = player?.name ?? '';
  const familySelect = byId('family-group');
  familySelect.replaceChildren(new Option('No family group', ''),
    ...Array.from(familyGroups(), ([key, name]) => new Option(name, key)));
  familySelect.value = familyKey(player?.family);
  byId('recipient-mode').value = player?.manualRecipientId ? 'manual' : 'auto';
  renderRecipientChoices(player);
  byId('editor-status').textContent = round ? 'Saving player changes will clear the current draw.' : '';
  byId('save').disabled = false;
  const choices = players.filter(other => other.id !== player?.id)
    .map(other => exclusionChoice(other.id, other.name, player?.excludes.includes(other.id) ?? false));
  byId('exclusions').replaceChildren(...(choices.length ? choices : ['Add more players to set exclusions.']));
  renderFamilyChoices(player?.excludedFamilies ?? []);
  updatePhoto();
  byId('editor').showModal();
}

function openFamilyEditor(key = null, name = '') {
  editingFamily = key;
  byId('family-editor-title').textContent = key ? 'Edit family group' : 'Add family group';
  const input = byId('family-name');
  input.value = name;
  input.setCustomValidity('');
  byId('family-editor-status').hidden = !round;
  const members = players.map(player => {
    const current = familyKey(player.family);
    const label = current && current !== key ? `${player.name} (in ${player.family})` : player.name;
    return exclusionChoice(player.id, label, current === key);
  });
  byId('family-members').replaceChildren(...(members.length ? members : ['Add players in Settings to assign members.']));
  byId('family-editor').showModal();
}

byId('family-form').onsubmit = event => {
  event.preventDefault();
  const input = byId('family-name');
  const name = input.value.trim();
  const key = familyKey(name);
  const groups = familyGroups();
  if (!key || (key !== editingFamily && groups.has(key))) {
    input.setCustomValidity(key ? 'Use a distinct name for each family group.' : 'Enter a family group name.');
    input.reportValidity();
    return;
  }
  const members = new Set(checkedValues('family-members'));
  groups.delete(editingFamily);
  groups.set(key, name);
  families = [...groups.values()];
  for (const player of players) {
    if (members.has(player.id)) player.family = name;
    else if (familyKey(player.family) === editingFamily) player.family = '';
    if (editingFamily && key !== editingFamily && player.excludedFamilies?.includes(editingFamily)) {
      player.excludedFamilies = [...new Set(player.excludedFamilies.map(group => group === editingFamily ? key : group))];
    }
  }
  byId('family-editor').close();
  saveRoster();
};

byId('family-name').oninput = event => event.target.setCustomValidity('');
byId('add-family').onclick = () => openFamilyEditor();
byId('cancel-family').onclick = () => byId('family-editor').close();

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
      const scale = Math.min(1, 900 / Math.max(image.naturalWidth, image.naturalHeight));
      canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
      canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
      canvas.getContext('2d').drawImage(image, 0, 0, canvas.width, canvas.height);
      photo = canvas.toDataURL('image/webp', 0.82);
      photoSource = photo;
      photoAdjustment = null;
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
  photoSource = '';
  photoAdjustment = null;
  byId('player-photo').value = '';
  byId('save').disabled = false;
  updatePhoto();
};
byId('player-name').oninput = event => {
  event.target.setCustomValidity('');
  updatePhoto();
};
byId('family-group').onchange = () => renderFamilyChoices(selectedFamilyExclusions());
byId('recipient-mode').onchange = () => {
  byId('recipient-person').disabled = byId('recipient-mode').value !== 'manual';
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
  const family = familyGroups().get(byId('family-group').value) ?? '';
  const recipientMode = byId('recipient-mode').value;
  const manualRecipientId = recipientMode === 'manual' ? byId('recipient-person').value : '';
  if (recipientMode === 'manual' && !manualRecipientId) {
    byId('recipient-person').setCustomValidity('Choose the person who should receive this gift.');
    byId('recipient-person').reportValidity();
    return;
  }
  byId('recipient-person').setCustomValidity('');
  const details = { name, photo, photoSource, photoAdjustment, family, excludes: checkedValues('exclusions'),
    excludedFamilies: selectedFamilyExclusions(), manualRecipientId };
  if (editing) Object.assign(editing, details);
  else players.push({ id: newId(), ...details });
  byId('editor').close();
  saveRoster();
};
byId('cancel').onclick = () => byId('editor').close();
byId('add').onclick = () => openEditor();
byId('game-tab').onclick = () => showSettings(false);
byId('settings-tab').onclick = () => showSettings(true);
byId('reset-game').onclick = () => {
  if (spinning || !round) return;
  if (round.revealed && !confirm(`Reset the draw for ${activeEvent.name}?`)) return;
  round = null;
  firstPlayerId = '';
  gameMessage = '';
  persist();
  renderGame();
  if (players.length >= 2) byId('first-player').focus();
};
byId('event-select').onchange = event => switchEvent(events.find(item => item.id === event.target.value));
byId('theme-select').onchange = event => {
  applyTheme(event.target.value);
  persist();
};
byId('add-event').onclick = () => {
  const input = byId('event-name');
  input.value = '';
  input.setCustomValidity('');
  byId('event-editor').showModal();
};
byId('event-name').oninput = event => event.target.setCustomValidity('');
byId('cancel-event').onclick = () => byId('event-editor').close();
byId('event-form').onsubmit = event => {
  event.preventDefault();
  const input = byId('event-name');
  const name = input.value.trim();
  if (!name || events.some(item => item.name.toLowerCase() === name.toLowerCase())) {
    input.setCustomValidity(name ? 'Use a distinct name for each event.' : 'Enter an event name.');
    input.reportValidity();
    return;
  }
  const added = { id: newId(), name, players: [], families: [], round: null };
  events.push(added);
  byId('event-editor').close();
  switchEvent(added);
};
byId('fullscreen-tab').onclick = async () => {
  showSettings(false);
  showFullScreen(true);
  try {
    await document.documentElement.requestFullscreen?.();
  } catch {
    // The game-only layout also works without native browser full screen.
  }
};
byId('exit-fullscreen').onclick = () => {
  showFullScreen(false);
  if (document.fullscreenElement) document.exitFullscreen();
};
byId('fullscreen-start').onclick = () => {
  byId('action').click();
  if (round && round.turn < players.length) byId('stage').focus();
};
document.addEventListener('fullscreenchange', () => {
  if (fullScreen && !document.fullscreenElement) showFullScreen(false);
});
document.addEventListener('keydown', event => {
  if (event.key === 'Escape' && fullScreen && !document.fullscreenElement) showFullScreen(false);
});
byId('stage').onclick = () => {
  if (fullScreen && round && round.turn < players.length) byId('action').click();
};
byId('stage').onkeydown = event => {
  if (fullScreen && (event.key === 'Enter' || event.key === ' ')) {
    event.preventDefault();
    byId('stage').click();
  }
};
byId('first-player').onchange = event => {
  firstPlayerId = event.target.value;
  gameMessage = '';
  persist();
  renderGame();
};
events = saved?.events?.length ? saved.events : [{
  id: 'original-event',
  name: saved?.players?.length ? 'Binadus Family Day' : 'Gift Exchange',
  players: saved?.players ?? [],
  families: saved?.families ?? [],
  round: saved?.round ?? null
}];
openEvent(events.find(event => event.id === saved?.activeEventId) ?? events[0]);
if (saved) persist();
renderGame();
