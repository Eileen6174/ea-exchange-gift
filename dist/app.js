'use strict';

const byId = id => document.getElementById(id);
const storageKey = 'gift-circle-v1';
const audioStorageKey = 'ea-exchange-gift-audio-v1';
const licenseStorageKey = 'ea-exchange-gift-license-v1';
const requiredLicenseKey = 'Eileen6174';
const numberRevealDuration = 5000;
const defaultRecipientRevealDuration = 10000;
const recipientRevealSlowdownDuration = 3000;
const supabaseUrl = 'https://lewlfqhluojuocnmzvxv.supabase.co';
const supabasePublishableKey = 'sb_publishable_5sMrFpopbLtmzveU3GEJCw_066W8Iyb';
const cloudStateUrl = `${supabaseUrl}/rest/v1/app_state`;
const cloudPhotosUrl = `${supabaseUrl}/rest/v1/player_photos`;
const cloudMergeStateUrl = `${supabaseUrl}/rest/v1/rpc/merge_app_state`;
let events = [];
let activeEvent;
let players = [];
let round = null;
let families = [];
let saved;
let audioSettings = { master: 100, music: 100, effects: 100 };
let licenseState = null;
let cloudSaveTimer = 0;
let saveQueue = Promise.resolve();
let localRevision = 0;
let cloudLoadRequest = 0;
const dirtyEvents = new Map();
let needsInitialEvent = true;
const deletedEventIds = new Set();
const playingEvents = new Set();
try {
  saved = JSON.parse(localStorage.getItem(storageKey));
  const storedAudio = JSON.parse(localStorage.getItem(audioStorageKey));
  if (storedAudio) {
    audioSettings = {
      master: Math.max(0, Math.min(100, Number(storedAudio.master ?? 100))),
      music: 100,
      effects: 100
    };
  }
  licenseState = JSON.parse(localStorage.getItem(licenseStorageKey));
} catch {
  byId('storage-status').textContent = 'Saved data could not be loaded.';
}

let spinning = false;
let editing = null;
let editingFamily = null;
let editingEvent = null;
let photo = '';
let photoChanged = false;
let photoRequest = 0;
let gameMessage = '';
let firstPlayerId = '';
let fullScreen = false;

async function requestLandscapeMode(showMessage = false) {
  let locked = false;
  let failureMessage = '';
  try {
    const installed = matchMedia('(display-mode: standalone)').matches || matchMedia('(display-mode: fullscreen)').matches;
    if (!installed && !document.fullscreenElement) {
      if (!document.documentElement.requestFullscreen) throw new Error('Fullscreen is unavailable.');
      await document.documentElement.requestFullscreen();
    }
    if (!screen.orientation?.lock) throw new Error('Orientation locking is unavailable.');
    await screen.orientation.lock('landscape');
    locked = true;
  } catch {
    // Safari and some embedded browsers do not expose fullscreen orientation locking.
    failureMessage = 'This browser cannot rotate automatically. Turn off your phone orientation lock, then rotate the phone sideways.';
  }
  if (!locked && matchMedia('(orientation: portrait)').matches) {
    const message = failureMessage || 'Turn off your phone orientation lock, then rotate the phone sideways to continue.';
    byId('orientation-help').textContent = message;
    byId('rotate-landscape').textContent = 'Rotate phone sideways';
    if (showMessage) alert(message);
  }
}

function fitEventName(element, minimumSize = 10) {
  element.style.removeProperty('font-size');
  if (!element.clientWidth) return;
  const maximumSize = Number.parseFloat(getComputedStyle(element).fontSize);
  let low = minimumSize;
  let high = maximumSize;
  while (high - low > 0.25) {
    const size = (low + high) / 2;
    element.style.fontSize = `${size}px`;
    if (element.scrollWidth <= element.clientWidth) low = size;
    else high = size;
  }
  element.style.fontSize = `${low}px`;
  if (element.scrollWidth > element.clientWidth) {
    element.style.fontSize = `${low * element.clientWidth / element.scrollWidth}px`;
  }
}

function fitEventNames() {
  fitEventName(byId('event-heading'), 10);
  fitEventName(byId('fullscreen-event-name'), 10);
  fitNumberCardGrid();
  const numberFullscreen = document.body.classList.contains('number-fullscreen');
  if (numberFullscreen) fitNumberPickerPhoto();
  for (const label of document.querySelectorAll('.number-card-name')) fitEventName(label, numberFullscreen ? 0 : 10);
  fitEventName(byId('number-reveal-name'));
}

function fitNumberPickerPhoto() {
  const frame = byId('number-picker-photo');
  const image = frame.querySelector('img');
  if (!image?.naturalWidth || !image.naturalHeight) {
    frame.style.removeProperty('--picker-photo-source-width');
    return;
  }
  // A 3:4 cover crop can upscale a wide image even when its width fits.
  const portraitWidth = Math.min(image.naturalWidth, image.naturalHeight * 0.75);
  frame.style.setProperty('--picker-photo-source-width', `${portraitWidth / window.devicePixelRatio}px`);
}

function fitNumberCardGrid() {
  const grid = byId('number-cards');
  const cards = [...grid.querySelectorAll('.number-card')];
  if (!cards.length) return;
  if (!document.body.classList.contains('number-fullscreen')) {
    if (grid.firstElementChild.classList.contains('number-card-row')) grid.replaceChildren(...cards);
    return;
  }
  const { clientWidth: width, clientHeight: height } = grid;
  if (!width || !height) return;

  const gap = Math.min(width, height) * Math.min(0.014, 0.18 / Math.sqrt(cards.length));
  let best;
  // Leave room for a name on each card while maximizing its usable height.
  // Each candidate spreads the cards across rows whose counts differ by at most one.
  for (let rows = 1; rows <= cards.length; rows++) {
    const columns = Math.ceil(cards.length / rows);
    const cardWidth = (width - gap * (columns - 1)) / columns;
    const cardHeight = (height - gap * (rows - 1)) / rows;
    const score = Math.min(cardWidth / 1.45, cardHeight);
    if (!best || score > best.score) best = { rows, cardWidth, cardHeight, score };
  }

  grid.style.setProperty('--card-gap', `${gap}px`);
  grid.style.setProperty('--card-font-size', `${Math.min(best.cardWidth, best.cardHeight) * 0.44}px`);
  grid.style.setProperty('--card-rows', best.rows);
  if (grid.firstElementChild.classList.contains('number-card-row') && grid.children.length === best.rows) return;

  const focusedCard = grid.contains(document.activeElement) ? document.activeElement : null;
  const cardsPerRow = Math.floor(cards.length / best.rows);
  const extraCards = cards.length % best.rows;
  let start = 0;
  const contents = Array.from({ length: best.rows }, (_, index) => {
    const row = document.createElement('div');
    row.className = 'number-card-row';
    const end = start + cardsPerRow + Number(index < extraCards);
    row.append(...cards.slice(start, end));
    start = end;
    return row;
  });
  grid.replaceChildren(...contents);
  focusedCard?.focus({ preventScroll: true });
}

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
  byId('fullscreen-event-name').textContent = event.name;
  byId('reveal-display').value = event.revealDisplay === 'name' ? 'name' : 'photo';
  const revealDuration = [3000, 5000, 10000].includes(Number(event.recipientRevealDuration))
    ? Number(event.recipientRevealDuration) : defaultRecipientRevealDuration;
  byId('recipient-reveal-duration').value = String(revealDuration);
  applyTheme(event.theme);
  requestAnimationFrame(fitEventNames);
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

function saveLocalState() {
  const state = {
    events, activeEventId: activeEvent.id,
    pending: [...dirtyEvents.keys()], deleted: [...deletedEventIds]
  };
  try {
    localStorage.setItem(storageKey, JSON.stringify(state));
  } catch {
    // Keep progress even when base64 photos exhaust the browser quota.
    localStorage.setItem(storageKey, JSON.stringify(state, (key, value) =>
      key === 'photo' || key === 'photoSource' ? undefined : value));
  }
}

function cacheProgress() {
  try {
    saveLocalState();
  } catch {
    byId('storage-status').textContent = 'Browser storage is unavailable or full.';
  }
}

function scheduleCloudSave() {
  clearTimeout(cloudSaveTimer);
  cloudSaveTimer = setTimeout(saveCloudState, 500);
}

function persist() {
  Object.assign(activeEvent, { players, round, families, firstPlayerId });
  localRevision++;
  dirtyEvents.set(activeEvent.id, localRevision);
  if (round || activeEvent.numberRound) playingEvents.add(activeEvent.id);
  cacheProgress();
  scheduleCloudSave();
}

async function cloudRequest(path = '', options = {}) {
  return fetch(`${cloudStateUrl}${path}`, {
    cache: 'no-store',
    ...options,
    headers: {
      apikey: supabasePublishableKey,
      'Content-Type': 'application/json',
      ...options.headers
    }
  });
}

