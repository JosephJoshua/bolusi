// The page a store phone opens from the counter PC's QR. It stays open while the phone is paired:
// each photo or signature the counter asks for shows up here by itself, and what the phone takes
// goes back to the PC through this server. Plain HTML with one inline script, so it works in any
// phone browser without installing anything. The phone's own camera app takes the photo (a file
// input with `capture`); the page makes it as small as every photo is kept (PHOTO_ENCODING) and sends
// it by itself, one after another, while the next one is taken. What has not gone through is tried
// again until it has, also after the page was closed and opened again (it waits in the browser's
// storage). A step for several photos shows a tile for each, with what has arrived. A
// signature takes the whole screen on its side, as wide as the phone allows. A clip is recorded in
// the page itself (camera and microphone through the browser), so it keeps to the step's time
// limit and the same 720p as the PC's webcam, then plays back to send or record again.
import { PHOTO_ENCODING, VIDEO_RECORDING, type HandoffPageLabels } from '@bolusi/schemas';

import { HANDOFF_IDLE_MS } from './relay.js';

const escapeHtml = (text: string): string =>
  text.replace(/[&<>"']/g, (c) => `&#${String(c.charCodeAt(0))};`);

/** JSON that is safe inside a <script>: nothing in it can close the tag. */
const scriptJson = (value: unknown): string => JSON.stringify(value).replace(/</g, '\\u003c');

const STYLE = `
*{box-sizing:border-box}
html,body{margin:0;background:#f4f5f7;color:#16181d;font:16px/1.45 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif}
main{max-width:560px;margin:0 auto;padding:20px 16px 32px;display:flex;flex-direction:column;gap:16px}
main:has(#photo:not([hidden])){min-height:100vh;min-height:100dvh}
#photo{flex:1}
#take{position:sticky;bottom:16px;flex:0 0 auto;order:1;margin-top:auto}
h1{font-size:22px;line-height:1.25;margin:0}
p{margin:0}
.muted{color:#5b6170}
.frame{background:#fff;border:1px solid #d9dce3;border-radius:10px;overflow:hidden}
#shot canvas{height:auto}
#shots{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:8px;margin:0;padding:0;list-style:none}
#shots li{display:flex;min-width:0}
button.tile{min-width:0;min-height:0;flex-direction:column;justify-content:flex-start;gap:6px;padding:4px 4px 8px;font-size:14px;overflow-wrap:break-word}
button.tile.now{border-color:#1d4ed8;box-shadow:0 0 0 1px #1d4ed8}
.pic{position:relative;display:flex;align-items:center;justify-content:center;width:100%;aspect-ratio:4/3;border-radius:6px;overflow:hidden;background:#eceef2;color:#5b6170;font-size:20px}
.pic canvas{position:absolute;inset:0;object-fit:cover;touch-action:auto}
.mark{position:absolute;right:4px;bottom:4px;display:flex;align-items:center;justify-content:center;width:26px;height:26px;border-radius:50%;background:#fff}
.mark svg{width:18px;height:18px}
section:not(.late) .busy svg{animation:spin 1s linear infinite}
@keyframes spin{to{transform:rotate(360deg)}}
@media (prefers-reduced-motion:reduce){section:not(.late) .busy svg{animation:none}}
.sent .mark{background:#14632f;color:#fff}
.busy .mark{color:#1d4ed8}
.late .busy .mark{background:#fef3d6;color:#7a4b00}
.frame video{display:block;width:100%;aspect-ratio:16/9;object-fit:cover;background:#16181d}
.clock{display:flex;align-items:center;gap:8px;font-variant-numeric:tabular-nums;font-weight:600}
.dot{width:10px;height:10px;border-radius:50%;background:#c81e1e}
canvas{display:block;width:100%;height:100%;touch-action:none;background:#fff}
.row{display:flex;flex-direction:column;gap:12px}
#clip-send{order:-1}
section{display:flex;flex-direction:column;gap:16px}
header{display:flex;flex-direction:column;gap:4px}
button,label.button{flex:1 0 auto;display:flex;align-items:center;justify-content:center;min-height:52px;padding:0 16px;border-radius:10px;border:1px solid #c9ccd4;background:#fff;color:#16181d;font-family:inherit;font-size:17px;font-weight:600;line-height:1.2;cursor:pointer;text-align:center}
button.primary,label.primary{background:#1d4ed8;border-color:#1d4ed8;color:#fff}
button:disabled,label.button:has(input:disabled){opacity:.5}
input[type=file]{position:absolute;width:1px;height:1px;opacity:0}
.note{padding:12px 14px;border-radius:10px;font-weight:600}
.ok{background:#e7f6ec;color:#14632f}
.ok::before{content:'\\2713\\00a0'}
.bad{background:#fdecec;color:#9b1c1c}
.note.late{background:#fef3d6;color:#7a4b00}
.center{min-height:50vh;display:flex;align-items:center;justify-content:center;text-align:center}
[hidden]{display:none!important}
body.sign main{max-width:none;height:100vh;height:100dvh;padding:10px 14px;gap:8px}
body.sign h1{font-size:18px}
#sign{flex:1;min-height:0;display:flex;gap:12px}
#sign .frame{flex:1;min-width:0;display:flex;align-items:center;justify-content:center;border:0;background:none}
#pad-box{width:min(100%,calc((100vh - 64px)*2));width:min(100%,calc((100dvh - 64px)*2));aspect-ratio:2/1;border:1px solid #d9dce3;border-radius:10px;overflow:hidden;background:#fff}
#sign .side{width:190px;display:flex;flex-direction:column;justify-content:center;gap:12px}
#sign .side button{flex:0 0 auto}
#rotate{flex:1;display:none;flex-direction:column;align-items:center;justify-content:center;gap:16px;text-align:center}
#rotate svg{width:72px;height:72px}
#rotate button{flex:0 0 auto;padding:0 24px}
#sign-view{display:contents}
@media (orientation:portrait){body.sign #sign{display:none}body.sign #rotate{display:flex}}
`;

const SCRIPT = `
const L = JSON.parse(document.getElementById('labels').textContent);
const PAD = { width: Number(document.body.dataset.w), height: Number(document.body.dataset.h) };
const MAX_STROKES = Number(document.body.dataset.strokes);
const MAX_POINTS = Number(document.body.dataset.points);
const ENCODING = JSON.parse(document.getElementById('encoding').textContent);
const BASE = location.pathname;
const POLL_TIMEOUT = 40000;
const SEND_TIMEOUT = 120000;
const IDLE = Number(document.body.dataset.idle);
const $ = (id) => document.getElementById(id);
const note = $('note');
const show = (text, ok) => { note.textContent = text; note.className = 'note ' + (ok ? 'ok' : 'bad'); note.hidden = false; };
// Waits, but no longer than until the phone is back: its screen on again, or its internet.
let wakers = [];
const nap = (ms) => new Promise((resolve) => { wakers.push(resolve); setTimeout(resolve, ms); });
const wake = () => { const all = wakers; wakers = []; for (const go of all) go(); };
const timed = async (ms, url, init) => {
  const stop = new AbortController();
  const timer = setTimeout(() => stop.abort(), ms);
  try { return await fetch(url, { ...init, signal: stop.signal }); } finally { clearTimeout(timer); }
};

let version = -1;
let ask = null;
// The steps whose last send went through, which a late answer may still name.
const finished = new Set();
let ended = false;
// What is taken and has not gone through, and the steps whose photo is still being made smaller.
let outbox = [];
let preparing = [];

function view(name) {
  for (const id of ['waiting', 'photo', 'clip', 'sign-view']) $(id).hidden = id !== name;
  if (name !== 'clip') stopCamera();
  document.body.classList.toggle('sign', name === 'sign-view');
  $('waiting-text').textContent = outbox.length && !ended ? L.sending : finished.size ? L.onPc || L.waiting : L.waiting;
}

function end(text) {
  ended = true;
  for (const item of outbox) drop(item);
  view('waiting');
  $('waiting-text').textContent = text;
  note.hidden = true;
}

function setAsk(next) {
  if (next === null) {
    // What is still going out says itself whether it arrived.
    if (ask !== null && !finished.has(ask.seq) && !goingOut(ask.seq)) show(L.withdrawn, false);
    ask = null;
    view('waiting');
    return;
  }
  if (ask !== null && ask.seq === next.seq) return;
  // A poll that left before the last send landed still names that step: it is done, so wait on.
  if (finished.has(next.seq)) return;
  ask = next;
  // "Sent" stays up over the next step, so the person sees the last one went through.
  if (!note.classList.contains('ok')) note.hidden = true;
  if (next.kind === 'photo') {
    drawPhotos();
    view('photo');
  } else if (next.kind === 'video') {
    $('clip-title').textContent = next.title;
    $('clip-hint').textContent = next.hint || '';
    view('clip');
    openCamera();
  } else {
    note.hidden = true;
    $('sign-title').textContent = next.title;
    resetPad();
    view('sign-view');
  }
}

let polling = null;
async function poll() {
  let fails = 0;
  while (!ended) {
    const round = polling = new AbortController();
    const timer = setTimeout(() => round.abort(), POLL_TIMEOUT);
    try {
      const res = await fetch(BASE + '/next?v=' + version, { signal: round.signal });
      if (res.status === 410) { end(L.expired); return; }
      if (!res.ok) throw new Error(String(res.status));
      const body = await res.json();
      if (fails >= 3) note.hidden = true;
      // The line is back: what waits goes now.
      if (fails > 0) wake();
      fails = 0;
      version = body.v;
      setAsk(body.ask);
    } catch {
      // Cut short because the phone is back from its camera: ask again at once.
      if (round.back) continue;
      fails += 1;
      if (fails === 3) { if (outbox.length) late(); else show(L.failed, false); }
      await nap(3000);
    } finally { clearTimeout(timer); }
  }
}
// A phone stops the page's line while its camera is open, without saying so.
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState !== 'visible') return;
  if (polling) { polling.back = true; polling.abort(); }
  wake();
});
addEventListener('online', wake);

// One send at a time over a slow line, whatever it is.
let line = Promise.resolve();
const inLine = (work) => {
  const turn = line.then(work, work);
  line = turn.catch(() => {});
  return turn;
};

async function send(button, body, type) {
  if (ask === null) return;
  const seq = ask.seq;
  button.disabled = true;
  button.textContent = L.sending;
  // A new take while the last one uploads would be dropped when that one lands.
  $('rec-retake').disabled = true;
  note.hidden = true;
  try {
    const res = await inLine(() => fetch(BASE + '/send?seq=' + seq, { method: 'POST', headers: { 'Content-Type': type }, body }));
    if (res.ok) {
      finished.add(seq);
      if (ask !== null && ask.seq === seq) { ask = null; view('waiting'); }
      show(L.sent, true);
    } else if (res.status === 410) {
      end(L.expired);
    } else if (res.status === 409) {
      show(L.withdrawn, false);
    } else {
      show(L.failed, false);
    }
  } catch { show(L.failed, false); }
  button.disabled = false;
  button.textContent = L.send;
  $('rec-retake').disabled = false;
}

// ── what waits to go out ──
// Photos also wait in the browser's storage, so closing the page loses none.
const goingOut = (seq) => outbox.some((item) => item.seq === seq) || preparing.includes(seq);
const storage = new Promise((resolve) => {
  try {
    const opening = indexedDB.open('bolusi-handoff', 1);
    opening.onupgradeneeded = () => opening.result.createObjectStore('outbox', { keyPath: 'id' });
    opening.onsuccess = () => resolve(opening.result);
    opening.onerror = opening.onblocked = () => resolve(null);
  } catch { resolve(null); }
});
// Runs one change on the store; a browser without storage keeps the photos in the page alone.
const stored = async (use) => {
  const db = await storage;
  if (!db) return null;
  return new Promise((resolve) => {
    try {
      const change = db.transaction('outbox', 'readwrite');
      const request = use(change.objectStore('outbox'));
      change.oncomplete = () => resolve(request.result);
      change.onerror = change.onabort = () => resolve(null);
    } catch { resolve(null); }
  });
};
async function restore() {
  const all = (await stored((store) => store.getAll())) || [];
  const mine = all.filter((item) => item.page === BASE).sort((a, b) => a.at - b.at).map((item) => ({ ...item, going: false }));
  // Another pairing may still be open in another tab; past this long without a step it is not.
  for (const item of all) if (item.page !== BASE && Date.now() - item.at > IDLE) stored((store) => store.delete(item.id));
  outbox = mine.concat(outbox);
  if (outbox.length) pump();
  if (ask === null && !ended) view('waiting');
}
const randomId = () => Array.from(crypto.getRandomValues(new Uint8Array(12)), (b) => b.toString(16).padStart(2, '0')).join('');
function queue(item) {
  if (ended) return;
  // A newer take of the same photo goes instead of the one still waiting.
  const older = outbox.filter((one) => one.shot && one.shot === item.shot && one.seq === item.seq && !one.going);
  for (const one of older) drop(one);
  const next = { ...item, id: randomId(), page: BASE, at: Date.now() };
  outbox.push(next);
  if (next.type === 'image/jpeg') stored((store) => store.put(next));
  pump();
}
function drop(item) {
  outbox = outbox.filter((one) => one !== item);
  stored((store) => store.delete(item.id));
}
// Nothing is lost: it only goes out later than hoped.
let stuck = false;
const late = () => { show(L.retrying || L.failed, false); note.className = 'note late'; if (!stuck) { stuck = true; drawPhotos(); } };
let pumping = false;
async function pump() {
  if (pumping) return;
  pumping = true;
  let fails = 0;
  while (outbox.length && !ended) {
    // The counter waits on a step of one photo or a signature; those of a series go around it. A
    // photo taken again goes before the others, as the last of those ends the step.
    const item = outbox.find((one) => !one.shot) || outbox.find((one) => one.again) || outbox[0];
    item.going = true;
    let status = 0;
    try {
      const shot = item.shot ? '&shot=' + encodeURIComponent(item.shot) : '';
      const url = BASE + '/send?seq=' + item.seq + '&id=' + item.id + shot;
      const init = { method: 'POST', headers: { 'Content-Type': item.type }, body: item.body };
      status = (await inLine(() => timed(SEND_TIMEOUT, url, init))).status;
    } catch {}
    item.going = false;
    if (status === 410) { end(L.expired); break; }
    if (status === 0 || status === 429 || status >= 500) {
      fails += 1;
      if (fails >= 2) late();
      await nap(Math.min(1000 * 2 ** (fails - 1), 15000));
      continue;
    }
    if (fails >= 2) note.hidden = true;
    stuck = false;
    fails = 0;
    drop(item);
    landed(item, status);
  }
  pumping = false;
}
function landed(item, status) {
  const ok = status >= 200 && status < 300;
  const mine = ask !== null && ask.seq === item.seq;
  const step = steps.get(item.seq);
  const shot = step && step.find((one) => one.id === item.shot);
  // A newer take of the same photo is on its way: that one decides.
  if (shot && !outbox.some((one) => one.seq === item.seq && one.shot === item.shot)) shot.state = ok ? 'sent' : '';
  if (ok && (!item.shot || (step && step.every((one) => one.state === 'sent')))) {
    finished.add(item.seq);
    if (mine) ask = null;
    if (ask === null) view('waiting');
    show(L.sent, true);
  } else if (!ok) {
    show(status !== 409 ? L.unreadable : item.again ? L.tooLate || L.withdrawn : L.withdrawn, false);
    if (shot && step) step.at = step.indexOf(shot);
    if (ask === null) view('waiting');
  }
  if (!mine) return;
  if (item.shot === undefined && item.type !== 'image/jpeg') signReady();
  else if (ask !== null) drawPhotos();
}

// ── photo ──
// Each photo step's shots (one without an id for a step of one photo), with what became of each.
const steps = new Map();
function photoStep() {
  const known = steps.get(ask.seq);
  if (known) return known;
  const done = ask.done || [];
  const step = (ask.shots || [{ title: ask.title }]).map(({ id, title }) => ({ id, title, pic: null, state: done.includes(id) ? 'sent' : '' }));
  for (const shot of step) {
    const waiting = outbox.find((one) => one.seq === ask.seq && one.shot === shot.id);
    if (!waiting) continue;
    shot.state = 'busy';
    decode(waiting.body).then((bitmap) => { if (!shot.pic) { shot.pic = drawn(bitmap, 320); drawPhotos(); } }).catch(() => {});
  }
  step.at = Math.max(0, step.findIndex((shot) => shot.state === ''));
  steps.set(ask.seq, step);
  return step;
}
const MARK = {
  busy: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" aria-hidden="true"><path d="M21 12a9 9 0 1 1-6.2-8.6"/></svg>',
  late: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 6v6l4 2"/></svg>',
  sent: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 13l4 4L19 7"/></svg>',
};
function drawPhotos() {
  if (ask === null || ask.kind !== 'photo') return;
  const step = photoStep();
  const now = step[step.at];
  const all = step.every((shot) => shot.state !== '');
  const series = step.length > 1;
  const count = step.filter((shot) => shot.state !== '').length;
  $('photo').classList.toggle('late', stuck);
  $('photo-title').textContent = all && series ? L.allTaken || L.sending : now.title;
  $('photo-hint').textContent = !all ? $('photo-hint').dataset.hint : series ? L.keepOpen || '' : now.pic ? L.sending : L.preparing || L.sending;
  $('photo-count').textContent = count + ' / ' + step.length;
  // The marks say from here on which have gone.
  $('photo-count').hidden = !series || all;
  $('take').hidden = all;
  $('shot').hidden = series || !now.pic;
  if (!series && now.pic) $('shot').replaceChildren(now.pic);
  $('shots').hidden = !series;
  if (!series) return;
  $('shots').replaceChildren(...step.map((shot, at) => {
    const tile = document.createElement('button');
    tile.type = 'button';
    tile.className = 'tile ' + shot.state + (at === step.at && !all ? ' now' : '');
    tile.dataset.shot = shot.id;
    const pic = document.createElement('span');
    pic.className = 'pic';
    if (shot.pic) pic.append(shot.pic);
    else pic.textContent = String(at + 1);
    if (shot.state) {
      const mark = document.createElement('span');
      mark.className = 'mark';
      mark.innerHTML = MARK[stuck && shot.state === 'busy' ? 'late' : shot.state];
      pic.append(mark);
    }
    const name = document.createElement('span');
    name.textContent = shot.title;
    tile.append(pic, name);
    tile.setAttribute('aria-label', shot.title + (shot.state === '' ? '' : ', ' + (shot.state === 'sent' ? L.sent : L.sending)));
    tile.addEventListener('click', () => { step.at = at; drawPhotos(); $('file').click(); });
    const row = document.createElement('li');
    row.append(tile);
    return row;
  }));
}
const decode = async (file) => {
  try { return await createImageBitmap(file, { imageOrientation: 'from-image' }); } catch {}
  // Older phone browsers lack createImageBitmap; an <img> reads the file there.
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    return { width: img.naturalWidth, height: img.naturalHeight, img };
  } finally { setTimeout(() => URL.revokeObjectURL(url), 0); }
};
function drawn(bitmap, edge) {
  const scale = Math.min(1, edge / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(bitmap.width * scale));
  canvas.height = Math.max(1, Math.round(bitmap.height * scale));
  canvas.getContext('2d').drawImage(bitmap.img || bitmap, 0, 0, canvas.width, canvas.height);
  return canvas;
}
// As small as every photo is kept, so the computer stores it as it comes.
async function encoded(bitmap) {
  let jpeg = null;
  for (const pass of ENCODING.passes) {
    const canvas = drawn(bitmap, pass.maxLongEdge);
    jpeg = await new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', pass.qualityPercent / 100));
    if (!jpeg) throw new Error('encode');
    if (jpeg.size <= ENCODING.budgetBytes) break;
  }
  return jpeg;
}
// Shrinking a big photo takes a while on a slow phone: one at a time, while the next is taken.
let shrinking = Promise.resolve();
// What the camera was opened for: the computer may have moved on by the time it gives a photo, and
// the photo stays with the step and the side it was taken for.
let opened = null;
const opening = () => {
  if (ask === null || ask.kind !== 'photo') return null;
  const step = photoStep();
  return { seq: ask.seq, step, shot: step[step.at] };
};
$('file').addEventListener('click', () => { opened = opening(); });
$('file').addEventListener('change', () => {
  const input = $('file');
  const file = input.files && input.files[0];
  input.value = '';
  const taken = opened || opening();
  opened = null;
  if (!file || taken === null || ended) return;
  note.hidden = true;
  const { seq, step, shot } = taken;
  const again = shot.again = shot.again || shot.state === 'sent';
  shot.state = 'busy';
  shot.pic = null;
  const take = shot.take = {};
  const here = step.indexOf(shot);
  const after = step.slice(here + 1).concat(step.slice(0, here + 1));
  const next = after.find((one) => one.state === '');
  if (next) step.at = step.indexOf(next);
  preparing.push(seq);
  drawPhotos();
  shrinking = shrinking.then(async () => {
    try {
      const bitmap = await decode(file);
      const jpeg = await encoded(bitmap);
      // Taken again meanwhile: the newer one goes.
      if (shot.take !== take) return;
      shot.pic = drawn(bitmap, step.length > 1 ? 320 : 1000);
      if (bitmap.close) bitmap.close();
      queue({ seq, shot: shot.id, again, type: 'image/jpeg', body: jpeg });
    } catch {
      if (shot.take !== take) return;
      shot.state = '';
      step.at = step.indexOf(shot);
      show(L.unreadable, false);
    } finally {
      preparing.splice(preparing.indexOf(seq), 1);
      drawPhotos();
    }
  });
});

// ── signature ──
const pad = $('pad');
const ctx = pad.getContext('2d');
let strokes = [];
let points = 0;
let drawing = null;
function resetPad() {
  strokes = [];
  points = 0;
  ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, PAD.width, PAD.height);
  ctx.lineWidth = 4; ctx.lineCap = 'round'; ctx.lineJoin = 'round'; ctx.strokeStyle = '#111';
  $('sign-send').disabled = true; $('clear').disabled = true;
  $('sign-send').textContent = L.send;
}
function signReady() {
  const going = ask !== null && goingOut(ask.seq);
  $('sign-send').disabled = going || !strokes.length;
  $('clear').disabled = going || !strokes.length;
  $('sign-send').textContent = going ? L.sending : L.send;
}
const at = (e) => {
  const box = pad.getBoundingClientRect();
  // A tenth of a pad point is finer than the pen, and a third of the size to send.
  const round = (value) => Math.round(value * 10) / 10;
  return { x: round((e.clientX - box.left) / box.width * PAD.width), y: round((e.clientY - box.top) / box.height * PAD.height) };
};
pad.addEventListener('pointerdown', (e) => {
  // The PC takes at most this much; past it the pad stops drawing.
  if (ask === null || goingOut(ask.seq) || strokes.length >= MAX_STROKES || points >= MAX_POINTS) return;
  pad.setPointerCapture(e.pointerId);
  drawing = e.pointerId;
  points += 1;
  const p = at(e);
  strokes.push([p]);
  ctx.beginPath(); ctx.moveTo(p.x, p.y); ctx.lineTo(p.x + 0.1, p.y + 0.1); ctx.stroke();
  $('sign-send').disabled = false; $('clear').disabled = false;
});
pad.addEventListener('pointermove', (e) => {
  if (drawing !== e.pointerId || points >= MAX_POINTS) return;
  points += 1;
  const p = at(e);
  strokes[strokes.length - 1].push(p);
  ctx.lineTo(p.x, p.y); ctx.stroke();
});
const up = (e) => { if (drawing === e.pointerId) drawing = null; };
pad.addEventListener('pointerup', up);
pad.addEventListener('pointercancel', up);
$('clear').addEventListener('click', resetPad);
$('sign-send').addEventListener('click', () => {
  if (!strokes.length || ask === null || goingOut(ask.seq)) return;
  note.hidden = true;
  queue({ seq: ask.seq, type: 'application/json', body: JSON.stringify({ strokes }) });
  signReady();
});
// Where the browser allows it (Android), turn the screen for the customer; elsewhere they turn the phone.
$('rotate-now').addEventListener('click', async () => {
  try {
    await document.documentElement.requestFullscreen();
    await screen.orientation.lock('landscape');
  } catch {}
});

// ── video ──
const REC = JSON.parse(document.getElementById('recording').textContent);
const MAX_BYTES = Number(document.body.dataset.videoBytes);
let stream = null;
let recorder = null;
let clip = null;
let clipUrl = null;
let tick = null;
const live = $('live');
const clipTime = (ms) => { const s = Math.max(0, Math.floor(ms / 1000)); return Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0'); };
function stopCamera() {
  if (recorder && recorder.state !== 'inactive') { recorder.onstop = null; recorder.stop(); }
  recorder = null;
  clearInterval(tick);
  if (stream) for (const track of stream.getTracks()) track.stop();
  stream = null;
  if (live) { live.srcObject = null; live.removeAttribute('src'); }
  if (clipUrl) URL.revokeObjectURL(clipUrl);
  clip = null; clipUrl = null;
}
function clipButtons(state) {
  // ready: start; recording: stop; review: send + retake; off: retry only.
  $('rec-start').hidden = state !== 'ready';
  $('rec-stop').hidden = state !== 'recording';
  $('clip-send').hidden = state !== 'review';
  $('rec-retake').hidden = state !== 'review';
  $('rec-retry').hidden = state !== 'off';
  // The player shows a take's own length; the clock is only for recording.
  $('clock').hidden = state !== 'recording';
}
async function openCamera() {
  stopCamera();
  note.hidden = true;
  $('clip-frame').hidden = false;
  if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia || typeof MediaRecorder === 'undefined') {
    $('clip-frame').hidden = true;
    clipButtons('none');
    show(L.videoUnsupported, false);
    return;
  }
  clipButtons('none');
  const asked = ask;
  try {
    const got = await navigator.mediaDevices.getUserMedia({
      video: { facingMode: 'environment', width: { ideal: REC.width }, height: { ideal: REC.height } },
      audio: true,
    });
    if (ask !== asked || $('clip').hidden) { for (const track of got.getTracks()) track.stop(); return; }
    stream = got;
    live.muted = true;
    live.controls = false;
    live.srcObject = stream;
    await live.play().catch(() => {});
    clipButtons('ready');
  } catch (error) {
    if (ask !== asked) return;
    $('clip-frame').hidden = true;
    clipButtons('off');
    show(error && error.name === 'NotAllowedError' ? L.videoDenied : L.videoFailed, false);
  }
}
function startRecording() {
  if (!stream || !ask) return;
  const limit = ask.maxMs || 60000;
  const option = REC.types.find((o) => MediaRecorder.isTypeSupported(o.type)) || REC.types[REC.types.length - 1];
  const chunks = [];
  try {
    recorder = new MediaRecorder(stream, { mimeType: option.type, videoBitsPerSecond: REC.videoBitsPerSecond, audioBitsPerSecond: REC.audioBitsPerSecond });
  } catch {
    try { recorder = new MediaRecorder(stream); } catch { show(L.videoUnsupported, false); return; }
  }
  const type = (recorder.mimeType || option.type).split(';')[0];
  const started = Date.now();
  recorder.ondataavailable = (e) => { if (e.data && e.data.size) chunks.push(e.data); };
  recorder.onstop = () => {
    clearInterval(tick);
    clip = new Blob(chunks, { type });
    recorder = null;
    for (const track of stream.getTracks()) track.stop();
    stream = null;
    live.srcObject = null;
    clipUrl = URL.createObjectURL(clip);
    live.src = clipUrl;
    live.muted = false;
    live.controls = true;
    clipButtons('review');
    if (clip.size > MAX_BYTES) { $('clip-send').hidden = true; show(L.videoTooLarge, false); }
  };
  recorder.start(1000);
  note.hidden = true;
  const update = () => {
    const elapsed = Date.now() - started;
    $('clock-text').textContent = clipTime(elapsed) + ' / ' + clipTime(limit);
    if (elapsed >= limit && recorder && recorder.state === 'recording') recorder.stop();
  };
  update();
  tick = setInterval(update, 250);
  clipButtons('recording');
}
$('rec-start').addEventListener('click', startRecording);
$('rec-stop').addEventListener('click', () => { if (recorder && recorder.state === 'recording') recorder.stop(); });
$('rec-retake').addEventListener('click', openCamera);
$('rec-retry').addEventListener('click', openCamera);
$('clip-send').addEventListener('click', () => { if (clip) send($('clip-send'), clip, clip.type); });

resetPad();
view('waiting');
// Storage that never answers must not hold up the steps.
Promise.race([restore(), nap(1500)]).then(poll);
`;

const PHONE_SIDEWAYS = `<svg viewBox="0 0 24 24" fill="none" stroke="#5b6170" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="7" width="18" height="10" rx="2"/><path d="M18 11v2"/><path d="M8 3a6 6 0 0 1 8 0"/><path d="M15 2l1 1-1.2 1"/></svg>`;

const HEAD = `<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<meta name="robots" content="noindex">
<title>Bolusi</title>`;

/** What the page's address shows once its code is over, taken by another phone, or wrong. */
export function handoffGonePage(message: string, nonce: string): string {
  return `<!doctype html>
<html>
<head>
${HEAD}
<style nonce="${nonce}">${STYLE}</style>
</head>
<body>
<main><div class="center"><p>${escapeHtml(message)}</p></div></main>
</body>
</html>`;
}

export function handoffPage(
  labels: HandoffPageLabels,
  nonce: string,
  pad: { readonly width: number; readonly height: number },
  limits: { readonly strokes: number; readonly points: number; readonly videoBytes: number },
): string {
  const text = (key: keyof HandoffPageLabels): string => escapeHtml(labels[key] ?? '');
  return `<!doctype html>
<html>
<head>
${HEAD}
<style nonce="${nonce}">${STYLE}</style>
</head>
<body data-w="${String(pad.width)}" data-h="${String(pad.height)}" data-strokes="${String(limits.strokes)}" data-points="${String(limits.points)}" data-video-bytes="${String(limits.videoBytes)}" data-idle="${String(HANDOFF_IDLE_MS)}">
<main>
<p class="note" id="note" role="status" hidden></p>
<div id="waiting" class="center"><p class="muted" id="waiting-text">${text('waiting')}</p></div>
<section id="photo" hidden>
<header><p class="muted" id="photo-count" hidden></p><h1 id="photo-title"></h1><p class="muted" id="photo-hint" data-hint="${text('photoHint')}"></p></header>
<div class="frame" id="shot" hidden></div>
<label class="button primary" id="take"><input type="file" id="file" accept="image/*" capture="environment"><span id="take-label">${text('take')}</span></label>
<ul id="shots" hidden></ul>
</section>
<section id="clip" hidden>
<header><h1 id="clip-title"></h1><p class="muted" id="clip-hint"></p></header>
<div class="frame" id="clip-frame"><video id="live" playsinline autoplay muted></video></div>
<p class="clock" id="clock" hidden><span class="dot" id="rec-dot"></span><span id="clock-text"></span></p>
<div class="row">
<button type="button" class="primary" id="rec-start" hidden>${text('videoStart')}</button>
<button type="button" class="primary" id="rec-stop" hidden>${text('videoStop')}</button>
<button type="button" class="primary" id="clip-send" hidden>${text('send')}</button>
<button type="button" id="rec-retake" hidden>${text('videoRetake')}</button>
<button type="button" id="rec-retry" hidden>${text('retry')}</button>
</div>
</section>
<section id="sign-view" hidden>
<h1 id="sign-title"></h1>
<div id="sign">
<div class="frame"><div id="pad-box"><canvas id="pad" width="${String(pad.width)}" height="${String(pad.height)}"></canvas></div></div>
<div class="side">
<button type="button" class="primary" id="sign-send">${text('send')}</button>
<button type="button" id="clear">${text('clear')}</button>
</div>
</div>
<div id="rotate">${PHONE_SIDEWAYS}<p>${text('rotate')}</p><p class="muted">${text('signatureHint')}</p><button type="button" id="rotate-now">${text('rotateNow')}</button></div>
</section>
</main>
<script type="application/json" id="labels" nonce="${nonce}">${scriptJson(labels)}</script>
<script type="application/json" id="encoding" nonce="${nonce}">${scriptJson(PHOTO_ENCODING)}</script>
<script type="application/json" id="recording" nonce="${nonce}">${scriptJson(VIDEO_RECORDING)}</script>
<script nonce="${nonce}">${SCRIPT}</script>
</body>
</html>`;
}
