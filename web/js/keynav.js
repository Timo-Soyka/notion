// Bedienung mit der Tastatur (iPad mit Hardware-Tastatur, Mac, Browser).
//
// Steuerbefehle gelten nur bei gedrückter ⌃ und ⌥ – ohne diese beiden Tasten
// tippt man ganz normal (Tab rückt im Text ein, Pfeile bewegen die Einfügemarke).
//
//   ⌃⌥Tab / ⌃⌥⇧Tab    nächstes / voriges Bedienelement (Seitenleiste → Kopfzeile
//                     → Inhalt; in Dialogen und Popovers bleibt der Fokus darin;
//                     der Eintragstext ist ein Halt, auch mitten aus dem Text)
//   ⌃⌥↓ / ⌃⌥↑        in Listen nächste / vorige Zeile, sonst nächstes / voriges Element
//   ⌃⌥→ / ⌃⌥←        Ordner auf- / zuklappen (bzw. zum übergeordneten Ordner)
//   ⌃⌥Enter / ⌃⌥Leertaste  auslösen
//   ⌃⌥K              Kontextmenü des Elements (in der Blockauswahl: Blockmenü)
//   ⌃⌥Esc / ⌃⌥.      wie Escape (Text verlassen → Blockauswahl, Menü schließen …)
//   ⌃⌥0 / 1 / 2 / 3  Startseite / Seitenleiste / Inhalt / Kopfzeile
//   ⌃⌥N  neuer Eintrag   ⌃⌥F  Suchen   ⌃⌥S  Seitenleiste ein/aus
//   ⌃⌥M  Modus Schreiben ↔ Blöcke
//
// Auf dem iPad stehen dieselben Befehle im App-Menü „Steuerung“ (HeftCommands,
// sichtbar beim Gedrückthalten von ⌘) und kommen als menu-Befehl „kb:…“ an;
// kommt die Taste zusätzlich bei der Seite an, zählt sie nur einmal.
// Der Fokusring erscheint nur, solange man so arbeitet (Klasse kb-nav), und
// verschwindet beim nächsten Antippen oder Klicken.

import { isPad, call } from './bridge.js';

// Elemente, die man auch ohne eigenes tabindex anspringen kann
const NATIVE = 'button, a[href], input:not([type="hidden"]), select, textarea, [contenteditable="true"], math-field, [tabindex]';
// Klickbare <div>/<span> der Oberfläche
const CLICK = '.tree-row, .side-item, .dt-status, .home-card, .crumb.dim, .gp-row, .filing-row, .tag-chip, .lp-chip, .lp-crumb';
// Listen: nur eine Zeile je Liste ist Tab-Halt, dazwischen geht es mit den Pfeiltasten
const ROVING = '.tree-row, .gp-row, .filing-row, .move-row, .db-row, .lp-row';
// Teile, die selbst keine Halte bekommen (der Eintragstext zählt als ein Halt)
const SKIP = '.blocks, .doc-footnotes, .blk-handle, .tree-row, .tooltip, .toast, .math-kbd, .sidebar.collapsed, [inert], [aria-hidden="true"]';
const TEXTY = 'input:not([type="checkbox"]):not([type="radio"]):not([type="range"]):not([type="button"]), textarea, [contenteditable="true"], math-field';

const docRoot = () => document.documentElement;
let lastText = null;      // zuletzt bearbeitete Textzeile im Eintrag
const lastRow = new Map(); // je Liste die zuletzt besuchte Zeile

const visible = (el) => {
  if (!el.isConnected || !el.getClientRects().length) return false;
  const st = getComputedStyle(el);
  return st.visibility !== 'hidden' && st.display !== 'none';
};

function listOf(el) {
  return el.closest('.side-section, .filing-tree, .move-list, .lp-list, .db-list') || el.parentElement;
}

function rowsIn(group, sel) {
  return [...group.querySelectorAll(sel)].filter(visible);
}

function rowClass(el) {
  return ROVING.split(', ').find(s => el.matches(s));
}

// Bereich, in dem Tab gerade wandert: oberster Dialog, Popover mit Fokus, sonst alles
function scope() {
  const overlays = document.querySelectorAll('.overlay');
  if (overlays.length) return overlays[overlays.length - 1];
  const a = document.activeElement;
  const pops = [...document.querySelectorAll('.popover')].reverse();
  const withFocus = pops.find(p => p.contains(a));
  if (withFocus) return withFocus;
  return document.body;
}