// Serialize partial merges. A later edit must survive an earlier acknowledgement.
function saveCloudState() {
  saveQueue = saveQueue.then(flushChanges, flushChanges);
  return saveQueue;
}

async function flushChanges() {
  if (!dirtyEvents.size && !deletedEventIds.size) return true;
  const changed = events.filter(event => dirtyEvents.has(event.id));
  const removed = [...deletedEventIds];
  const cloudState = {
    events: changed.map(event => ({
      ...event,
      players: event.players.map(({ photo, ...player }) => player)
    }))
  };
  const pending = new Map(dirtyEvents);
  try {
    const response = await fetch(cloudMergeStateUrl, {
      method: 'POST',
      headers: {
        apikey: supabasePublishableKey,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        p_data: cloudState,
        p_deleted_event_ids: removed
      })
    });
    if (!response.ok) throw new Error(`Online save failed (${response.status}).`);
    for (const [id, version] of pending) {
      if (dirtyEvents.get(id) === version) dirtyEvents.delete(id);
    }
    removed.forEach(id => deletedEventIds.delete(id));
    cacheProgress();
    byId('storage-status').textContent = '';
    return true;
  } catch {
    byId('storage-status').textContent = 'Online sync is unavailable. Changes are still saved on this device.';
    return false;
  }
}

async function cloudPhotoRequest(path = '', options = {}) {
  return fetch(`${cloudPhotosUrl}${path}`, {
    ...options,
    headers: {
      apikey: supabasePublishableKey,
      'Content-Type': 'application/json',
      ...options.headers
    }
  });
}

function photoKey(event, player) {
  return encodeURIComponent(event.id) + ':' + encodeURIComponent(player.id);
}

async function saveCloudPhoto(event, player) {
  try {
    // An empty scoped row masks any legacy photo after explicit removal.
    const response = await cloudPhotoRequest('', {
      method: 'POST',
      headers: { Prefer: 'resolution=merge-duplicates,return=minimal' },
      body: JSON.stringify({
        player_id: photoKey(event, player), photo: player.photo || '',
        updated_at: new Date().toISOString()
      })
    });
    if (!response.ok) throw new Error('Photo save failed');
    return true;
  } catch {
    byId('storage-status').textContent = 'The player photo could not be saved online.';
    return false;
  }
}

const editedPhotos = new WeakSet();
async function hydrateCloudPhotos(remote, current) {
  const owners = new Map();
  for (const event of remote) {
    for (const player of event.players) {
      if (!owners.has(player.id)) owners.set(player.id, new Set());
      owners.get(player.id).add(event.id);
    }
  }
  const entries = [activeEvent, ...remote.filter(event => event !== activeEvent)]
    .flatMap(event => event.players.map(player => ({ event, player })));
  for (let i = 0; i < entries.length && current(); i += 4) {
    await Promise.allSettled(entries.slice(i, i + 4).map(async ({ event, player }) => {
      const key = photoKey(event, player);
      const keys = [key];
      // Old rows only identify a player. Never guess between two owners.
      if (owners.get(player.id).size === 1) keys.push(player.id);
      const filter = keys.map(id => encodeURIComponent(JSON.stringify(id))).join(',');
      const response = await cloudPhotoRequest(
        '?player_id=in.(' + filter + ')&select=player_id,photo'
      );
      if (!response.ok) return;
      const rows = await response.json();
      const row = rows.find(item => item.player_id === key) ??
        rows.find(item => item.player_id === player.id);
      if (row && current() && !editedPhotos.has(player)) player.photo = row.photo;
    }));
    if (current() && !spinning && !document.querySelector('dialog[open]') &&
        entries.slice(i, i + 4).some(item => item.event === activeEvent)) {
      if (!byId('settings').hidden) renderPlayers();
      if (!byId('game').hidden || !byId('number-draw').hidden) renderGame();
    }
  }
}

async function loadCloudState() {
  const request = ++cloudLoadRequest;
  const revision = localRevision;
  const current = () => request === cloudLoadRequest && revision === localRevision &&
    !spinning && !document.querySelector('dialog[open]');
  try {
    if (dirtyEvents.size || deletedEventIds.size) {
      if (!await saveCloudState() || !current()) return;
    }
    const response = await cloudRequest('?id=eq.global&select=data');
    if (!response.ok) throw new Error('Online load failed');
    const rows = await response.json();
    if (!current()) return;
    const remote = rows[0]?.data?.events;
    if (!remote?.length) {
      if (events.length > 1 || events.some(event => event.players.length)) {
        for (const event of events) {
          for (const player of event.players) {
            if (!current() || (player.photo && !await saveCloudPhoto(event, player))) return;
          }
        }
        if (!current()) return;
        events.forEach(event => dirtyEvents.set(event.id, localRevision));
        await saveCloudState();
      }
      return;
    }
    // Selection belongs to this browser. Only a fresh installation needs a default.
    const selected = activeEvent.id;
    const initial = needsInitialEvent && !localRevision;
    needsInitialEvent = false;
    const merged = remote.map(event => {
      const local = events.find(item => item.id === event.id);
      if (!local) return event;
      if (playingEvents.has(event.id)) return local;
      for (const player of event.players) {
        player.photo ??= local.players.find(item => item.id === player.id)?.photo;
      }
      return event;
    });
    for (const local of events) {
      if (!initial && (local.id === selected || playingEvents.has(local.id)) &&
          !merged.some(item => item.id === local.id)) merged.push(local);
    }
    events = merged;
    const target = initial ? events[0] : events.find(event => event.id === selected);
    if (target !== activeEvent) openEvent(target);
    cacheProgress();
    if (!byId('settings').hidden) renderSettings();
    renderGame();
    byId('storage-status').textContent = '';
    // The roster is ready. Photos can only update their own player objects.
    const stillLoading = () => request === cloudLoadRequest && events === merged;
    await hydrateCloudPhotos(merged, stillLoading);
    if (stillLoading()) cacheProgress();
  } catch {
    if (current()) byId('storage-status').textContent = 'Online sync is unavailable. Changes are still saved on this device.';
  }
}

function localDateValue(date = new Date()) {
  const pad = value => String(value).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

function licenseExpiryTime(value = licenseState?.expires) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value ?? '');
  if (!match) return 0;
  return new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]), 23, 59, 59, 999).getTime();
}

function licenseValid() {
  return Boolean(licenseState?.expires && Date.now() <= licenseExpiryTime());
}

function renderLicense() {
  const valid = licenseValid();
  const status = byId('license-status');
  status.classList.toggle('valid', valid);
  status.classList.toggle('expired', !valid);
  if (valid) {
    const expiry = new Date(`${licenseState.expires}T12:00:00`);
    status.textContent = `Active through ${expiry.toLocaleDateString(undefined, { dateStyle: 'long' })}.`;
  } else {
    status.textContent = licenseState?.expires ? 'The license has expired. Enter the license key again and choose a new date.' :
      'No active license. Enter the license key and an availability date to enable gameplay.';
  }
  byId('fullscreen-tab').disabled = !valid;
  byId('license-expiry').min = localDateValue();
}

