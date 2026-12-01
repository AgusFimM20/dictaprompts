'use strict';
/* DictaPrompts: dictado -> prompts ordenados por carpeta. Todo local, sin IA. */

const KEY = 'dictaprompts.v1';
const PALETTE = ['#D9480F', '#1971C2', '#2F9E44', '#C2255C', '#7048E8', '#F08C00', '#0C8599', '#495057'];
const HAS_DOM = typeof document !== 'undefined';
const INBOX = { id: 'inbox', name: 'Bandeja', color: '#868E96', logoText: '', keywords: [] };

/* ---------- Datos ---------- */
function fresh() {
  return {
    folders: [],
    prompts: [],
    draft: '',
    lastOpen: null,
    settings: {
      splitWords: ['nuevo prompt', 'otro prompt', 'siguiente prompt'],
      folderWords: ['carpeta', 'proyecto', 'destino'],
      alwaysConfirm: true,
      cleanFillers: true,
      voicePunct: true,
      splitOnBlankLine: true,
      lang: 'es-AR',
      improve: true
    }
  };
}
function load() {
  try {
    const raw = HAS_DOM && localStorage.getItem(KEY);
    if (raw) {
      const d = JSON.parse(raw), f = fresh();
      return { ...f, ...d, settings: { ...f.settings, ...(d.settings || {}) } };
    }
  } catch (e) {}
  return fresh();
}
let S = load();
function save() {
  if (!HAS_DOM) return;
  try { localStorage.setItem(KEY, JSON.stringify(S)); }
  catch (e) { toast('No se pudo guardar: ' + e.message); }
}

/* ---------- Utilidades ---------- */
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const norm = s => String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '')
  .replace(/[^a-z0-9\s]/g, ' ').replace(/\s+/g, ' ').trim();
const escRe = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const ARTS = new Set(['el', 'la', 'los', 'las', 'de', 'del', 'al', 'a']);

function accentPattern(word) {
  const map = { a: '[aáàä]', e: '[eéèë]', i: '[iíìï]', o: '[oóòö]', u: '[uúùü]', n: '[nñ]' };
  return norm(word).split(' ').map(w => [...w].map(ch => map[ch] || escRe(ch)).join('')).join('\\s+');
}
function lev(a, b) {
  const m = a.length, n = b.length;
  if (!m) return n; if (!n) return m;
  let prev = Array.from({ length: n + 1 }, (_, j) => j);
  for (let i = 1; i <= m; i++) {
    const cur = [i];
    for (let j = 1; j <= n; j++) cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    prev = cur;
  }
  return prev[n];
}
const sim = (a, b) => (!a || !b) ? 0 : 1 - lev(a, b) / Math.max(a.length, b.length);
const stripArts = toks => { let i = 0; while (i < toks.length - 1 && ARTS.has(toks[i])) i++; return toks.slice(i); };
const folderTerms = f => [f.name, ...(f.keywords || [])].filter(t => norm(t));
const getFolder = id => id === 'inbox' ? INBOX : S.folders.find(f => f.id === id);
const pendingOf = id => S.prompts.filter(p => p.folderId === id && !p.done).sort((a, b) => a.createdAt - b.createdAt);
const promptsOf = id => S.prompts.filter(p => p.folderId === id).sort((a, b) => a.createdAt - b.createdAt);

/* ---------- Motor de análisis (sin IA) ---------- */
function splitSegments(text) {
  let t = String(text || '').replace(/\r/g, '');
  const words = S.settings.splitWords.filter(w => norm(w)).map(accentPattern);
  if (words.length) {
    const re = new RegExp('(^|[\\s.,;:!?¡¿])(?:' + words.join('|') + ')(?=$|[\\s.,;:!?])[\\s.,;:!?]*', 'gi');
    t = t.replace(re, '$1\u0000');
  }
  if (S.settings.splitOnBlankLine) t = t.replace(/\n\s*\n/g, '\u0000');
  return t.split('\u0000').map(s => s.trim()).filter(s => norm(s).length > 0);
}

function removeCmd(raw, cw, k) {
  const art = '(?:(?:el|la|los|las|de|del|al|a)\\s+)*';
  const w = '[^\\s.,;:!?]+';
  const tail = k > 0 ? w + '(?:\\s+' + w + '){' + (k - 1) + '}' : '';
  const lead = '(?:(?:esto\\s+)?(?:va|es|vaya)\\s+)?(?:(?:para|en|a)\\s+(?:el|la)\\s+|al\\s+)?';
  const re = new RegExp('(^|[\\s.,;:!?¡¿])' + lead + accentPattern(cw) + '\\s+' + art + tail + '[\\s.,;:!?]*', 'i');
  return raw.replace(re, '$1 ').trim();
}

function findExplicit(raw) {
  const toks = norm(raw).split(' ').filter(Boolean);
  const cws = S.settings.folderWords.map(norm).filter(Boolean).sort((a, b) => b.length - a.length);
  let best = null, unknown = null;
  for (const cw of cws) {
    const cwT = cw.split(' ');
    for (let i = 0; i + cwT.length <= toks.length; i++) {
      if (cwT.some((w, k) => toks[i + k] !== w)) continue;
      let j = i + cwT.length;
      while (j < toks.length && ARTS.has(toks[j])) j++;
      if (j >= toks.length) continue;
      let found = false;
      for (const f of S.folders) {
        for (const term of folderTerms(f)) {
          const nT = stripArts(norm(term).split(' ').filter(Boolean));
          if (!nT.length) continue;
          const cand = toks.slice(j, j + nT.length).join(' ');
          const s = sim(cand, nT.join(' '));
          if (s >= 0.8) {
            found = true;
            if (!best || s > best.score || (s === best.score && nT.length > best.k)) best = { folderId: f.id, score: s, cw, k: nT.length };
          }
        }
      }
      if (!found && !unknown && i <= 1) unknown = { cw };
    }
  }
  if (best) return { folderId: best.folderId, cleaned: removeCmd(raw, best.cw, best.k) };
  if (unknown) {
    const art = '(?:(?:el|la|los|las|de|del|al|a)\\s+)*';
    const m = raw.match(new RegExp(accentPattern(unknown.cw) + '\\s+' + art + '([^.,;:!?\\n]+)', 'i'));
    if (m) {
      let words = m[1].trim().split(/\s+/);
      if (words.length > 3) words = words.slice(0, 1);
      const name = words.join(' ').replace(/^./, c => c.toUpperCase());
      return { unknown: name, cleaned: removeCmd(raw, unknown.cw, words.length) };
    }
  }
  return null;
}