function candidates(sc) {
  const out = [];
  const seenGroups = new Set();
  const all = sc.querySelectorAll(NATIVE + ', ' + CLICK + ', .blocks');
  for (const el of all) {
    if (el.matches('.blocks')) {
      const doc = el.closest('.doc');
      if (doc && doc.dataset.readonly === undefined && visible(el)) out.push(el);
      continue;
    }
    if (el.disabled || el.closest('[inert], .sidebar.collapsed')) continue;
    const rc = rowClass(el);
    if (rc) {
      // eine Zeile je Liste: die zuletzt besuchte, die aktive oder die erste
      const g = listOf(el);
      if (seenGroups.has(g)) continue;
      const rows = rowsIn(g, rc);
      if (!rows.length) continue;
      seenGroups.add(g);
      const remembered = lastRow.get(g);
      out.push(remembered && remembered.isConnected && rows.includes(remembered) ? remembered
        : rows.find(r => r.classList.contains('active') || r.classList.contains('on') || r.classList.contains('here')) || rows[0]);
      continue;
    }
    const skip = el.parentElement && el.parentElement.closest(SKIP);
    if (skip && sc.contains(skip)) continue;
    if (el.matches('.blocks *, .doc-footnotes *')) continue;
    // tabindex="-1" setzt die Oberfläche bewusst (Häkchen, Aufklapper, .doc …)
    if (el.getAttribute('tabindex') === '-1' && !el.matches(CLICK) && !el.dataset.kbStop) continue;
    if (el.matches('.doc, .lp-list, .table-wrap')) continue;
    if (!visible(el)) continue;
    out.push(el);
  }
  return out;
}

function markKeyboard() { docRoot().classList.add('kb-nav'); }

// Fokus setzen – klickbare <div> bekommen dafür tabindex="-1"
export function focusEl(el) {
  if (!el) return false;
  markKeyboard();
  if (el.matches('.blocks')) return enterText(el);
  if (!el.matches(NATIVE)) { el.setAttribute('tabindex', '-1'); el.dataset.kbStop = '1'; }
  // iPad: ein Textfeld bekommt Eingaben erst, wenn die App den Fokus zulässt
  if (isPad && el.matches(TEXTY)) call('keyboard.allow').catch(() => {});
  el.focus({ preventScroll: false });
  if (el.scrollIntoView) el.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  const rc = rowClass(el);
  if (rc) lastRow.set(listOf(el), el);
  return document.activeElement === el || el.contains(document.activeElement);
}

// In den Eintragstext springen: zur zuletzt bearbeiteten Zeile oder an den Anfang
function enterText(blocksEl) {
  const ed = window.heftApp && window.heftApp.editor;
  if (isPad) call('keyboard.allow').catch(() => {});
  if (lastText && lastText.isConnected && blocksEl.contains(lastText)) { lastText.focus(); return true; }
  if (ed && ed.blocksEl === blocksEl) {
    const first = ed.flat && ed.flat()[0];
    if (first) { ed.focusBlock(first, 'start'); return true; }
  }
  const t = blocksEl.querySelector('[contenteditable="true"]');
  if (t) { t.focus(); return true; }
  return false;
}

function position(list, ref) {
  // Index des ersten Kandidaten hinter ref (in Dokumentreihenfolge)
  for (let i = 0; i < list.length; i++) {
    const c = list[i];
    if (c === ref || c.contains(ref)) return { at: i, inside: true };
    if (ref.compareDocumentPosition(c) & Node.DOCUMENT_POSITION_FOLLOWING) return { at: i, inside: false };
  }
  return { at: list.length, inside: false };
}

let lastFocus = null;

function moveTab(back) {
  const sc = scope();
  const list = candidates(sc);
  if (!list.length) return false;
  let ref = document.activeElement;
  if (!ref || ref === document.body || !sc.contains(ref)) ref = lastFocus && lastFocus.isConnected && sc.contains(lastFocus) ? lastFocus : null;
  let i;
  if (!ref) i = back ? list.length - 1 : 0;
  else {
    const p = position(list, ref);
    if (back) i = p.at - 1;
    else i = p.inside ? p.at + 1 : p.at;
    if (ref === document.body) i = back ? list.length - 1 : 0;
  }
  i = (i + list.length) % list.length;
  // Elemente überspringen, die sich nicht fokussieren lassen
  for (let n = 0; n < list.length; n++) {
    const el = list[(i + (back ? -n : n) + list.length * 2) % list.length];
    if (focusEl(el)) return true;
  }
  return false;
}

// Bereiche: Seitenleiste, Kopfzeile, Inhalt
const REGIONS = { sidebar: '.sidebar:not(.collapsed)', topbar: '.topbar', content: '.view' };