function requireValidLicense() {
  if (licenseValid()) return true;
  if (fullScreen) showFullScreen(false);
  showAdmin();
  renderLicense();
  return false;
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

function fitRevealName(box) {
  const label = box.querySelector('.reveal-name');
  if (!label || !label.clientWidth || !label.clientHeight) return;
  const text = label.firstElementChild;
  const fit = () => {
    const style = getComputedStyle(label);
    const width = label.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
    const height = label.clientHeight - parseFloat(style.paddingTop) - parseFloat(style.paddingBottom);
    const max = Math.max(1, Math.floor(Math.min(width * .36, height * .62)));
    text.style.width = `${width}px`;
    let fitted = 1;
    for (const wrap of ['normal', 'anywhere']) {
      text.style.overflowWrap = wrap;
      let low = 1, high = max;
      while (low < high) {
        const size = Math.ceil((low + high) / 2);
        text.style.fontSize = `${size}px`;
        const lineHeight = parseFloat(getComputedStyle(text).lineHeight) || size;
        const lines = Math.ceil(text.scrollHeight / lineHeight - .05);
        if (text.scrollWidth <= width + .5 && text.scrollHeight <= height + .5 && lines <= 2) low = size;
        else high = size - 1;
      }
      fitted = low;
      text.style.fontSize = `${low}px`;
      const lineHeight = parseFloat(getComputedStyle(text).lineHeight) || low;
      if (Math.ceil(text.scrollHeight / lineHeight - .05) <= 2 && text.scrollWidth <= width + .5) break;
    }
    return { fitted, max, wrapped: text.scrollHeight > fitted * 1.35 };
  };

  label.classList.remove('decorations-hidden');
  const result = fit();
  // Two-line and tightly fitted names get the full snow area without corner foliage.
  if (result.wrapped || result.fitted < result.max * .62 || Array.from(text.textContent).length > 18) {
    label.classList.add('decorations-hidden');
    fit();
  }
}

function revealPortrait(role, player, status, fallback) {
  const box = byId(role + '-photo');
  const caption = byId(role + '-name');
  caption.textContent = player?.name ?? status;
  const namesOnly = activeEvent.revealDisplay === 'name';
  box.classList.toggle('name-only', namesOnly);
  if (!namesOnly) return portrait(box, player, fallback);
  const gender = player?.gender === 'male' || player?.gender === 'female' ? player.gender : 'neutral';
  box.dataset.characterRole = role;
  box.dataset.characterGender = gender;
  box.classList.toggle('character-active', Boolean(player));
  box.classList.toggle('character-cheer', role === 'recipient' && Boolean(player) && !spinning);
  const scene = document.createElement('span');
  scene.className = 'character-scene';
  const character = document.createElement('span');
  character.className = 'name-character';
  character.style.backgroundImage = `url("assets/name-only/${role}-${gender}-chibi-v2.png")`;
  const blink = document.createElement('span');
  blink.className = 'character-blink';
  const sparkles = document.createElement('span');
  sparkles.className = 'character-sparkles';
  sparkles.setAttribute('aria-hidden', 'true');
  scene.append(character, blink, sparkles);
  const label = document.createElement('span');
  label.className = 'reveal-name';
  const text = document.createElement('span');
  text.textContent = caption.textContent;
  label.append(text);
  box.replaceChildren(scene, label);
  fitRevealName(box);
}

const revealObserver = new ResizeObserver(entries => {
  for (const entry of entries) fitRevealName(entry.target);
});
revealObserver.observe(byId('giver-photo'));
revealObserver.observe(byId('recipient-photo'));

function createDraw(first) {
  const order = findOrder(players, first);
  if (!order) return null;
  const assignments = [];
  order.forEach((giver, index) => {
    assignments[giver] = order[(index + 1) % order.length];
  });
  return { order, assignments, turn: 0, revealed: 0 };
}

const blockedDrawMessage = 'These exclusions prevent a draw where each recipient can give next. Update the exclusions in Settings and try again.';

function recordDrawHistory(draw, drawType = 'gift') {
  if (!draw || draw.historyRecorded || draw.turn !== players.length) return;
  const order = draw.order ?? players.map((_, index) => index);
  const pairings = order.map(index => ({
    giverId: players[index]?.id ?? '',
    giver: players[index]?.name ?? 'Unknown player',
    recipientId: players[draw.assignments[index]]?.id ?? '',
    recipient: players[draw.assignments[index]]?.name ?? 'Unknown player'
  }));
  activeEvent.history ??= [];
  activeEvent.history.push({
    id: newId(),
    completedAt: new Date().toISOString(),
    drawType,
    pairings
  });
  draw.historyRecorded = true;
  persist();
}

function renderGame() {
  if (!byId('number-draw').hidden) renderNumberDraw();
  const licensed = licenseValid();
  const total = players.length;
  const count = round?.revealed ?? 0;
  const completed = Boolean(round && round.turn === total);
  if (completed) recordDrawHistory(round, 'gift');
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
  select.disabled = !licensed;
  byId('count').textContent = `${count} of ${total} revealed`;
  byId('progress').max = total || 1;
  byId('progress').value = count;
  revealPortrait('giver', giver, 'Waiting to start', '★');
  revealPortrait('recipient', recipient, 'Ready to reveal');
  byId('recipient-photo').classList.toggle('revealed', hasReveal);
  byId('game-status').textContent = gameMessage || (completed ? 'Everyone has a gift to give and a gift to receive.' :
    recipient ? `${giver.name} gives a gift to ${recipient.name}.` :
    round ? `It’s ${giver.name}’s turn.` :
    total < 2 ? 'Add at least two players in Settings to begin.' : 'Choose who will give the first gift.');
  const action = byId('action');
  action.disabled = !licensed || spinning || (canSelectFirst && !firstPlayerId);
  action.textContent = !licensed ? 'License renewal required' : completed ? 'Start a new draw' : hasReveal ? (count === total ? 'Finish draw' : `Continue with ${recipient.name}`) :
    round ? 'Spin to reveal' : total < 2 ? 'Go to Settings' : 'Start draw';
  if (!licensed) byId('game-status').textContent = 'Gameplay is unavailable because the license is missing or expired. Renew it in Admin.';
  byId('reset-game').hidden = !round;
  byId('reset-game').disabled = !licensed || spinning;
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
  const licensed = licenseValid();
  const stage = byId('stage');
  const hint = byId('fullscreen-hint');
  const start = byId('fullscreen-start');
  const active = licensed && fullScreen && round && round.turn < players.length;
  start.hidden = !fullScreen || Boolean(active);
  start.disabled = !licensed || players.length < 2 || !firstPlayerId;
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
    hint.textContent = !licensed ? 'Exit full screen and renew the license in Admin.' : !fullScreen || !start.disabled ? '' :
      players.length < 2 ? 'Exit full screen to add at least two players in Settings.' :
      'Exit full screen to choose the first gift giver.';
  }
}

function showFullScreen(active) {
  fullScreen = active;
  const numberMode = active && !byId('number-draw').hidden;
  document.body.classList.toggle('game-fullscreen', active && !numberMode);
  document.body.classList.toggle('number-fullscreen', numberMode);
  byId('exit-fullscreen').hidden = !active || numberMode;
  byId('number-exit-fullscreen').hidden = !numberMode;
  const volumeControl = byId('draw-volume-control');
  if (active) byId(numberMode ? 'number-exit-fullscreen' : 'exit-fullscreen').before(volumeControl);
  else byId('fullscreen-tab').after(volumeControl);
  if (!active) {
    try {
      screen.orientation?.unlock?.();
    } catch {
      // Orientation control is optional and browser-dependent.
    }
  }
  renderFullScreenControls();
  requestAnimationFrame(fitEventNames);
  byId(active ? (numberMode ? 'number-exit-fullscreen' : 'exit-fullscreen') : 'fullscreen-tab').focus();
}

function showView(view) {
  if (spinning) return;
  for (const name of ['game', 'number-draw', 'settings', 'admin']) {
    byId(name).hidden = view !== name;
    byId(`${name}-tab`).setAttribute('aria-pressed', view === name);
  }
  if (view === 'settings') renderSettings();
  else if (view === 'admin') renderLicense();
  else if (view === 'number-draw') renderNumberDraw();
  else renderGame();
  requestAnimationFrame(fitEventNames);
}

function showSettings(open) {
  showView(open ? 'settings' : 'game');
}

function showAdmin() {
  showView('admin');
}

let filmAudio;
let musicGain;
let effectsGain;
let masterGain;
let revealBoostGain;
let revealCompressor;
let revealMakeupGain;
let outputLimiter;
let outputAnalyser;
let revealMediaSource;
let photoTransitionSound;
let revealSoundBuffer;
const revealAmplification = 6;
const revealMakeupAmplification = 2;
const revealSoundUrl = 'recipient-reveal-you.mp3?v=louder-20261211-1';
const revealAudio = new Audio(revealSoundUrl);
revealAudio.volume = 1;
revealAudio.loop = true;
revealAudio.preload = 'auto';
const drawVolume = byId('draw-volume');
function applyAudioSettings(save = false) {
  const masterLevel = audioSettings.master / 100;
  const musicLevel = audioSettings.music / 100;
  const effectsLevel = audioSettings.effects / 100;
  // Keep the media element at unity. The master control is applied once, at the
  // end of the Web Audio graph, so category and master values cannot attenuate twice.
  revealAudio.volume = 1;
  revealAudio.muted = masterLevel === 0 || musicLevel === 0;
  if (musicGain) musicGain.gain.value = musicLevel;
  if (effectsGain) effectsGain.gain.value = effectsLevel;
  if (masterGain) masterGain.gain.setValueAtTime(masterLevel, filmAudio?.currentTime ?? 0);
  if (save) {
    try { localStorage.setItem(audioStorageKey, JSON.stringify(audioSettings)); }
    catch { byId('storage-status').textContent = 'Audio settings could not be saved on this device.'; }
  }
}

drawVolume.value = audioSettings.master;
drawVolume.addEventListener('input', () => {
  audioSettings.master = drawVolume.valueAsNumber;
  applyAudioSettings(true);
});
applyAudioSettings();
let stopRevealSound = () => {};

function measuredAudioLevel(analyser) {
  if (!analyser) return null;
  const samples = new Float32Array(analyser.fftSize);
  analyser.getFloatTimeDomainData(samples);
  let peak = 0;
  let sumSquares = 0;
  for (const sample of samples) {
    peak = Math.max(peak, Math.abs(sample));
    sumSquares += sample * sample;
  }
  return { peak, rms: Math.sqrt(sumSquares / samples.length) };
}