function scoreFolder(f, ntext) {
  let sc = 0;
  const nameN = norm(f.name);
  for (const t of folderTerms(f)) {
    const kn = norm(t);
    const m = ntext.match(new RegExp('(^| )' + escRe(kn) + '(?= |$)', 'g'));
    if (m) sc += m.length * (kn === nameN ? 2 : 1);
  }
  return sc;
}

function cleanText(t) {
  let s = String(t || '');
  const at = w => new RegExp('(^|\\s)' + accentPattern(w) + '(?=\\s|$|[.,;:])', 'gi');
  if (S.settings.voicePunct) {
    s = s.replace(at('punto y aparte'), '.\n').replace(at('punto y seguido'), '. ')
      .replace(at('nueva linea'), '\n').replace(at('dos puntos'), ':')
      .replace(/\s+coma(?=\s|$)/gi, ',');
  }
  if (S.settings.cleanFillers) {
    s = s.replace(/(^|[\s,])(e+h+m*|e+m+|m{2,}h*)(?=[\s,.]|$)/gi, '$1')
      .replace(/(^|\s)([a-záéíóúñü]+)(\s+\2)+(?=\s|$|[.,])/gi, '$1$2');
  }
  s = s.replace(/[ \t]+/g, ' ').replace(/ +([.,;:!?])/g, '$1').replace(/\n +/g, '\n')
    .replace(/^[\s,.;:\-]+/, '').replace(/[\s,;:\-]+$/, '').trim();
  s = s.replace(/^./, c => c.toUpperCase()).replace(/([.!?]\s+|\n)([a-záéíóúñ])/g, (m, a, b) => a + b.toUpperCase());
  if (/[\p{L}\p{N}]$/u.test(s)) s += '.';
  return s;
}

function analyze(text, ctxId) {
  const segs = splitSegments(text);
  let prev = null;
  return segs.map(raw => {
    const r = { id: uid(), text: raw, folderId: 'inbox', how: 'none', newName: null };
    const ex = findExplicit(raw);
    const ntext = norm(raw);
    if (ex && ex.folderId) { r.folderId = ex.folderId; r.how = 'cmd'; r.text = ex.cleaned; }
    else if (ex && ex.unknown) { r.folderId = 'new:' + ex.unknown; r.newName = ex.unknown; r.how = 'unknown'; r.text = ex.cleaned; }
    else if (prev && prev.how === 'cmd') { r.folderId = prev.folderId; r.how = 'prev'; }
    else if (ctxId) { r.folderId = ctxId; r.how = 'ctx'; }
    else {
      let best = null, bs = 0;
      for (const f of S.folders) { const sc = scoreFolder(f, ntext); if (sc > bs) { bs = sc; best = f; } }
      if (best) { r.folderId = best.id; r.how = 'kw'; }
      else if (prev) { r.folderId = prev.folderId; r.how = 'prev'; }
    }
    r.text = cleanText(r.text);
    r.improved = S.settings.improve ? improve(r.text) : '';
    r.use = r.improved ? 'improved' : 'original';
    prev = r;
    return r;
  }).filter(r => norm(r.text));
}

/* ---------- Mejora de prompts (reglas locales, sin IA) ---------- */
const TYPE_RULES = [
  ['code', /\b(codigo|bug|error|errores|funcion|componente|boton|css|html|javascript|api|endpoint|base de datos|deploy|pantalla|pagina|web|app|script|arregla|refactor|test|formulario|login|header|footer|carrito)\b/,
    'Revisá el código actual antes de cambiar algo, mantené el estilo que ya tiene y al final listá qué archivos modificaste.'],
  ['writing', /\b(escribi|escribime|redacta|post|articulo|mail|correo|texto|copy|guion|caption|newsletter|descripcion)\b/,
    'Si no te indiqué tono o extensión, usá un tono claro y directo y una extensión acorde al formato.'],
  ['analysis', /\b(analiza|compara|investiga|resumi|evalua|revisa|audita)\b/,
    'Separá los hechos de tus conclusiones y decime de dónde sale cada dato.'],
  ['ideas', /\b(ideas|sugeri|sugerime|propone|proponeme|opciones|alternativas)\b/,
    'Dame varias opciones con pros y contras de cada una y decime cuál elegirías.']
];
const CONSTRAINT_RE = /^(que sea|que tenga|que no|que use|que este|que quede|sin |no |nunca |siempre |maximo|minimo|como maximo|como minimo|tiene que|tienen que|debe |deben |usa |usando |en espanol|en ingles|con tono|tono |formato |extension )/;
const QUESTION_RE = /^(que |como |por que |cual |cuales |cuando |donde |cuanto |cuantos |conviene |se puede |es posible )/;
const VAGUE_RE = /\b(eso|esto|aquello|lo de antes|lo mismo|como antes|lo que hablamos|lo que te dije|lo otro)\b/;