export function focusRegion(name) {
  const reg = document.querySelector(REGIONS[name]);
  if (!reg || !visible(reg)) return false;
  const list = candidates(reg);
  if (name === 'content') {
    // Im Eintrag direkt in den Text, sonst zum ersten Element
    const b = list.find(el => el.matches('.blocks'));
    if (b && focusEl(b)) return true;
  }
  if (name === 'sidebar') {
    // In der Seitenleiste zum offenen Eintrag im Baum, sonst zur ersten Zeile
    const row = reg.querySelector('.side-section .tree-row.active') || list.find(el => el.matches('.tree-row'));
    if (row && focusEl(row)) return true;
  }
  for (const el of list) if (focusEl(el)) return true;
  return false;
}

function clickEl(el) {
  el.click();
}

// Pfeiltasten in Listen
function rowKey(key, el, rc) {
  const g = listOf(el);
  const rows = rowsIn(g, rc);
  const i = rows.indexOf(el);
  const go = (j) => { j = Math.max(0, Math.min(rows.length - 1, j)); if (rows[j]) focusEl(rows[j]); };
  const isTree = el.matches('.tree-row, .filing-row');
  const tw = isTree && el.querySelector('.twisty:not(.empty)');
  switch (key) {
    case 'down': if (i >= rows.length - 1) return false; go(i + 1); return true;
    case 'up': if (i <= 0) return false; go(i - 1); return true;
    case 'right':
      if (!isTree) return false;
      if (tw && !tw.classList.contains('open')) { refocusAfter(el, () => tw.click()); return true; }
      if (tw) go(i + 1);
      return true;
    case 'left': {
      if (!isTree) return false;
      if (tw && tw.classList.contains('open')) { refocusAfter(el, () => tw.click()); return true; }
      // zum übergeordneten Ordner: die nächste Zeile darüber mit weniger Einzug
      const pad = parseFloat(el.style.paddingLeft) || 0;
      for (let j = i - 1; j >= 0; j--) if ((parseFloat(rows[j].style.paddingLeft) || 0) < pad) { go(j); break; }
      return true;
    }
    default: return false;
  }
}

// Die Seitenleiste baut den Baum beim Auf-/Zuklappen neu: dieselbe Zeile wieder fokussieren
function refocusAfter(el, fn, onlyIfLost = false) {
  const uuid = el.dataset.uuid;
  const sec = el.closest('.side-section, .filing-tree');
  fn();
  requestAnimationFrame(() => {
    const a = document.activeElement;
    if (onlyIfLost && a && a !== document.body && a.isConnected) return;
    if (el.isConnected) { focusEl(el); return; }
    const again = uuid && sec && sec.isConnected && sec.querySelector(`[data-uuid="${CSS.escape(uuid)}"]`);
    if (again) focusEl(again);
  });
}

// Kontextmenü wie bei einem Rechtsklick in der Mitte des Elements
function contextMenuOf(el) {
  const ed = window.heftApp && window.heftApp.editor;
  if (ed && el === ed.docEl && ed.selected && ed.selected.size) {
    const b = ed.selectedBlocks()[0];
    const be = b && ed.elOf(b);
    if (b && be) { ed.openBlockMenu(b, be.getBoundingClientRect()); return true; }
  }
  const more = el.querySelector && el.querySelector('.row-actions button');
  const r = el.getBoundingClientRect();
  const ev = new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: r.left + Math.min(24, r.width / 2), clientY: r.top + r.height / 2, button: 2 });
  if (!el.dispatchEvent(ev)) return true;
  if (more) { more.click(); return true; }
  return false;
}

// Eine normale Taste an der Stelle des Fokus nachspielen (Menüs, Suchlisten, Editor)
function replay(key) {
  const t = document.activeElement || document.body;
  const code = { ' ': 'Space' }[key] || key;
  t.dispatchEvent(new KeyboardEvent('keydown', { key, code, bubbles: true, cancelable: true, composed: true }));
}

const PLAIN = { up: 'ArrowUp', down: 'ArrowDown', left: 'ArrowLeft', right: 'ArrowRight', activate: 'Enter', escape: 'Escape' };
const APP = { home: 'home', sidebar: 'focusSidebar', content: 'focusContent', topbar: 'focusTopbar', newNote: 'newNote', search: 'search', toggleSidebar: 'toggleSidebar', mode: 'toggleMode' };

let last = { name: '', src: '', t: 0 };