let lastEffectsDebugTime = 0;
function debugAudioPlayback(activeSource, delay = 60) {
  if (activeSource === 'photo-transition-effect') {
    if (performance.now() - lastEffectsDebugTime < 1000) return;
    lastEffectsDebugTime = performance.now();
  }
  console.info('[EA Audio] Playback started', {
    masterVolume: audioSettings.master / 100,
    revealGain: revealBoostGain?.gain.value ?? revealAmplification,
    revealMakeupGain: revealMakeupGain?.gain.value ?? revealMakeupAmplification,
    contextState: filmAudio?.state ?? 'unavailable',
    activeSource
  });
  setTimeout(() => console.info('[EA Audio] Signal measurement', {
    activeSource,
    output: measuredAudioLevel(outputAnalyser)
  }), delay);
}

function prepareFilmSound() {
  const AudioContext = window.AudioContext || window.webkitAudioContext;
  if (!AudioContext) return;
  try {
    filmAudio ??= new AudioContext();
    if (!outputAnalyser) {
      musicGain = filmAudio.createGain();
      effectsGain = filmAudio.createGain();
      masterGain = filmAudio.createGain();
      revealBoostGain = filmAudio.createGain();
      revealCompressor = filmAudio.createDynamicsCompressor();
      revealMakeupGain = filmAudio.createGain();
      outputLimiter = filmAudio.createDynamicsCompressor();
      outputAnalyser = filmAudio.createAnalyser();
      revealBoostGain.gain.value = revealAmplification;
      revealMakeupGain.gain.value = revealMakeupAmplification;
      // Drive the compressor hard for a dense, loud reveal, then restore another
      // 6 dB after compression. The final limiter catches peaks near full scale.
      revealCompressor.threshold.value = -14;
      revealCompressor.knee.value = 8;
      revealCompressor.ratio.value = 3;
      revealCompressor.attack.value = 0.004;
      revealCompressor.release.value = 0.18;
      // The last stage only catches peaks near full scale; it does not reduce the
      // normal body of the music or effects.
      outputLimiter.threshold.value = -1;
      outputLimiter.knee.value = 0;
      outputLimiter.ratio.value = 20;
      outputLimiter.attack.value = 0.001;
      outputLimiter.release.value = 0.08;
      outputAnalyser.fftSize = 2048;
      revealBoostGain.connect(revealCompressor);
      revealCompressor.connect(revealMakeupGain);
      revealMakeupGain.connect(musicGain);
      musicGain.connect(masterGain);
      effectsGain.connect(masterGain);
      masterGain.connect(outputLimiter);
      outputLimiter.connect(outputAnalyser);
      outputAnalyser.connect(filmAudio.destination);
      filmAudio.onstatechange = () => console.info('[EA Audio] AudioContext state', filmAudio.state);
      applyAudioSettings();
      console.info('[EA Audio] Signal route initialized', {
        route: 'source -> reveal boost/compressor/makeup -> category -> master -> peak limiter -> destination',
        revealGain: revealBoostGain.gain.value,
        revealMakeupGain: revealMakeupGain.gain.value,
        contextState: filmAudio.state
      });
    }
    if (!photoTransitionSound) {
      const sampleRate = filmAudio.sampleRate;
      photoTransitionSound = filmAudio.createBuffer(1, Math.ceil(sampleRate * 0.115), sampleRate);
      const samples = photoTransitionSound.getChannelData(0);
      let filteredNoise = 0;
      let tonePhase = 0;
      for (let i = 0; i < samples.length; i++) {
        const time = i / sampleRate;
        filteredNoise += 0.085 * (Math.random() * 2 - 1 - filteredNoise);
        const air = filteredNoise * 0.19 * Math.exp(-time * 42);
        tonePhase += 2 * Math.PI * (230 + 190 * Math.exp(-time * 45)) / sampleRate;
        const body = (0.095 * Math.sin(tonePhase) + 0.028 * Math.sin(2 * tonePhase)) * Math.exp(-time * 41);
        const shimmer = 0.024 * Math.sin(2 * Math.PI * 1040 * time) * Math.exp(-time * 53);
        const edgeFade = Math.min(1, time / 0.006, (samples.length - 1 - i) / (sampleRate * 0.014));
        samples[i] = (air + body + shimmer) * edgeFade;
      }
      normalizeBuffer(photoTransitionSound, 0.72);
    }
    // Resume from the draw gesture so browsers can allow playback.
    if (filmAudio.state !== 'running') filmAudio.resume().catch(() => {});
  } catch {
    // The draw can proceed when browser audio is unavailable.
  }
}

function bufferLevels(buffer) {
  let peak = 0;
  let sumSquares = 0;
  let sampleCount = 0;
  for (let channel = 0; channel < buffer.numberOfChannels; channel++) {
    const samples = buffer.getChannelData(channel);
    for (let i = 0; i < samples.length; i++) {
      const absolute = Math.abs(samples[i]);
      if (absolute > peak) peak = absolute;
      sumSquares += samples[i] * samples[i];
    }
    sampleCount += samples.length;
  }
  return { peak, rms: Math.sqrt(sumSquares / Math.max(1, sampleCount)) };
}

function normalizeBuffer(buffer, targetPeak = 0.82) {
  const { peak } = bufferLevels(buffer);
  const scale = peak > 0 ? Math.min(8, targetPeak / peak) : 1;
  for (let channel = 0; channel < buffer.numberOfChannels; channel++) {
    const samples = buffer.getChannelData(channel);
    for (let i = 0; i < samples.length; i++) samples[i] *= scale;
  }
  return scale;
}

function connectSource(source, buffer, destination) {
  source.connect(destination);
  return bufferLevels(buffer);
}

function playPhotoTransition(remainingMs, progress, frame) {
  if (document.hidden || filmAudio?.state !== 'running' || !photoTransitionSound || !effectsGain) return;
  const playbackRate = 1.08 - progress * 0.22 + Math.sin(frame * 2.4) * 0.035;
  if (remainingMs < photoTransitionSound.duration * 1000 / playbackRate) return;
  const source = filmAudio.createBufferSource();
  source.buffer = photoTransitionSound;
  source.playbackRate.value = playbackRate;
  connectSource(source, photoTransitionSound, effectsGain);
  source.start();
  debugAudioPlayback('photo-transition-effect', 30);
}

function loadRevealSound() {
  if (!filmAudio) return;
  revealSoundBuffer ??= fetch(revealSoundUrl)
    .then(response => {
      if (!response.ok) throw new Error('Reveal sound could not be loaded.');
      return response.arrayBuffer();
    })
    .then(data => filmAudio.decodeAudioData(data))
    .catch(() => {
      revealSoundBuffer = undefined;
    });
  return revealSoundBuffer;
}

async function playRevealSound(bufferPromise) {
  stopRevealSound();
  const playButton = byId('play-reveal-sound');
  let source;
  let stopped = false;
  stopRevealSound = () => {
    stopped = true;
    playButton.hidden = true;
    playButton.onclick = null;
    revealAudio.pause();
    revealAudio.currentTime = 0;
    if (source) {
      try { source.stop(); } catch { /* The source already ended. */ }
      source = undefined;
    }
  };

  const playWithBrowser = async () => {
    try {
      prepareFilmSound();
      if (filmAudio && revealBoostGain && !revealMediaSource) {
        revealMediaSource = filmAudio.createMediaElementSource(revealAudio);
        revealMediaSource.connect(revealBoostGain);
      }
      revealAudio.currentTime = 0;
      applyAudioSettings();
      await revealAudio.play();
      debugAudioPlayback('HTMLAudioElement amplified playback', 250);
      if (!stopped) playButton.hidden = true;
    } catch {
      if (!stopped) playButton.hidden = false;
    }
  };
  playButton.onclick = playWithBrowser;

  if (filmAudio?.state === 'running' && revealBoostGain) {
    const buffer = await bufferPromise;
    if (stopped) return;
    if (buffer && filmAudio.state === 'running') {
      try {
        const nextSource = filmAudio.createBufferSource();
        nextSource.buffer = buffer;
        nextSource.loop = true;
        connectSource(nextSource, buffer, revealBoostGain);
        nextSource.start();
        source = nextSource;
        debugAudioPlayback('AudioBufferSourceNode amplified reveal loop', 250);
        return;
      } catch {
        // Fall back to the same amplified media-element route.
      }
    }
  }
  await playWithBrowser();
}

let stopTestSound = () => {};

