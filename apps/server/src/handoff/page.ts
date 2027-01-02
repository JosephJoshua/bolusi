// The page a store phone opens from the counter PC's QR. It stays open while the phone is paired:
// each photo or signature the counter asks for shows up here by itself, and what the phone takes
// goes back to the PC through this server. Plain HTML with one inline script, so it works in any
// phone browser without installing anything. The phone's own camera app takes the photo (a file
// input with `capture`); the page scales it down to the phone pipeline's 1600 px before sending. A
// signature takes the whole screen on its side, as wide as the phone allows. A clip is recorded in
// the page itself (camera and microphone through the browser), so it keeps to the step's time
// limit and the same 720p as the PC's webcam, then plays back to send or record again.
import { VIDEO_RECORDING, type HandoffPageLabels } from '@bolusi/schemas';

const escapeHtml = (text: string): string =>
  text.replace(/[&<>"']/g, (c) => `&#${String(c.charCodeAt(0))};`);

/** JSON that is safe inside a <script>: nothing in it can close the tag. */
const scriptJson = (value: unknown): string => JSON.stringify(value).replace(/</g, '\\u003c');

const STYLE = `
*{box-sizing:border-box}
html{color-scheme:only light}
html,body{margin:0;background:#f4f5f7;color:#16181d;font:16px/1.45 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif}
main{max-width:560px;margin:0 auto;padding:20px 16px 32px;display:flex;flex-direction:column;gap:16px}
h1{font-size:22px;line-height:1.25;margin:0}
p{margin:0}
.muted{color:#5b6170}
.frame{background:#fff;border:1px solid #d9dce3;border-radius:10px;overflow:hidden}
.frame img{display:block;width:100%;height:auto;max-height:55vh;object-fit:contain}
.frame video{display:block;width:100%;aspect-ratio:16/9;object-fit:cover;background:#16181d}
.clock{display:flex;align-items:center;gap:8px;font-variant-numeric:tabular-nums;font-weight:600}
.dot{width:10px;height:10px;border-radius:50%;background:#c81e1e}
canvas{display:block;width:100%;height:100%;touch-action:none;background:#fff}
.row{display:flex;flex-direction:column;gap:12px}
#photo-send,#clip-send{order:-1}
section{display:flex;flex-direction:column;gap:16px}
header{display:flex;flex-direction:column;gap:4px}
button,label.button{flex:1;display:flex;align-items:center;justify-content:center;min-height:52px;padding:0 16px;border-radius:10px;border:1px solid #c9ccd4;background:#fff;color:#16181d;font-family:inherit;font-size:17px;font-weight:600;line-height:1.2;cursor:pointer;text-align:center}
button.primary,label.primary{background:#1d4ed8;border-color:#1d4ed8;color:#fff}
button:disabled,label.button:has(input:disabled){opacity:.5}
input[type=file]{position:absolute;width:1px;height:1px;opacity:0}
.note{padding:12px 14px;border-radius:10px;font-weight:600}
.ok{background:#e7f6ec;color:#14632f}
.bad{background:#fdecec;color:#9b1c1c}
.center{min-height:60vh;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:16px;text-align:center;font-size:18px;text-wrap:balance}
.center svg{width:64px;height:64px}
[hidden]{display:none!important}
body.sign main{max-width:none;height:100vh;height:100dvh;padding:10px 14px;gap:8px}
body.sign h1{font-size:18px}
/* What went wrong takes the title's line, so the pad keeps its whole height. */
body.sign .note{padding:2px 12px}
@media (orientation:landscape){body.sign .note:not([hidden])~#sign-view h1{display:none}}
#sign{flex:1;min-height:0;display:flex;gap:12px}
#sign .frame{flex:1;min-width:0;display:flex;align-items:center;justify-content:center;border:0;background:none}
#pad-box{width:min(100%,calc((100vh - 64px)*2));width:min(100%,calc((100dvh - 64px)*2));aspect-ratio:2/1;border:1px solid #d9dce3;border-radius:10px;overflow:hidden;background:#fff}
#sign .side{width:190px;display:flex;flex-direction:column;justify-content:center;gap:12px}
#sign .side button{flex:0 0 auto}
#rotate{flex:1;display:none;flex-direction:column;align-items:center;justify-content:center;gap:16px;text-align:center}
#rotate svg{width:72px;height:72px}
#rotate button{flex:0 0 auto;padding:0 24px}
#rotate .lead{font-size:18px;font-weight:600}
#sign-view{display:contents}
@media (orientation:portrait){body.sign #sign{display:none}body.sign #rotate{display:flex}}
`;

const SCRIPT = `
const L = JSON.parse(document.getElementById('labels').textContent);
const PAD = { width: Number(document.body.dataset.w), height: Number(document.body.dataset.h) };
const MAX_STROKES = Number(document.body.dataset.strokes);
const MAX_POINTS = Number(document.body.dataset.points);
const BASE = location.pathname;
const $ = (id) => document.getElementById(id);
const note = $('note');
const show = (text, ok) => { note.textContent = text; note.className = 'note ' + (ok ? 'ok' : 'bad'); note.hidden = false; };
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

let version = -1;
let ask = null;
let sentSeq = 0;
let ended = false;

function view(name) {
  for (const id of ['waiting', 'photo', 'clip', 'sign-view']) $(id).hidden = id !== name;
  if (name !== 'clip') stopCamera();
  document.body.classList.toggle('sign', name === 'sign-view');
}

function end(text) {
  ended = true;
  view('waiting');
  $('waiting-text').textContent = text;
  $('linked').toggleAttribute('hidden', true);
  $('over').toggleAttribute('hidden', false);
  note.hidden = true;
}

function setAsk(next) {
  if (next === null) {
    if (ask !== null && ask.seq !== sentSeq) show(L.withdrawn, false);
    ask = null;
    view('waiting');
    return;
  }
  if (ask !== null && ask.seq === next.seq) return;
  // A poll that left before the last send landed still names that step: it is done, so wait on.
  if (next.seq === sentSeq) return;
  ask = next;
  // "Sent" stays up over the next step, so the person sees the last one went through.
  if (!note.classList.contains('ok')) note.hidden = true;
  if (next.kind === 'photo') {
    $('photo-title').textContent = next.title;
    resetPhoto();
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

async function poll() {
  let fails = 0;
  while (!ended) {
    try {
      const res = await fetch(BASE + '/next?v=' + version);
      if (res.status === 410) { end(L.expired); return; }
      if (!res.ok) throw new Error(String(res.status));
      const body = await res.json();
      if (fails >= 3) note.hidden = true;
      fails = 0;
      version = body.v;
      setAsk(body.ask);
    } catch {
      fails += 1;
      if (fails === 3) show(L.failed, false);
      await sleep(3000);
    }
  }
}

async function send(button, body, type) {
  if (ask === null) return;
  const seq = ask.seq;
  button.disabled = true;
  button.textContent = L.sending;
  // A new take while the last one uploads would be dropped when that one lands.
  $('rec-retake').disabled = true;
  note.hidden = true;
  try {
    const res = await fetch(BASE + '/send?seq=' + seq, { method: 'POST', headers: { 'Content-Type': type }, body });
    if (res.ok) {
      sentSeq = seq;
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

// ── photo ──
const MAX = 1600;
let photo = null;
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
function resetPhoto() {
  photo = null;
  $('shot').hidden = true;
  $('take-label').textContent = L.take;
  $('take').classList.add('primary');
  $('photo-send').hidden = true;
}
$('file').addEventListener('change', async () => {
  const input = $('file');
  const file = input.files && input.files[0];
  input.value = '';
  if (!file || ask === null) return;
  note.hidden = true;
  // Reading and shrinking a big photo takes a few seconds on a slow phone: say so, one at a time.
  const label = $('take-label');
  const before = label.textContent;
  input.disabled = true;
  if (L.preparing) label.textContent = L.preparing;
  try {
    const bitmap = await decode(file);
    const scale = Math.min(1, MAX / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(bitmap.width * scale);
    canvas.height = Math.round(bitmap.height * scale);
    canvas.getContext('2d').drawImage(bitmap.img || bitmap, 0, 0, canvas.width, canvas.height);
    photo = await new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.8));
    if (!photo) throw new Error('encode');
    const old = $('preview').src;
    $('preview').src = URL.createObjectURL(photo);
    if (old) URL.revokeObjectURL(old);
    $('shot').hidden = false;
    $('take-label').textContent = L.retake;
    $('take').classList.remove('primary');
    $('photo-send').hidden = false;
  } catch { photo = null; label.textContent = before; show(L.unreadable, false); }
  input.disabled = false;
});
$('photo-send').addEventListener('click', () => { if (photo) send($('photo-send'), photo, 'image/jpeg'); });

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
}
const at = (e) => {
  const box = pad.getBoundingClientRect();
  return { x: (e.clientX - box.left) / box.width * PAD.width, y: (e.clientY - box.top) / box.height * PAD.height };
};
pad.addEventListener('pointerdown', (e) => {
  // The PC takes at most this much; past it the pad stops drawing.
  if (ask === null || strokes.length >= MAX_STROKES || points >= MAX_POINTS) return;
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
$('sign-send').addEventListener('click', () => { if (strokes.length) send($('sign-send'), JSON.stringify({ strokes }), 'application/json'); });
// Where the browser allows it (Android), turn the screen for the customer; elsewhere they turn the
// phone, and the button, which would do nothing, is not there.
$('rotate-now').hidden = !(screen.orientation && screen.orientation.lock && document.documentElement.requestFullscreen);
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
poll();
`;

const PHONE_SIDEWAYS = `<svg viewBox="0 0 24 24" fill="none" stroke="#5b6170" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="7" width="18" height="10" rx="2"/><path d="M18 11v2"/><path d="M8 3a6 6 0 0 1 8 0"/><path d="M15 2l1 1-1.2 1"/></svg>`;

/** A phone with a tick: the computer has it. Crossed out once the pairing is over. */
const phoneMark = (id: string, mark: string, colour: string, hidden: boolean): string =>
  `<svg id="${id}"${hidden ? ' hidden' : ''} viewBox="0 0 24 24" fill="none" stroke="${colour}" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="6" y="2" width="12" height="20" rx="2"/>${mark}</svg>`;
const linkedMark = phoneMark('linked', '<path d="M9 12l2 2 4-4"/>', '#14632f', false);
const overMark = (hidden: boolean): string =>
  phoneMark('over', '<path d="M10 10l4 4M14 10l-4 4"/>', '#5b6170', hidden);

const HEAD = `<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<meta name="robots" content="noindex">
<meta name="color-scheme" content="only light">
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
<main><div class="center">${overMark(false)}<p>${escapeHtml(message)}</p></div></main>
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
<body data-w="${String(pad.width)}" data-h="${String(pad.height)}" data-strokes="${String(limits.strokes)}" data-points="${String(limits.points)}" data-video-bytes="${String(limits.videoBytes)}">
<main>
<p class="note" id="note" role="status" hidden></p>
<div id="waiting" class="center">${linkedMark}${overMark(true)}<p id="waiting-text">${text('waiting')}</p></div>
<section id="photo" hidden>
<header><h1 id="photo-title"></h1><p class="muted">${text('photoHint')}</p></header>
<div class="frame" id="shot" hidden><img id="preview" alt=""></div>
<div class="row">
<label class="button primary" id="take"><input type="file" id="file" accept="image/*" capture="environment"><span id="take-label">${text('take')}</span></label>
<button type="button" class="primary" id="photo-send" hidden>${text('send')}</button>
</div>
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
<div id="rotate">${PHONE_SIDEWAYS}<p class="lead">${text('rotate')}</p><p class="muted">${text('signatureHint')}</p><button type="button" class="primary" id="rotate-now">${text('rotateNow')}</button></div>
</section>
</main>
<script type="application/json" id="labels" nonce="${nonce}">${scriptJson(labels)}</script>
<script type="application/json" id="recording" nonce="${nonce}">${scriptJson(VIDEO_RECORDING)}</script>
<script nonce="${nonce}">${SCRIPT}</script>
</body>
</html>`;
}