// Einen Steuerbefehl ausführen. src: 'key' (Taste in der Seite) oder 'app' (App-Menü)
export function keyAction(name, src = 'app') {
  const now = performance.now();
  if (last.name === name && last.src !== src && now - last.t < 250) return true;
  last = { name, src, t: now };
  markKeyboard();
  if (APP[name]) { window.heftApp && window.heftApp.command(APP[name]); return true; }
  const a = document.activeElement && document.activeElement !== document.body ? document.activeElement : null;
  // Offenes Menü oder Suchliste: deren eigene Tastensteuerung bedienen
  const menuOpen = document.querySelector('.popover.menu');
  const listInput = a && a.matches(TEXTY) && a.closest('.overlay, .popover');
  if (PLAIN[name] && (menuOpen || (listInput && name !== 'escape' && name !== 'left' && name !== 'right'))) { replay(PLAIN[name]); return true; }
  switch (name) {
    case 'next': case 'prev': moveTab(name === 'prev'); return true;
    case 'down': case 'up': case 'left': case 'right': {
      const rc = a && rowClass(a);
      if (rc && rowKey(name, a, rc)) return true;
      moveTab(name === 'up' || name === 'left');
      return true;
    }
    case 'activate': {
      if (!a) return true;
      // Hauptknopf im Dialog aus einem Eingabefeld heraus
      if (a.matches(TEXTY)) { replay('Enter'); return true; }
      if (a.matches('button, a[href], [role="button"], [role="menuitem"], [role="tab"], ' + CLICK + ', ' + ROVING) || a.dataset.kbStop) {
        if (a.matches('.tree-row')) refocusAfter(a, () => clickEl(a), true);
        else clickEl(a);
      } else replay('Enter'); // z. B. Blockauswahl: Block bearbeiten
      return true;
    }
    case 'menu': if (a) contextMenuOf(a); return true;
    case 'escape': replay('Escape'); return true;
    default: return false;
  }
}

// Tasten bei gedrückter ⌃⌥ (über e.code, weil ⌥ die Zeichen verändert)
function actionFor(e) {
  if (!e.ctrlKey || !e.altKey || e.metaKey) return null;
  const c = e.code;
  if (c === 'Tab') return e.shiftKey ? 'prev' : 'next';
  if (e.shiftKey) return null;
  return ({
    ArrowDown: 'down', ArrowUp: 'up', ArrowLeft: 'left', ArrowRight: 'right',
    Enter: 'activate', NumpadEnter: 'activate', Space: 'activate',
    KeyK: 'menu', Escape: 'escape', Period: 'escape',
    Digit0: 'home', Digit1: 'sidebar', Digit2: 'content', Digit3: 'topbar',
    KeyN: 'newNote', KeyF: 'search', KeyS: 'toggleSidebar', KeyM: 'mode'
  })[c] || null;
}

export function installKeyNav() {
  // Vor allen anderen Handlern (Editor, Menüs): ⌃⌥-Befehle gehören der Steuerung
  window.addEventListener('keydown', (e) => {
    if (e.isComposing) return;
    const name = actionFor(e);
    if (!name) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    keyAction(name, 'key');
  }, true);
  window.HeftKeys = { action: (n) => keyAction(n, 'app') };
  // ⌘Enter im Dialog: Hauptknopf
  window.addEventListener('keydown', (e) => {
    if (e.defaultPrevented || e.key !== 'Enter' || !(e.metaKey || e.ctrlKey) || e.altKey) return;
    const a = document.activeElement;
    const ov = a && a.closest && a.closest('.overlay');
    const primary = ov && ov.querySelector('.dialog-foot .btn.primary');
    if (primary) { e.preventDefault(); primary.click(); }
  });
  document.addEventListener('focusin', (e) => {
    const t = e.target;
    lastFocus = t;
    if (t.closest && t.closest('.blocks') && t.matches('[contenteditable="true"], math-field, textarea')) lastText = t;
    const rc = t.matches && rowClass(t);
    if (rc) lastRow.set(listOf(t), t);
  });
  // Antippen/Klicken: Fokusring wieder aus
  document.addEventListener('pointerdown', (e) => { if (e.isTrusted) docRoot().classList.remove('kb-nav'); }, true);
  // Viele iPad-Tastaturen haben keine Escape-Taste: ⌘. gilt wie Escape
  document.addEventListener('keydown', (e) => {
    if (e.key !== '.' || !e.metaKey || e.ctrlKey || e.altKey || e.shiftKey) return;
    e.preventDefault();
    e.stopPropagation();
    replay('Escape');
  }, true);
}

// Für Menüs/Popovers: per Tastatur geöffnet?
export const usingKeyboard = () => typeof document !== 'undefined' && docRoot().classList.contains('kb-nav');