function measureOutput(duration = 1200) {
  if (!outputAnalyser) return Promise.resolve(null);
  const samples = new Float32Array(outputAnalyser.fftSize);
  let peak = 0;
  let sumSquares = 0;
  let sampleCount = 0;
  const started = performance.now();
  return new Promise(resolve => {
    const sample = () => {
      outputAnalyser.getFloatTimeDomainData(samples);
      for (const value of samples) {
        peak = Math.max(peak, Math.abs(value));
        sumSquares += value * value;
      }
      sampleCount += samples.length;
      if (performance.now() - started < duration) requestAnimationFrame(sample);
      else resolve({ peak, rms: Math.sqrt(sumSquares / Math.max(1, sampleCount)) });
    };
    sample();
  });
}

function decibels(value) {
  return value > 0 ? 20 * Math.log10(value) : -Infinity;
}

async function runAudioTest(kind) {
  stopTestSound();
  prepareFilmSound();
  await filmAudio?.resume();
  const status = byId('audio-test-status');
  status.textContent = 'Playing and measuring…';
  const sources = [];
  let sourceLevels;
  stopTestSound = () => {
    for (const source of sources) {
      try { source.stop(); } catch { /* The source already ended. */ }
    }
  };
  if (kind === 'music') {
    const buffer = await loadRevealSound();
    if (!buffer) {
      status.textContent = 'Music test could not be loaded.';
      return;
    }
    const source = filmAudio.createBufferSource();
    source.buffer = buffer;
    sourceLevels = connectSource(source, buffer, revealBoostGain);
    source.start(0, Math.min(5, Math.max(0, buffer.duration - 2)), 2);
    sources.push(source);
  } else {
    sourceLevels = bufferLevels(photoTransitionSound);
    for (const delay of [0, 0.24, 0.48, 0.72]) {
      const source = filmAudio.createBufferSource();
      source.buffer = photoTransitionSound;
      connectSource(source, photoTransitionSound, effectsGain);
      source.start(filmAudio.currentTime + delay);
      sources.push(source);
    }
  }
  const levels = await measureOutput(1200);
  if (!levels) return;
  status.textContent = `${kind === 'music' ? 'Music' : 'Effects'} source ${decibels(sourceLevels.rms).toFixed(1)} dB RMS / ${decibels(sourceLevels.peak).toFixed(1)} dB peak → output ${decibels(levels.rms).toFixed(1)} dB RMS / ${decibels(levels.peak).toFixed(1)} dB peak.`;
}