function splitItems(text) {
  let t = String(text || '')
    .replace(/([.!?])\s+/g, '$1\u0000').replace(/\n+/g, '\u0000')
    .replace(/(?:,?\s*\by\s+|,\s*)(?:tambi[eé]n|adem[aá]s|despu[eé]s|luego|aparte)\s*,?\s+/gi, '\u0000')
    .replace(/(?:^|[\s,;\u0000])(?:otra cosa|por otro lado|por [uú]ltimo|finalmente|y otra cosa)\s*[,:]?\s*/gi, '\u0000');
  return t.split('\u0000').map(x => x
    .replace(/^[\s,;:\-]+/, '')
    .replace(/^(?:y\s+)?(?:tambi[eé]n|adem[aá]s|despu[eé]s|luego|aparte|bueno|entonces)\s*,?\s+/i, '')
    .replace(/^y\s+/i, '')
    .trim()).filter(x => norm(x).length > 1);
}
const cap = x => x.replace(/^./, c => c.toUpperCase());
const endDot = x => { x = x.replace(/[\s,;:]+$/, ''); return /[\p{L}\p{N})]$/u.test(x) ? x + '.' : x; };

function improve(text) {
  const items = splitItems(text);
  if (!items.length) return '';
  const tasks = [], reqs = [], qs = [];
  for (const it of items) {
    const n = norm(it) + ' ';
    const clean = endDot(cap(it.replace(/[.]+$/, '').trim()));
    if (/\?\s*$/.test(it) || (QUESTION_RE.test(n) && !/^que (sea|tenga|no|use|este|quede)/.test(n))) qs.push(cap(it.replace(/^¿/, '¿')));
    else if (CONSTRAINT_RE.test(n) && tasks.length) reqs.push(clean);
    else tasks.push(clean);
  }
  if (!tasks.length && reqs.length) tasks.push(reqs.shift());
  const all = norm(text);
  const tips = [];
  for (const [type, re, tip] of TYPE_RULES) {
    if (!re.test(all)) continue;
    if (type === 'analysis' && tips.length) continue;
    if (type === 'writing' && /\b(tono|palabras|caracteres|lineas|parrafos)\b/.test(all)) continue;
    tips.push(tip);
    if (tips.length === 2) break;
  }
  if (tasks.length > 1) tips.push('Resolvé las tareas en orden y avisame si alguna depende de otra.');
  tips.push(VAGUE_RE.test(all)
    ? 'Si alguna referencia no queda clara, preguntame antes de avanzar.'
    : 'Si te falta información para hacerlo bien, preguntame antes de empezar.');
  const out = [];
  if (tasks.length === 1) out.push('Tarea:\n' + tasks[0]);
  else if (tasks.length) out.push('Tareas:\n' + tasks.map((x, i) => (i + 1) + '. ' + x).join('\n'));
  if (reqs.length) out.push('Requisitos:\n' + reqs.map(x => '- ' + x).join('\n'));
  if (qs.length) out.push('Preguntas:\n' + qs.map(x => '- ' + x).join('\n'));
  out.push('Indicaciones:\n' + tips.map(x => '- ' + x).join('\n'));
  return out.join('\n\n');
}
const versionOf = p => (p.use === 'improved' && p.improved) ? p.improved : p.text;

function needsConfirm(results, ctxId) {
  if (S.settings.alwaysConfirm) return true;
  if (results.some(r => !['cmd', 'ctx', 'prev'].includes(r.how))) return true;
  if (!ctxId && results.some(r => r.how === 'prev')) return true;
  return false;
}

function commit(results) {
  const created = {};
  const base = Date.now();
  results.forEach((r, i) => {
    let fid = r.folderId;
    if (fid.startsWith('new:')) {
      const name = fid.slice(4).trim() || 'Nueva carpeta';
      const k = norm(name);
      if (!created[k]) {
        const f = newFolder(name);
        S.folders.push(f);
        created[k] = f.id;
      }
      fid = created[k];
    }
    S.prompts.push({ id: uid(), folderId: fid, text: r.text.trim(), improved: r.improved || '', use: r.improved ? (r.use || 'improved') : 'original', done: false, createdAt: base + i });
  });
  save();
  return results.length;
}

function newFolder(name) {
  return { id: uid(), name, color: PALETTE[S.folders.length % PALETTE.length], logoText: '', logoImg: '', chatUrl: '', keywords: [], prefix: '', numbered: false };
}

function buildCopy(fid) {
  const f = getFolder(fid), items = pendingOf(fid);
  const blocks = items.map(versionOf);
  const multi = blocks.some(b => b.includes('\n'));
  const parts = blocks.map((b, i) => f.numbered || (multi && blocks.length > 1)
    ? (b.includes('\n') ? 'Prompt ' + (i + 1) + ':\n' + b : (i + 1) + '. ' + b) : b);
  let pre = (f.prefix || '').trim();
  if (!pre && f.id !== 'inbox' && items.some(p => p.use === 'improved' && p.improved)) pre = 'Proyecto: ' + f.name + '.';
  return (pre ? pre + '\n\n' : '') + parts.join(multi ? '\n\n---\n\n' : '\n\n');
}

if (typeof module !== 'undefined') {
  module.exports = { improve, splitItems, analyze, splitSegments, cleanText, findExplicit, commit, buildCopy, needsConfirm, get S() { return S; }, set S(v) { S = v; }, fresh, newFolder };
}

/* ---------- Interfaz ---------- */
if (HAS_DOM) {

const $ = s => document.querySelector(s);
const ICON = {
  mic: '<svg viewBox="0 0 24 24"><rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5 11a7 7 0 0 0 14 0M12 18v3"/></svg>',
  refresh: '<svg viewBox="0 0 24 24"><path d="M20 11a8 8 0 1 0-2.3 5.7M20 4v7h-7"/></svg>',
  gear: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z"/></svg>',
  back: '<svg viewBox="0 0 24 24"><path d="M15 18l-6-6 6-6"/></svg>',
  edit: '<svg viewBox="0 0 24 24"><path d="M12 20h9M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z"/></svg>',
  copy: '<svg viewBox="0 0 24 24"><rect x="9" y="9" width="12" height="12" rx="2"/><path d="M5 15V5a2 2 0 0 1 2-2h10"/></svg>',
  open: '<svg viewBox="0 0 24 24"><path d="M14 4h6v6M20 4l-9 9M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5"/></svg>',
  check: '<svg viewBox="0 0 24 24" style="stroke-width:3"><path d="M5 12l5 5 9-10"/></svg>'
};

let view = { name: 'home', id: null };
let pendingResults = null, pendingCtx = null;
let swReg = null, swVersion = '';

/* -- helpers UI -- */
let toastT;
function toast(msg, ms = 2600) {
  const t = $('#toast'); t.textContent = msg; t.hidden = false;
  clearTimeout(toastT); toastT = setTimeout(() => t.hidden = true, ms);
}
window.toast = toast;
function logoHTML(f, cls = '') {
  const inner = f.logoImg ? `<img src="${f.logoImg}" alt="">` : esc(f.logoText || (f.name || '?').trim().charAt(0).toUpperCase());
  return `<div class="logo ${cls}" style="--c:${esc(f.color)}">${inner}</div>`;
}
function openModal(html) { const m = $('#modal'); m.innerHTML = `<div class="sheet">${html}</div>`; m.hidden = false; }
function closeModal() { $('#modal').hidden = true; $('#modal').innerHTML = ''; }
function folderOptions(sel, extra = []) {
  const opts = [INBOX, ...S.folders].map(f => `<option value="${f.id}" ${f.id === sel ? 'selected' : ''}>${esc(f.name)}</option>`);
  extra.forEach(n => opts.push(`<option value="new:${esc(n)}" ${('new:' + n) === sel ? 'selected' : ''}>Crear carpeta: ${esc(n)}</option>`));
  opts.push('<option value="__ask">Otra carpeta nueva…</option>');
  return opts.join('');
}
function colorOf(fid) { if (fid && fid.startsWith('new:')) return '#E8590C'; const f = getFolder(fid); return f ? f.color : '#868E96'; }
function chatUrlOf(f) { const u = (f.chatUrl || '').trim(); return /^https:\/\//i.test(u) ? u : 'https://claude.ai/new'; }

/* -- copiar (sincrónico dentro del toque) -- */
function legacyCopy(text) {
  const ta = document.createElement('textarea');
  ta.value = text; ta.setAttribute('readonly', ''); ta.style.position = 'fixed'; ta.style.opacity = '0';
  document.body.appendChild(ta); ta.select(); ta.setSelectionRange(0, text.length);
  let ok = false; try { ok = document.execCommand('copy'); } catch (e) {}
  ta.remove(); return ok;
}
function copyText(text) {
  if (navigator.clipboard && window.isSecureContext) {
    navigator.clipboard.writeText(text).catch(() => legacyCopy(text));
    return true;
  }
  return legacyCopy(text);
}

/* -- render -- */
function render() {
  const net = `<span class="net ${navigator.onLine ? '' : 'off'}"><i></i>${navigator.onLine ? 'En línea' : 'Sin conexión'}</span>`;
  if (view.name === 'folder') {
    const f = getFolder(view.id);
    if (!f) { view = { name: 'home' }; return render(); }
    $('#top').innerHTML = `<button class="icon-btn" data-act="home">${ICON.back}</button>
      <h1>${logoHTML(f, 'sm')}<span class="t">${esc(f.name)}</span></h1>${net}
      ${f.id !== 'inbox' ? `<button class="icon-btn" data-act="edit-folder" data-id="${f.id}">${ICON.edit}</button>` : ''}`;
    renderFolder(f);
    $('#fab').innerHTML = ICON.mic + ' Dictar o escribir en ' + esc(f.name);
  } else {
    $('#top').innerHTML = `<h1><span class="t">DictaPrompts</span></h1>${net}
      <button class="icon-btn" data-act="update" aria-label="Actualizar">${ICON.refresh}</button>
      <button class="icon-btn" data-act="settings" aria-label="Ajustes">${ICON.gear}</button>`;
    renderHome();
    $('#fab').innerHTML = ICON.mic + ' Dictar o escribir';
  }
}

function renderHome() {
  const card = f => {
    const n = pendingOf(f.id).length;
    return `<button class="card" data-act="open" data-id="${f.id}" style="--c:${esc(f.color)}">
      ${logoHTML(f)}<div class="name">${esc(f.name)}</div>
      <div class="count">${n ? `<b>${n}</b> pendiente${n > 1 ? 's' : ''}` : 'Sin pendientes'}</div></button>`;
  };
  $('#main').innerHTML = `<div class="grid">${S.folders.map(card).join('')}${card(INBOX)}
    <button class="card add" data-act="new-folder">+ Nueva carpeta</button></div>
    ${S.folders.length ? '' : '<p class="empty">Creá una carpeta por proyecto. Después dictá y decí "carpeta" + el nombre para mandar cada prompt a su lugar.</p>'}`;
}

function renderFolder(f) {
  const list = promptsOf(f.id), pend = pendingOf(f.id).length;
  let n = 0;
  $('#main').innerHTML = `
    <div class="toolbar" style="--c:${esc(f.color)}">
      <button class="btn ghost grow" data-act="copy" data-id="${f.id}" ${pend ? '' : 'disabled'}>${ICON.copy} Copiar (${pend})</button>
      ${f.id !== 'inbox' ? `<a class="btn alt grow" href="${esc(chatUrlOf(f))}" target="_blank" rel="noopener" data-act="open-claude" data-id="${f.id}">${ICON.open} Abrir Claude</a>` : ''}
    </div>
    ${list.length ? list.map(p => `
      <div class="prompt ${p.done ? 'done' : ''}" style="--c:${esc(f.color)}">
        <button class="chk" data-act="toggle" data-id="${p.id}" aria-label="Marcar como pasado">${ICON.check}</button>
        <div class="pbody">
          <div class="ptext" data-act="edit-prompt" data-id="${p.id}">${esc(versionOf(p))}</div>
          ${p.improved ? `<button class="vtoggle" data-act="swap" data-id="${p.id}">${p.use === 'improved' ? 'Mejorada · ver la mía' : 'La mía · ver mejorada'}</button>` : ''}
        </div>
        ${p.done ? '' : `<span class="pnum">${++n}</span>`}
      </div>`).join('') : '<p class="empty">No hay prompts en esta carpeta.</p>'}
    ${list.some(p => p.done) ? '<div class="foot"><button class="btn danger" data-act="clear-done">Borrar los pasados</button></div>' : ''}`;
}

/* -- dictado -- */
const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
let rec = null;
function openDictation() {
  const ctx = view.name === 'folder' ? view.id : null;
  const f = ctx && getFolder(ctx);
  openModal(`<h2>${f ? 'Dictar o escribir en ' + esc(f.name) : 'Dictar o escribir'}</h2>
    <p class="hint">Escribí, pegá o usá el micrófono del teclado (en iPhone recientes funciona sin internet). Decí "nuevo prompt" para separar y "carpeta" + nombre para elegir destino.</p>
    <textarea id="dict" placeholder="Carpeta Tienda. Agregá un filtro por precio en el catálogo. Nuevo prompt. Carpeta Blog. Escribí un post sobre...">${esc(S.draft)}</textarea>
    <div class="row">
      ${SR ? `<button class="btn ghost" id="micbtn">${ICON.mic} Dictado Safari</button>` : ''}
      <button class="btn ghost" data-act="close">Cancelar</button>
      <button class="btn grow" data-act="process">Procesar</button>
    </div>`);
  const ta = $('#dict');
  ta.addEventListener('input', () => { S.draft = ta.value; save(); });
  if (SR) $('#micbtn').addEventListener('click', e => toggleRec(ta, e.currentTarget));
  setTimeout(() => ta.focus(), 250);
  pendingCtx = ctx;
}
function toggleRec(ta, btn) {
  if (rec) { rec.stop(); return; }
  try {
    rec = new SR();
    rec.lang = S.settings.lang || 'es-AR'; rec.continuous = true; rec.interimResults = true;
    const base = ta.value ? ta.value.replace(/\s*$/, ' ') : '';
    let finalTxt = '';
    rec.onresult = e => {
      let interim = '';
      for (let i = e.resultIndex; i < e.results.length; i++) {
        const r = e.results[i];
        if (r.isFinal) finalTxt += r[0].transcript + ' '; else interim += r[0].transcript;
      }
      ta.value = base + finalTxt + interim; S.draft = ta.value; save();
    };
    rec.onerror = e => toast(e.error === 'network' || e.error === 'service-not-allowed'
      ? 'El dictado de Safari no está disponible acá. Usá el micrófono del teclado.' : 'Dictado: ' + e.error);
    rec.onend = () => { rec = null; btn.classList.remove('rec'); };
    rec.start(); btn.classList.add('rec');
  } catch (e) { rec = null; toast('Usá el micrófono del teclado.'); }
}
function processDictation() {
  if (rec) rec.stop();
  const text = $('#dict').value;
  const results = analyze(text, pendingCtx);
  if (!results.length) { toast('No hay texto para procesar'); return; }
  if (needsConfirm(results, pendingCtx)) { pendingResults = results; renderConfirm(); }
  else finish(results);
}
function finish(results) {
  const n = commit(results);
  S.draft = ''; save(); closeModal(); render();
  const dests = [...new Set(S.prompts.slice(-n).map(p => getFolder(p.folderId)?.name))];
  toast(`${n} prompt${n > 1 ? 's' : ''} guardado${n > 1 ? 's' : ''} en ${dests.join(', ')}`);
}

const HOW = {
  cmd: ['Por comando de carpeta', ''],
  prev: ['Igual que el anterior', ''],
  ctx: ['Carpeta en la que estabas', ''],
  kw: ['Por palabras clave, revisá', 'warn'],
  unknown: ['No encontré esa carpeta: se va a crear', 'warn'],
  none: ['No detecté destino', 'warn']
};
function renderConfirm() {
  const extra = [...new Set(pendingResults.filter(r => r.folderId.startsWith('new:')).map(r => r.folderId.slice(4)))];
  openModal(`<h2>Confirmar destinos</h2>
    <p class="hint">Revisá a qué carpeta va cada prompt. Podés cambiar el destino o el texto antes de confirmar.</p>
    ${pendingResults.map((r, i) => `
      <div class="seg" style="--c:${esc(colorOf(r.folderId))}" data-i="${i}">
        <div class="seghead"><span class="num">${i + 1}</span>
          <select data-i="${i}" class="segsel">${folderOptions(r.folderId, extra)}</select>
          <button class="icon-btn" data-act="seg-del" data-i="${i}" aria-label="Quitar">✕</button></div>
        <p class="how ${HOW[r.how][1]}">${HOW[r.how][0]}</p>
        ${r.improved ? `<div class="seg-tabs">
            <button class="${r.use === 'improved' ? 'on' : ''}" data-act="seg-use" data-i="${i}" data-v="improved">Mejorada</button>
            <button class="${r.use !== 'improved' ? 'on' : ''}" data-act="seg-use" data-i="${i}" data-v="original">La mía</button></div>
          <p class="vlabel">Versión mejorada${r.use === 'improved' ? ' (se va a copiar esta)' : ''}</p>
          <div class="impr" id="impr-${i}">${esc(r.improved)}</div>
          <p class="vlabel">Tu versión${r.use !== 'improved' ? ' (se va a copiar esta)' : ''}. Si la editás, la mejorada se actualiza.</p>` : ''}
        <textarea class="segtext" data-i="${i}">${esc(r.text)}</textarea>
      </div>`).join('')}
    <div class="row"><button class="btn ghost" data-act="back-dict">Volver</button>
      <button class="btn grow" data-act="confirm">Confirmar ${pendingResults.length}</button></div>`);
  document.querySelectorAll('.segsel').forEach(sel => sel.addEventListener('change', () => {
    const i = +sel.dataset.i;
    if (sel.value === '__ask') {
      const name = prompt('Nombre de la carpeta nueva');
      if (name && name.trim()) pendingResults[i].folderId = 'new:' + name.trim();
      pendingResults[i].how = pendingResults[i].folderId.startsWith('new:') ? 'unknown' : pendingResults[i].how;
      return renderConfirm();
    }
    pendingResults[i].folderId = sel.value;
    sel.closest('.seg').style.setProperty('--c', colorOf(sel.value));
  }));
  document.querySelectorAll('.segtext').forEach(ta => ta.addEventListener('input', () => {
    const r = pendingResults[+ta.dataset.i];
    r.text = ta.value;
    if (r.improved) { r.improved = improve(cleanText(ta.value)); const box = $('#impr-' + ta.dataset.i); if (box) box.textContent = r.improved; }
  }));
}

/* -- carpetas -- */
function editFolder(id) {
  const isNew = !id;
  const f = isNew ? newFolder('') : { ...getFolder(id) };
  const draw = () => {
    openModal(`<h2>${isNew ? 'Nueva carpeta' : 'Editar carpeta'}</h2>
      <label class="f">Nombre</label><input type="text" id="fname" value="${esc(f.name)}" placeholder="Ej: Tienda online">
      <label class="f">Color</label>
      <div class="swatches">${PALETTE.map(c => `<button class="sw ${c === f.color ? 'on' : ''}" style="background:${c}" data-c="${c}"></button>`).join('')}
        <input type="color" id="fcolor" value="${esc(f.color)}"></div>
      <label class="f">Logo</label>
      <div class="swatches">${logoHTML(f)}
        <input type="text" id="flogo" value="${esc(f.logoText)}" placeholder="Letra o emoji" style="width:130px" maxlength="3">
        <label class="btn ghost" style="font-weight:500">Imagen<input type="file" id="fimg" accept="image/*" hidden></label>
        ${f.logoImg ? '<button class="btn ghost" id="fimgdel">Quitar</button>' : ''}</div>
      <label class="f">Link del chat de Claude (abrí el chat, Compartir o copiar link)</label>
      <input type="url" id="furl" value="${esc(f.chatUrl)}" placeholder="https://claude.ai/chat/...">
      <label class="f">Otros nombres o palabras clave (separadas por coma)</label>
      <input type="text" id="fkw" value="${esc((f.keywords || []).join(', '))}" placeholder="tienda, ecommerce, catálogo">
      <label class="f">Contexto del proyecto: va antes de los prompts al copiar (opcional)</label>
      <textarea id="fpre" placeholder="Contexto del proyecto...">${esc(f.prefix)}</textarea>
      <label class="check"><input type="checkbox" id="fnum" ${f.numbered ? 'checked' : ''}> Numerar los prompts al copiar</label>
      <div class="row">${isNew ? '' : '<button class="btn danger" data-act="del-folder">Borrar</button>'}
        <button class="btn ghost" data-act="close">Cancelar</button>
        <button class="btn grow" id="fsave">Guardar</button></div>`);
    const grab = () => {
      f.name = $('#fname').value.trim(); f.logoText = $('#flogo').value.trim();
      f.chatUrl = $('#furl').value.trim(); f.prefix = $('#fpre').value;
      f.keywords = $('#fkw').value.split(',').map(s => s.trim()).filter(Boolean);
      f.numbered = $('#fnum').checked;
    };
    document.querySelectorAll('.sw').forEach(b => b.addEventListener('click', () => { grab(); f.color = b.dataset.c; draw(); }));
    $('#fcolor').addEventListener('change', e => { grab(); f.color = e.target.value; draw(); });
    $('#fimg').addEventListener('change', e => {
      const file = e.target.files[0]; if (!file) return;
      grab();
      const rd = new FileReader();
      rd.onload = () => {
        const img = new Image();
        img.onload = () => {
          const c = document.createElement('canvas'); c.width = c.height = 160;
          const s = Math.min(img.width, img.height);
          c.getContext('2d').drawImage(img, (img.width - s) / 2, (img.height - s) / 2, s, s, 0, 0, 160, 160);
          f.logoImg = c.toDataURL('image/png'); draw();
        };
        img.src = rd.result;
      };
      rd.readAsDataURL(file);
    });
    if ($('#fimgdel')) $('#fimgdel').addEventListener('click', () => { grab(); f.logoImg = ''; draw(); });
    $('#fsave').addEventListener('click', () => {
      grab();
      if (!f.name) { toast('Poné un nombre'); return; }
      if (isNew) S.folders.push(f); else S.folders[S.folders.findIndex(x => x.id === f.id)] = f;
      save(); closeModal(); render();
    });
    const del = document.querySelector('[data-act="del-folder"]');
    if (del) del.addEventListener('click', () => {
      if (!confirm(`¿Borrar "${f.name}"? Sus prompts pasan a la Bandeja.`)) return;
      S.prompts.forEach(p => { if (p.folderId === f.id) p.folderId = 'inbox'; });
      S.folders = S.folders.filter(x => x.id !== f.id);
      save(); closeModal(); view = { name: 'home' }; render();
    });
  };
  draw();
}

function editPrompt(id) {
  const p = S.prompts.find(x => x.id === id); if (!p) return;
  openModal(`<h2>Editar prompt</h2>
    <label class="f">Tu versión</label>
    <textarea id="ptext" style="min-height:120px">${esc(p.text)}</textarea>
    <label class="f">Versión mejorada <button class="vtoggle" id="pregen" type="button">Regenerar desde la mía</button></label>
    <textarea id="pimpr" style="min-height:200px" placeholder="Vacío: se usa tu versión">${esc(p.improved || '')}</textarea>
    <label class="f">Al copiar usar</label>
    <select id="puse"><option value="improved" ${p.use === 'improved' ? 'selected' : ''}>Versión mejorada</option><option value="original" ${p.use !== 'improved' ? 'selected' : ''}>Mi versión</option></select>
    <label class="f">Carpeta</label><select id="pfolder">${[INBOX, ...S.folders].map(f => `<option value="${f.id}" ${f.id === p.folderId ? 'selected' : ''}>${esc(f.name)}</option>`).join('')}</select>
    <div class="row"><button class="btn danger" id="pdel">Borrar</button>
      <button class="btn ghost" data-act="close">Cancelar</button>
      <button class="btn grow" id="psave">Guardar</button></div>`);
  $('#pregen').addEventListener('click', () => { $('#pimpr').value = improve(cleanText($('#ptext').value)); });
  $('#psave').addEventListener('click', () => {
    p.text = $('#ptext').value.trim(); p.improved = $('#pimpr').value.trim();
    p.use = p.improved ? $('#puse').value : 'original';
    p.folderId = $('#pfolder').value; save(); closeModal(); render();
  });
  $('#pdel').addEventListener('click', () => { if (!confirm('¿Borrar este prompt?')) return; S.prompts = S.prompts.filter(x => x.id !== id); save(); closeModal(); render(); });
}

/* -- ajustes -- */
function openSettings() {
  const st = S.settings;
  openModal(`<h2>Ajustes</h2>
    <label class="f">Palabras para separar prompts (separadas por coma)</label>
    <input type="text" id="ssplit" value="${esc(st.splitWords.join(', '))}">
    <label class="f">Palabras de comando de carpeta (después va el nombre)</label>
    <input type="text" id="sfold" value="${esc(st.folderWords.join(', '))}">
    <label class="check"><input type="checkbox" id="simpr" ${st.improve ? 'checked' : ''}> Armar versión mejorada de cada prompt</label>
    <label class="check"><input type="checkbox" id="sconf" ${st.alwaysConfirm ? 'checked' : ''}> Pedir confirmación siempre</label>
    <label class="check"><input type="checkbox" id="sfill" ${st.cleanFillers ? 'checked' : ''}> Quitar muletillas (eh, mmm) y palabras repetidas</label>
    <label class="check"><input type="checkbox" id="spunct" ${st.voicePunct ? 'checked' : ''}> Convertir "coma", "punto y aparte", "dos puntos"</label>
    <label class="check"><input type="checkbox" id="sblank" ${st.splitOnBlankLine ? 'checked' : ''}> Una línea en blanco también separa prompts</label>
    <label class="f">Idioma del dictado de Safari</label><input type="text" id="slang" value="${esc(st.lang)}">
    <div class="row"><button class="btn ghost grow" id="sexp">Exportar copia</button>
      <label class="btn ghost grow">Importar copia<input type="file" id="simp" accept="application/json,.json" hidden></label></div>
    <div class="row"><button class="btn ghost grow" data-act="update">${ICON.refresh} Buscar actualización</button></div>
    <div class="row"><button class="btn ghost" data-act="close">Cancelar</button><button class="btn grow" id="ssave">Guardar</button></div>
    <p class="ver">Versión ${esc(swVersion || '-')}</p>`);
  const list = v => v.split(',').map(s => s.trim()).filter(Boolean);
  $('#ssave').addEventListener('click', () => {
    Object.assign(st, {
      splitWords: list($('#ssplit').value), folderWords: list($('#sfold').value),
      alwaysConfirm: $('#sconf').checked, improve: $('#simpr').checked, cleanFillers: $('#sfill').checked,
      voicePunct: $('#spunct').checked, splitOnBlankLine: $('#sblank').checked,
      lang: $('#slang').value.trim() || 'es-AR'
    });
    save(); closeModal(); toast('Ajustes guardados');
  });
  $('#sexp').addEventListener('click', async () => {
    const name = 'dictaprompts-' + new Date().toISOString().slice(0, 10) + '.json';
    const blob = new Blob([JSON.stringify(S, null, 2)], { type: 'application/json' });
    const file = new File([blob], name, { type: 'application/json' });
    if (navigator.canShare && navigator.canShare({ files: [file] })) {
      try { await navigator.share({ files: [file], title: name }); return; } catch (e) { if (e.name === 'AbortError') return; }
    }
    const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name; a.click();
  });
  $('#simp').addEventListener('change', e => {
    const file = e.target.files[0]; if (!file) return;
    file.text().then(t => {
      const d = JSON.parse(t);
      if (!Array.isArray(d.folders) || !Array.isArray(d.prompts)) throw new Error('archivo inválido');
      if (!confirm('Esto reemplaza todos tus datos actuales. ¿Seguir?')) return;
      const f = fresh(); S = { ...f, ...d, settings: { ...f.settings, ...(d.settings || {}) } };
      save(); closeModal(); view = { name: 'home' }; render(); toast('Copia importada');
    }).catch(err => toast('No se pudo importar: ' + err.message));
  });
}

/* -- actualización -- */
async function checkUpdate() {
  if (!navigator.onLine) { toast('Sin conexión. Probá cuando tengas internet.'); return; }
  if (!swReg) { location.reload(); return; }
  toast('Buscando actualización…');
  try {
    await swReg.update();
    if (swReg.installing) {
      await new Promise(res => swReg.installing.addEventListener('statechange', function () {
        if (this.state === 'installed' || this.state === 'redundant') res();
      }));
    }
    if (swReg.waiting) { toast('Actualizando…'); swReg.waiting.postMessage('skipWaiting'); }
    else toast('Ya tenés la última versión (' + (swVersion || '?') + ')');
  } catch (e) { toast('No se pudo buscar: ' + e.message); }
}

/* -- banner al volver de Claude -- */
function showReturnBanner() {
  const lo = S.lastOpen; if (!lo) return;
  const ids = lo.ids.filter(id => S.prompts.some(p => p.id === id && !p.done));
  if (!ids.length) { S.lastOpen = null; save(); return; }
  const f = getFolder(lo.folderId);
  const b = $('#banner');
  b.innerHTML = `<p>¿Ya enviaste los ${ids.length} prompt${ids.length > 1 ? 's' : ''} de ${esc(f ? f.name : '')} en Claude?</p>
    <div class="row" style="margin:0"><button class="btn ghost grow" data-act="ban-no">Todavía no</button>
    <button class="btn grow" data-act="ban-yes">Marcar como pasados</button></div>`;
  b.hidden = false;
}

/* -- eventos -- */
document.addEventListener('click', e => {
  const el = e.target.closest('[data-act]'); if (!el) return;
  const act = el.dataset.act, id = el.dataset.id;
  switch (act) {
    case 'home': view = { name: 'home' }; render(); window.scrollTo(0, 0); break;
    case 'open': view = { name: 'folder', id }; render(); window.scrollTo(0, 0); break;
    case 'new-folder': editFolder(null); break;
    case 'edit-folder': editFolder(id); break;
    case 'settings': openSettings(); break;
    case 'update': checkUpdate(); break;
    case 'close': if (rec) rec.stop(); closeModal(); break;
    case 'process': processDictation(); break;
    case 'back-dict': openDictation(); break;
    case 'confirm': finish(pendingResults.filter(r => norm(r.text))); pendingResults = null; break;
    case 'seg-del': pendingResults.splice(+el.dataset.i, 1); pendingResults.length ? renderConfirm() : openDictation(); break;
    case 'toggle': { const p = S.prompts.find(x => x.id === id); p.done = !p.done; save(); render(); break; }
    case 'edit-prompt': editPrompt(id); break;
    case 'swap': { const p = S.prompts.find(x => x.id === id); p.use = p.use === 'improved' ? 'original' : 'improved'; save(); render(); break; }
    case 'seg-use': pendingResults[+el.dataset.i].use = el.dataset.v; renderConfirm(); break;
    case 'clear-done':
      if (confirm('¿Borrar los prompts ya pasados de esta carpeta?')) { S.prompts = S.prompts.filter(p => !(p.folderId === view.id && p.done)); save(); render(); }
      break;
    case 'copy': {
      const txt = buildCopy(id);
      if (!txt) { toast('No hay pendientes'); break; }
      { const n = pendingOf(id).length; copyText(txt); toast(n > 1 ? `Copiados ${n} prompts` : 'Copiado 1 prompt'); }
      break;
    }
    case 'open-claude': {
      const ids = pendingOf(id).map(p => p.id);
      if (ids.length) copyText(buildCopy(id));
      if (!navigator.onLine) {
        e.preventDefault();
        toast(ids.length ? 'Sin internet: quedan pendientes. Ya los copié por si acaso.' : 'Sin internet');
        break;
      }
      if (ids.length) { S.lastOpen = { folderId: id, ids, t: Date.now() }; save(); toast('Copiado. Pegá en Claude y tocá Enviar.'); }
      break; // el enlace sigue su curso y abre Claude
    }
    case 'ban-yes': {
      const lo = S.lastOpen;
      if (lo) S.prompts.forEach(p => { if (lo.ids.includes(p.id)) p.done = true; });
      S.lastOpen = null; save(); $('#banner').hidden = true; render(); break;
    }
    case 'ban-no': S.lastOpen = null; save(); $('#banner').hidden = true; break;
  }
});
$('#fab').addEventListener('click', openDictation);
$('#modal').addEventListener('click', e => { if (e.target.id === 'modal') { if (rec) rec.stop(); closeModal(); } });
window.addEventListener('online', render);
window.addEventListener('offline', render);
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible' && S.lastOpen && Date.now() - S.lastOpen.t > 2500) showReturnBanner();
});

/* -- service worker -- */
if ('serviceWorker' in navigator) {
  let reloading = false;
  navigator.serviceWorker.addEventListener('controllerchange', () => { if (!reloading) { reloading = true; location.reload(); } });
  navigator.serviceWorker.addEventListener('message', e => { if (e.data && e.data.version) swVersion = e.data.version; });
  navigator.serviceWorker.register('sw.js', { updateViaCache: 'none' }).then(r => {
    swReg = r;
    const ask = () => navigator.serviceWorker.controller && navigator.serviceWorker.controller.postMessage('version');
    ask(); navigator.serviceWorker.ready.then(ask);
  }).catch(() => {});
}
if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});

render();
if (S.lastOpen) showReturnBanner();
}