function spin() {
  const giver = players[round.order[round.turn]];
  const taken = new Set(round.order.slice(0, round.turn).map(index => round.assignments[index]));
  const possible = shuffled(players.filter((player, index) => !taken.has(index) && eligible(giver, player)));
  prepareFilmSound();
  const revealSound = loadRevealSound();
  const finish = () => {
    round.revealed = round.turn + 1;
    spinning = false;
    gameMessage = '';
    byId('settings-tab').disabled = false;
    persist();
    renderGame();
    playRevealSound(revealSound);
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
  const duration = [3000, 5000, 10000].includes(Number(activeEvent.recipientRevealDuration))
    ? Number(activeEvent.recipientRevealDuration) : defaultRecipientRevealDuration;
  const fastPhaseDuration = Math.max(0, duration - recipientRevealSlowdownDuration);
  const started = performance.now();
  let frame = 0;
  function tick() {
    const elapsed = performance.now() - started;
    if (elapsed >= duration) {
      finish();
      return;
    }
    const player = possible.length > 1 ? possible[frame % possible.length] : null;
    revealPortrait('recipient', player, 'Drawing…', frame % 2 ? '✦' : '?');
    // Keep cycling speeds fixed; only the initial fast phase changes with the setting.
    const slowdownProgress = Math.max(0, elapsed - fastPhaseDuration) / recipientRevealSlowdownDuration;
    playPhotoTransition(duration - elapsed, Math.min(1, slowdownProgress), frame);
    frame++;
    const delay = 65 + 1100 * Math.min(1, slowdownProgress) ** 3;
    setTimeout(tick, Math.min(delay, duration - elapsed));
  }
  tick();
}

byId('action').onclick = () => {
  if (spinning) return;
  if (!requireValidLicense()) return;
  gameMessage = '';
  if (!round || round.turn === players.length) {
    if (players.length < 2) {
      showSettings(true);
      return;
    }
    const first = players.findIndex(player => player.id === firstPlayerId);
    if (first === -1) return;
    const nextDraw = createDraw(first);
    if (!nextDraw) {
      gameMessage = blockedDrawMessage;
    } else {
      round = nextDraw;
      persist();
    }
  } else if (round.revealed > round.turn) {
    stopRevealSound();
    round.turn++;
    persist();
  } else {
    spin();
    return;
  }
  renderGame();
};

function revealNumberCard(card, number, name) {
  const dialog = byId('number-reveal');
  const heading = byId('number-reveal-name');
  const next = byId('number-reveal-next');
  const origin = card.getBoundingClientRect();
  byId('number-reveal-card').textContent = `Card ${number}`;
  heading.textContent = '';
  next.textContent = '';
  next.disabled = true;
  dialog.classList.remove('number-card-flying');
  dialog.showModal();
  const target = dialog.getBoundingClientRect();
  dialog.style.setProperty('--card-x', `${origin.left + (origin.width - target.width) / 2 - target.left}px`);
  dialog.style.setProperty('--card-y', `${origin.top + (origin.height - target.height) / 2 - target.top}px`);
  dialog.style.setProperty('--card-scale', Math.min(origin.width / target.width, origin.height / target.height));
  dialog.style.setProperty('--reveal-duration', `${numberRevealDuration}ms`);
  dialog.classList.add('number-card-flying');
  window.setTimeout(() => {
    dialog.classList.remove('number-card-flying');
    renderNumberDraw();
    heading.textContent = name;
    next.textContent = byId('number-action').textContent;
    next.disabled = false;
    fitEventName(heading);
    next.focus();
  }, numberRevealDuration);
}

function renderNumberDraw(message = '') {
  if (byId('number-reveal').classList.contains('number-card-flying')) return;
  const draw = activeEvent.numberRound;
  const total = players.length;
  const licensed = licenseValid();
  const complete = draw?.turn === total;
  const revealed = Boolean(draw && draw.revealed > draw.turn);
  const canStart = !draw || complete;
  const first = byId('number-first');
  const action = byId('number-action');
  const available = canStart ? players : draw.order.slice(draw.turn).map(index => players[index]);
  const giver = revealed ? players[draw.order[draw.turn]] :
    available.find(player => player.id === activeEvent.numberFirstPlayerId);
  const giverIndex = players.indexOf(giver);
  const recipient = players[draw?.assignments[giverIndex]];

  byId('number-event-name').textContent = activeEvent.name;
  const keepNames = activeEvent.numberKeepNames !== false;
  const keepColour = activeEvent.numberKeepColour !== false;
  byId('number-keep-names').checked = keepNames;
  byId('number-keep-colour').checked = keepColour;
  byId('number-progress').textContent = `${draw?.revealed ?? 0} of ${total} revealed`;
  byId('number-first-field').hidden = total < 2;
  first.disabled = !licensed || revealed;
  first.replaceChildren(new Option('Choose a player', ''), ...available.map(player => new Option(player.name, player.id)));
  first.value = giver?.id ?? '';
  portrait(byId('number-picker-photo'), giver);
  byId('number-status').textContent = !licensed ? 'Renew the license in Admin to play.' : message ||
    (complete ? 'Everyone has a gift to give and a gift to receive.' :
      revealed ? `${giver.name} gives a gift to ${recipient.name}.` :
      giver ? (canStart ? `Start the draw with ${giver.name}.` : `${giver.name}, pick a number.`) :
      total < 2 ? 'Add at least two players in Settings to begin.' : 'Choose who will pick a card.');

  const numbers = draw?.numbers ?? [];
  const pickedTurns = new Map(numbers.map((number, turn) => [number, turn]));
  byId('number-cards').replaceChildren(...players.map((_, index) => {
    const number = index + 1;
    const pickedTurn = pickedTurns.get(number);
    const card = document.createElement('button');
    card.type = 'button';
    card.className = 'number-card';
    card.disabled = !licensed || canStart || !giver || revealed || pickedTurn !== undefined;
    if (pickedTurn === undefined) {
      card.textContent = number;
      card.setAttribute('aria-label', `Card ${number}`);
      card.onclick = () => {
        if (!requireValidLicense()) return;
        const selected = draw.order.indexOf(giverIndex, draw.turn);
        [draw.order[draw.turn], draw.order[selected]] = [draw.order[selected], draw.order[draw.turn]];
        numbers.push(number);
        draw.revealed++;
        persist();
        revealNumberCard(card, number, recipient.name);
      };
    } else if (keepNames) {
      const name = players[draw.assignments[draw.order[pickedTurn]]].name;
      const label = document.createElement('small');
      label.textContent = number;
      const nameLabel = document.createElement('span');
      nameLabel.className = 'number-card-name';
      nameLabel.textContent = name;
      card.title = name;
      card.append(label, nameLabel);
      card.setAttribute('aria-label', `Card ${number}: ${name}`);
      card.classList.add('number-card-revealed');
    } else {
      card.textContent = number;
      card.setAttribute('aria-label', `Card ${number}, drawn`);
    }
    if (pickedTurn !== undefined && keepColour) card.classList.add('number-card-highlighted');
    return card;
  }));
  action.hidden = !canStart && !revealed;
  action.disabled = !licensed || (canStart && total >= 2 && !first.value);
  action.textContent = total < 2 ? 'Go to Settings' : complete ? 'Start a new draw' :
    revealed ? (draw.revealed === total ? 'Finish draw' : 'Choose next picker') : 'Start draw';
  byId('number-reset').hidden = !draw || complete;
  byId('number-reset').disabled = !licensed;
  requestAnimationFrame(fitEventNames);
}

function renderPlayers() {
  byId('player-count').textContent = `(${players.length})`;
  const groups = familyGroups();
  const rows = players.map(player => {
    const row = document.createElement('div');
    row.className = 'player player-row';
    const avatar = document.createElement('div');
    avatar.className = 'small portrait';
    portrait(avatar, player);
    const info = document.createElement('div');
    info.className = 'player-info';
    const name = document.createElement('strong');
    name.textContent = player.name;
    const gender = document.createElement('p');
    gender.textContent = `Gender: ${player.gender === 'male' ? 'Male' : player.gender === 'female' ? 'Female' : 'Not set'}`;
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
    info.append(name, gender, family, recipientPreference, exclusions);
    const edit = document.createElement('button');
    edit.textContent = 'Edit';
    edit.setAttribute('aria-label', `Edit ${player.name}`);
    edit.onclick = () => openEditor(player);
    const remove = document.createElement('button');
    remove.textContent = 'Delete';
    remove.setAttribute('aria-label', `Delete ${player.name}`);
    remove.onclick = () => {
      const consequence = round || activeEvent.numberRound ? ' This will also clear any current draws.' : '';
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
  updateScrollIndicator('players', 'players-scroll-indicator');
}

function renderSettings() {
  const select = byId('event-select');
  select.replaceChildren(...events.map(event => new Option(event.name, event.id)));
  select.value = activeEvent.id;
  byId('delete-event').disabled = events.length < 2;
  renderPlayers();
  const rows = Array.from(familyGroups(), ([key, name]) => {
    const row = document.createElement('div');
    row.className = 'player family-row';
    const info = document.createElement('div');
    info.className = 'player-info';
    const title = document.createElement('strong');
    title.textContent = name;
    info.append(title);
    const edit = document.createElement('button');
    edit.className = 'group-action';
    edit.textContent = 'Edit';
    edit.setAttribute('aria-label', `Edit family group ${name}`);
    edit.onclick = () => openFamilyEditor(key, name);
    const remove = document.createElement('button');
    remove.className = 'group-action';
    remove.textContent = 'Delete';
    remove.setAttribute('aria-label', `Delete family group ${name}`);
    remove.onclick = () => {
      const memberCount = players.filter(player => familyKey(player.family) === key).length;
      const effects = [
        memberCount ? ` ${memberCount} member${memberCount === 1 ? '' : 's'} will become ungrouped.` : '',
        round || activeEvent.numberRound ? ' Any current draws will also be cleared.' : ''
      ].join('');
      if (!confirm(`Delete family group ${name}?${effects}`)) return;
      families = families.filter(family => familyKey(family) !== key);
      for (const player of players) {
        if (familyKey(player.family) === key) player.family = '';
        player.excludedFamilies = (player.excludedFamilies ?? []).filter(group => group !== key);
      }
      saveRoster();
    };
    row.append(info, edit, remove);
    return row;
  });
  if (!rows.length) {
    const empty = document.createElement('p');
    empty.className = 'status';
    empty.textContent = 'No family groups yet.';
    rows.push(empty);
  }
  byId('families').replaceChildren(...rows);
  updateScrollIndicator('families', 'families-scroll-indicator');

  const history = [...(activeEvent.history ?? [])].reverse();
  byId('clear-history').disabled = !history.length;
  const historyRows = history.map(draw => {
    const entry = document.createElement('div');
    entry.className = 'history-entry';
    const completed = new Date(draw.completedAt);
    const validDate = !Number.isNaN(completed.getTime());
    const date = validDate
      ? `${completed.getDate()}/${completed.getMonth() + 1}/${completed.getFullYear()}`
      : 'Unknown date';
    const eventPrefix = activeEvent.name.trim().split(/\s+/)[0] || 'Event';
    const drawName = draw.drawType === 'number' ? 'Number Draw' : 'Gift Draw';
    const historyName = `${eventPrefix} ${drawName} (${date})`;
    const button = document.createElement('button');
    button.className = 'history-date';
    button.textContent = historyName;
    button.onclick = () => openHistoryDialog(draw, historyName);
    entry.append(button);
    return entry;
  });
  if (!historyRows.length) {
    const empty = document.createElement('p');
    empty.className = 'status';
    empty.textContent = 'Completed gift draws will appear here.';
    historyRows.push(empty);
  }
  byId('draw-history').replaceChildren(...historyRows);
  updateScrollIndicator('draw-history', 'history-scroll-indicator');
}

function updateScrollIndicator(listId, indicatorId) {
  requestAnimationFrame(() => {
    const list = byId(listId);
    const indicator = byId(indicatorId);
    if (indicator) indicator.hidden = list.scrollHeight <= list.clientHeight + 1;
  });
}

function openHistoryDialog(draw, date) {
  byId('history-dialog-title').textContent = date;
  byId('history-event-name').textContent = activeEvent.name;
  byId('history-pairings').replaceChildren(...draw.pairings.map(pairing => {
    const item = document.createElement('li');
    item.textContent = `${pairing.giver} gives to ${pairing.recipient}`;
    return item;
  }));
  byId('history-dialog').showModal();
}

function switchEvent(event) {
  if (spinning || !event) return;
  stopRevealSound();
  // Selection is read at merge time. It doesn't invalidate the incoming roster.
  needsInitialEvent = false;
  openEvent(event);
  cacheProgress();
  renderSettings();
  renderGame();
}

function saveRoster() {
  stopRevealSound();
  round = null;
  delete activeEvent.numberRound;
  gameMessage = '';
  persist();
  renderSettings();
}

function updatePhoto() {
  portrait(byId('photo-preview'), { photo, name: byId('player-name').value.trim() || '?' });
  byId('remove-photo').hidden = !photo;
}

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

function setPlayerSaveDisabled(disabled) {
  byId('save').disabled = disabled;
  byId('confirm-player').disabled = disabled;
}

function openEditor(player = null) {
  photoRequest++;
  photoChanged = false;
  editing = player;
  photo = player?.photo ?? '';
  byId('editor-title').textContent = player ? 'Edit player' : 'Add player';
  byId('player-form').reset();
  byId('player-name').setCustomValidity('');
  byId('player-name').value = player?.name ?? '';
  byId('player-gender').value = player?.gender === 'male' || player?.gender === 'female' ? player.gender : '';
  const familySelect = byId('family-group');
  familySelect.replaceChildren(new Option('No family group', ''),
    ...Array.from(familyGroups(), ([key, name]) => new Option(name, key)));
  familySelect.value = familyKey(player?.family);
  byId('recipient-mode').value = player?.manualRecipientId ? 'manual' : 'auto';
  renderRecipientChoices(player);
  byId('editor-status').textContent = round || activeEvent.numberRound ? 'Saving player changes will clear any current draws.' : '';
  setPlayerSaveDisabled(false);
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
  byId('family-editor-status').hidden = !round && !activeEvent.numberRound;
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
  setPlayerSaveDisabled(Boolean(file));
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
      canvas.width = canvas.height = Math.min(2048, size);
      const context = canvas.getContext('2d');
      context.imageSmoothingEnabled = true;
      context.imageSmoothingQuality = 'high';
      context.drawImage(image, (image.naturalWidth - size) / 2,
        (image.naturalHeight - size) / 2, size, size, 0, 0, canvas.width, canvas.height);
      // High-quality WebP keeps the 2048px working resolution while avoiding the very
      // large base64 PNG payloads that can make Supabase photo hydration fail.
      photo = canvas.toDataURL('image/webp', 0.96);
      photoChanged = true;
      updatePhoto();
      byId('editor-status').textContent = round || activeEvent.numberRound ? 'Saving player changes will clear any current draws.' : '';
    } finally {
      URL.revokeObjectURL(url);
    }
  } catch {
    if (request === photoRequest) {
      input.value = '';
      byId('editor-status').textContent = 'This image could not be opened. Choose another photo.';
    }
  } finally {
    if (request === photoRequest) setPlayerSaveDisabled(false);
  }
};

byId('remove-photo').onclick = () => {
  photoRequest++;
  photoChanged = true;
  photo = '';
  byId('player-photo').value = '';
  setPlayerSaveDisabled(false);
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
byId('player-form').onsubmit = async event => {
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
  const gender = ['male', 'female'].includes(byId('player-gender').value) ? byId('player-gender').value : '';
  const details = { name, gender, family, excludes: checkedValues('exclusions'),
    excludedFamilies: selectedFamilyExclusions(), manualRecipientId };
  let savedPlayer;
  if (editing) {
    Object.assign(editing, details);
    savedPlayer = editing;
  }
  else {
    savedPlayer = { id: newId(), ...details };
    players.push(savedPlayer);
  }
  if (photoChanged) {
    editedPhotos.add(savedPlayer);
    savedPlayer.photo = photo;
    delete savedPlayer.photoSource;
    delete savedPlayer.photoAdjustment;
  }
  byId('editor-status').textContent = 'Saving player and photo online…';
  setPlayerSaveDisabled(true);
  saveRoster();
  clearTimeout(cloudSaveTimer);
  const photoSaved = !photoChanged || await saveCloudPhoto(activeEvent, savedPlayer);
  const stateSaved = photoSaved && await saveCloudState();
  setPlayerSaveDisabled(false);
  if (!photoSaved || !stateSaved) {
    byId('editor-status').textContent = 'Online save failed. Check the database setup and try Save player again.';
    return;
  }
  byId('editor').close();
};
byId('cancel').onclick = () => byId('editor').close();
byId('close-editor').onclick = () => byId('editor').close();
byId('add').onclick = () => openEditor();
byId('download-player-template').onclick = () => {
  const status = byId('import-status');
  try {
    if (typeof XLSX === 'undefined') throw new Error('The Excel writer could not be loaded.');
    const workbook = XLSX.utils.book_new();
    const playersSheet = XLSX.utils.aoa_to_sheet([['Name', 'Gender', 'Family Group', 'Gift Recipient']]);
    playersSheet['!cols'] = [{ wch: 30 }, { wch: 14 }, { wch: 24 }, { wch: 30 }];
    const instructionsSheet = XLSX.utils.aoa_to_sheet([
      ['EA Exchange Gift player import'],
      ['Column', 'Required', 'Description'],
      ['Name', 'Yes', 'A unique player name.'],
      ['Gender', 'No', 'Male or Female. Leave blank to use the neutral character.'],
      ['Family Group', 'No', 'Players in the same family group will not draw one another.'],
      ['Gift Recipient', 'No', 'Enter another player\'s exact Name to assign them, or leave blank/enter Auto for system matching.'],
      [],
      ['Enter players on the Players worksheet. Keep the first-row column headings unchanged.']
    ]);
    instructionsSheet['!cols'] = [{ wch: 24 }, { wch: 12 }, { wch: 72 }];
    XLSX.utils.book_append_sheet(workbook, playersSheet, 'Players');
    XLSX.utils.book_append_sheet(workbook, instructionsSheet, 'Instructions');
    XLSX.writeFile(workbook, 'ea-exchange-gift-player-import-template.xlsx');
    status.textContent = 'Excel template downloaded. Enter players on the Players worksheet, then import the completed file.';
  } catch (error) {
    status.textContent = error instanceof Error ? error.message : 'The Excel template could not be downloaded.';
  }
};
byId('import-players').onclick = () => byId('player-import-file').click();
byId('player-import-file').onchange = async event => {
  const input = event.target;
  const file = input.files[0];
  const status = byId('import-status');
  if (!file) return;
  status.textContent = 'Reading spreadsheet...';
  byId('import-players').disabled = true;
  try {
    if (typeof XLSX === 'undefined') throw new Error('The Excel reader could not be loaded.');
    const workbook = XLSX.read(await file.arrayBuffer(), { type: 'array' });
    const sheetName = workbook.SheetNames[0];
    if (!sheetName) throw new Error('The workbook does not contain a worksheet.');
    const rows = XLSX.utils.sheet_to_json(workbook.Sheets[sheetName], {
      header: 1, defval: '', raw: false, blankrows: false
    });
    if (!rows.length) throw new Error('The first worksheet is empty.');

    const normalizeHeader = value => String(value).replace(/^\uFEFF/, '').trim().toLowerCase().replace(/[\s_-]+/g, ' ');
    const headers = rows[0].map(normalizeHeader);
    const nameColumn = headers.findIndex(value => value === 'name' || value === 'player' || value === 'player name');
    const familyColumn = headers.findIndex(value => value === 'family' || value === 'family group' || value === 'group');
    const genderColumn = headers.findIndex(value => value === 'gender' || value === 'sex');
    const recipientColumn = headers.findIndex(value => value === 'gift recipient' || value === 'recipient' || value === 'recipient name');
    if (nameColumn < 0) throw new Error('Add a Name column to the first row of the worksheet.');

    const existingByName = new Map(players.map(player => [player.name.trim().toLowerCase(), player]));
    const spreadsheetNames = new Set();
    const imported = [];
    const updates = [];
    let duplicates = 0;
    for (const row of rows.slice(1)) {
      const name = String(row[nameColumn] ?? '').trim();
      if (!name) continue;
      const key = name.toLowerCase();
      if (spreadsheetNames.has(key)) {
        duplicates++;
        continue;
      }
      spreadsheetNames.add(key);
      const details = {
        gender: /^(male|m)$/i.test(String(row[genderColumn] ?? '').trim()) ? 'male' :
          /^(female|f)$/i.test(String(row[genderColumn] ?? '').trim()) ? 'female' : '',
        family: familyColumn < 0 ? '' : String(row[familyColumn] ?? '').trim(),
        importRecipientName: recipientColumn < 0 ? '' : String(row[recipientColumn] ?? '').trim()
      };
      const existing = existingByName.get(key);
      if (existing) updates.push({ player: existing, details });
      else imported.push({
        id: newId(), name, ...details, photo: '', excludes: [], excludedFamilies: [], manualRecipientId: ''
      });
    }
    const changedCount = imported.length + updates.length;
    if (!changedCount) {
      status.textContent = duplicates ? 'No players imported; each spreadsheet name must appear only once.' : 'No player names were found below the header row.';
      return;
    }
    if ((round || activeEvent.numberRound) && !confirm(`Import changes for ${changedCount} player${changedCount === 1 ? '' : 's'}? This will clear any current draws.`)) {
      status.textContent = 'Import cancelled.';
      return;
    }
    for (const { player, details } of updates) Object.assign(player, details);
    const changedPlayers = [...updates.map(update => update.player), ...imported];
    const groups = familyGroups();
    let createdGroups = 0;
    for (const player of changedPlayers) {
      const key = familyKey(player.family);
      if (!key) continue;
      if (groups.has(key)) {
        player.family = groups.get(key);
      } else {
        groups.set(key, player.family);
        createdGroups++;
      }
    }
    families = [...groups.values()];
    const recipientByName = new Map([...players, ...imported]
      .map(player => [player.name.trim().toLowerCase(), player]));
    let unmatchedRecipients = 0;
    for (const player of changedPlayers) {
      const recipientName = player.importRecipientName;
      delete player.importRecipientName;
      player.manualRecipientId = '';
      if (!recipientName || /^(auto|automatic|system)$/i.test(recipientName)) continue;
      const recipient = recipientByName.get(recipientName.toLowerCase());
      if (recipient && recipient.id !== player.id) player.manualRecipientId = recipient.id;
      else unmatchedRecipients++;
    }
    players.push(...imported);
    saveRoster();
    status.textContent = `${imported.length} player${imported.length === 1 ? '' : 's'} added and ${updates.length} player${updates.length === 1 ? '' : 's'} updated from ${file.name}.` +
      (createdGroups ? ` ${createdGroups} family group${createdGroups === 1 ? '' : 's'} created.` : '') +
      (duplicates ? ` ${duplicates} repeated spreadsheet row${duplicates === 1 ? '' : 's'} skipped.` : '') +
      (unmatchedRecipients ? ` ${unmatchedRecipients} gift recipient${unmatchedRecipients === 1 ? '' : 's'} not found and left on Auto.` : '');
  } catch (error) {
    status.textContent = error instanceof Error ? error.message : 'The spreadsheet could not be imported.';
  } finally {
    input.value = '';
    byId('import-players').disabled = false;
  }
};
byId('game-tab').onclick = () => showSettings(false);
byId('number-draw-tab').onclick = () => showView('number-draw');
byId('number-keep-names').onchange = event => {
  activeEvent.numberKeepNames = event.target.checked;
  persist();
  renderNumberDraw();
};
byId('number-keep-colour').onchange = event => {
  activeEvent.numberKeepColour = event.target.checked;
  persist();
  renderNumberDraw();
};
byId('number-picker-photo').addEventListener('load', fitNumberPickerPhoto, true);
byId('number-first').onchange = event => {
  activeEvent.numberFirstPlayerId = event.target.value;
  persist();
  renderNumberDraw();
};
byId('number-action').onclick = () => {
  if (!requireValidLicense()) return;
  if (players.length < 2) {
    showSettings(true);
    return;
  }
  const draw = activeEvent.numberRound;
  if (!draw || draw.turn === players.length) {
    const first = players.findIndex(player => player.id === activeEvent.numberFirstPlayerId);
    if (first === -1) return;
    const nextDraw = createDraw(first);
    if (!nextDraw) {
      renderNumberDraw(blockedDrawMessage);
      return;
    }
    activeEvent.numberRound = { ...nextDraw, numbers: [] };
    persist();
  } else if (draw.revealed > draw.turn) {
    draw.turn++;
    delete activeEvent.numberFirstPlayerId;
    if (draw.turn === players.length) recordDrawHistory(draw, 'number');
    else persist();
  }
  renderNumberDraw();
  const firstCard = byId('number-cards').querySelector('button:enabled');
  (firstCard ?? byId('number-first')).focus();
};
byId('number-reveal-next').onclick = () => {
  byId('number-reveal').close();
  byId('number-action').click();
};
byId('number-reveal').addEventListener('cancel', event => {
  if (byId('number-reveal-next').disabled) event.preventDefault();
});
byId('number-reveal').addEventListener('close', () => {
  const draw = activeEvent.numberRound;
  if (!byId('number-draw').hidden && draw?.revealed > draw?.turn) byId('number-action').focus();
});
byId('number-reset').onclick = () => {
  if (!requireValidLicense()) return;
  if (activeEvent.numberRound?.revealed && !confirm(`Reset the number draw for ${activeEvent.name}?`)) return;
  delete activeEvent.numberRound;
  delete activeEvent.numberFirstPlayerId;
  persist();
  renderNumberDraw();
  byId('number-first').focus();
};
byId('settings-tab').onclick = () => showSettings(true);
byId('admin-tab').onclick = () => showAdmin();
byId('clear-history').onclick = () => {
  const history = activeEvent.history ?? [];
  if (!history.length || !confirm(`Clear all gift history for ${activeEvent.name}?`)) return;
  activeEvent.history = [];
  persist();
  renderSettings();
};
byId('close-history').onclick = () => byId('history-dialog').close();
byId('print-history').onclick = () => downloadHistoryPdf(
  byId('history-event-name').textContent,
  byId('history-dialog-title').textContent,
  Array.from(byId('history-pairings').children, item => item.textContent)
);
byId('rotate-landscape').onclick = () => requestLandscapeMode(true);
if (!document.documentElement.requestFullscreen || !screen.orientation?.lock) {
  byId('rotate-landscape').textContent = 'Rotate phone sideways';
}
byId('reset-game').onclick = () => {
  if (!requireValidLicense()) return;
  if (spinning || !round) return;
  if (round.revealed && !confirm(`Reset the draw for ${activeEvent.name}?`)) return;
  stopRevealSound();
  round = null;
  firstPlayerId = '';
  gameMessage = '';
  persist();
  renderGame();
  if (players.length >= 2) byId('first-player').focus();
};
byId('event-select').onchange = event => switchEvent(events.find(item => item.id === event.target.value));
byId('reveal-display').onchange = event => {
  activeEvent.revealDisplay = event.target.value;
  persist();
  renderGame();
};
byId('recipient-reveal-duration').onchange = event => {
  activeEvent.recipientRevealDuration = Number(event.target.value);
  persist();
};
byId('theme-select').onchange = event => {
  applyTheme(event.target.value);
  persist();
};
byId('license-form').onsubmit = event => {
  event.preventDefault();
  const keyInput = byId('license-key');
  const expiryInput = byId('license-expiry');
  keyInput.setCustomValidity('');
  expiryInput.setCustomValidity('');
  if (keyInput.value !== requiredLicenseKey) {
    keyInput.setCustomValidity('Enter the correct license key.');
    keyInput.reportValidity();
    return;
  }
  if (!expiryInput.value || licenseExpiryTime(expiryInput.value) < Date.now()) {
    expiryInput.setCustomValidity('Choose today or a future date.');
    expiryInput.reportValidity();
    return;
  }
  licenseState = { expires: expiryInput.value, activatedAt: new Date().toISOString() };
  try {
    localStorage.setItem(licenseStorageKey, JSON.stringify(licenseState));
  } catch {
    byId('license-status').textContent = 'The license could not be saved in this browser.';
    return;
  }
  keyInput.value = '';
  previousLicenseValidity = true;
  renderLicense();
  renderGame();
};
byId('license-key').oninput = event => event.target.setCustomValidity('');
byId('license-expiry').oninput = event => event.target.setCustomValidity('');
function openEventEditor(event = null) {
  editingEvent = event;
  const input = byId('event-name');
  byId('event-editor-title').textContent = event ? 'Edit event name' : 'Add event';
  input.value = event?.name ?? '';
  input.setCustomValidity('');
  byId('event-editor').showModal();
  input.focus();
}
byId('add-event').onclick = () => openEventEditor();
byId('edit-event').onclick = () => openEventEditor(activeEvent);
byId('delete-event').onclick = () => {
  if (events.length < 2) {
    alert('At least one event must remain. Add another event before deleting this one.');
    return;
  }
  const playerCount = activeEvent.players?.length ?? 0;
  const details = playerCount ? ` It contains ${playerCount} player${playerCount === 1 ? '' : 's'}.` : '';
  if (!confirm(`Delete event ${activeEvent.name}?${details} This cannot be undone.`)) return;
  const index = events.indexOf(activeEvent);
  deletedEventIds.add(activeEvent.id);
  dirtyEvents.delete(activeEvent.id);
  playingEvents.delete(activeEvent.id);
  events.splice(index, 1);
  openEvent(events[Math.min(index, events.length - 1)]);
  localRevision++;
  cacheProgress();
  scheduleCloudSave();
  renderSettings();
  renderGame();
};
byId('event-name').oninput = event => event.target.setCustomValidity('');
byId('cancel-event').onclick = () => {
  editingEvent = null;
  byId('event-editor').close();
};
byId('event-form').onsubmit = event => {
  event.preventDefault();
  const input = byId('event-name');
  const name = input.value.trim();
  if (!name || events.some(item => item !== editingEvent && item.name.toLowerCase() === name.toLowerCase())) {
    input.setCustomValidity(name ? 'Use a distinct name for each event.' : 'Enter an event name.');
    input.reportValidity();
    return;
  }
  if (editingEvent) {
    editingEvent.name = name;
    byId('event-editor').close();
    editingEvent = null;
    openEvent(activeEvent);
    persist();
    renderSettings();
    renderGame();
    return;
  }
  const added = { id: newId(), name, players: [], families: [], round: null };
  events.push(added);
  byId('event-editor').close();
  editingEvent = null;
  switchEvent(added);
  persist();
};
byId('fullscreen-tab').onclick = async () => {
  if (!requireValidLicense()) return;
  if (byId('number-draw').hidden) showSettings(false);
  showFullScreen(true);
  try {
    await document.documentElement.requestFullscreen?.();
    await screen.orientation?.lock?.('landscape');
  } catch {
    // The landscape game layout also works without native orientation control.
  }
};
byId('exit-fullscreen').onclick = byId('number-exit-fullscreen').onclick = () => {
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
needsInitialEvent = !saved;
for (const id of saved?.pending ?? []) {
  dirtyEvents.set(id, localRevision);
  playingEvents.add(id);
}
for (const id of saved?.deleted ?? []) deletedEventIds.add(id);
renderLicense();
renderGame();
if (!licenseValid()) showAdmin();
loadCloudState();

let previousLicenseValidity = licenseValid();
function refreshLicenseValidity() {
  const current = licenseValid();
  if (current === previousLicenseValidity) return;
  previousLicenseValidity = current;
  renderLicense();
  renderGame();
  if (!current) {
    if (fullScreen) showFullScreen(false);
    showAdmin();
  }
}
setInterval(refreshLicenseValidity, 30000);
document.addEventListener('visibilitychange', () => {
  if (!document.hidden) {
    refreshLicenseValidity();
    if (!spinning) loadCloudState();
  }
});
window.addEventListener('resize', () => {
  requestAnimationFrame(fitEventNames);
});
new ResizeObserver(() => {
  if (document.body.classList.contains('number-fullscreen')) requestAnimationFrame(fitEventNames);
}).observe(byId('number-cards'));
matchMedia('(orientation: landscape)').addEventListener?.('change', event => {
  if (event.matches) byId('orientation-help').textContent = 'EA Exchange Gift is designed for landscape mode on mobile devices.';
});

if (matchMedia('(display-mode: standalone)').matches || matchMedia('(display-mode: fullscreen)').matches) {
  requestLandscapeMode();
}
