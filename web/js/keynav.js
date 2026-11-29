// Bedienung nur mit der Tastatur (iPad mit Hardware-Tastatur, Mac, Browser).
//
// WebKit springt mit Tab von sich aus nur zwischen Textfeldern; Knöpfe,
// Seitenleiste und Karten bleiben unerreichbar (auf dem iPad gibt es dafür
// keine Einstellung, die ohne Umwege hilft). Darum übernimmt Heft das selbst:
//
//   Tab / ⇧Tab        nächstes / voriges Bedienelement (Seitenleiste →
//                     Kopfzeile → Inhalt); in Dialogen und Popovers bleibt der
//                     Fokus darin. Im Eintragstext rückt Tab weiterhin ein –
//                     Escape (zweimal) verlässt den Text, dann gilt Tab wieder.
//   ⌃Tab / ⌃⇧Tab      nächster / voriger Bereich
//   ↑ ↓ (Pos1/Ende)   in Listen (Seitenleiste, Ordnerwahl …) von Zeile zu Zeile
//   → ←               Ordner auf- und zuklappen bzw. zum übergeordneten Ordner
//   Enter / Leertaste  auslösen
//   ⌥Enter            Kontextmenü des Elements (in der Blockauswahl: Blockmenü)
//   ⌘Enter            in Dialogen: Hauptknopf
//   ⌘.                wie Escape (iPad-Tastaturen ohne Escape-Taste)
//
// Der Fokusring erscheint nur, solange man mit der Tastatur arbeitet
// (Klasse kb-nav), und verschwindet beim nächsten Antippen oder Klicken.

import { isPad, call } from './bridge.js';

// Elemente, die man auch ohne eigenes tabindex anspringen kann
const NATIVE = 'button, a[href], input:not([type="hidden"]), select, textarea, [contenteditable="true"], math-field, [tabindex]';
// Klickbare <div>/<span> der Oberfläche
const CLICK = '.tree-row, .side-item, .dt-status, .home-card, .crumb.dim, .gp-row, .filing-row, .tag-chip, .lp-chip, .lp-crumb';
// Listen: nur eine Zeile je Liste ist Tab-Halt, dazwischen geht es mit den Pfeiltasten
const ROVING = '.tree-row, .gp-row, .filing-row, .move-row, .db-row, .lp-row';
// Teile, die selbst keine Halte bekommen (der Eintragstext zählt als ein Halt)
const SKIP = '.blocks, .doc-footnotes, .tree-row, .tooltip, .toast, .math-kbd, .sidebar.collapsed, [inert], [aria-hidden="true"]';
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

function moveRegion(back) {
  const names = Object.keys(REGIONS).filter(n => { const r = document.querySelector(REGIONS[n]); return r && visible(r) && candidates(r).length; });
  if (!names.length) return;
  const a = document.activeElement;
  let i = names.findIndex(n => document.querySelector(REGIONS[n]).contains(a));
  i = i < 0 ? (back ? names.length - 1 : 0) : (i + (back ? -1 : 1) + names.length) % names.length;
  focusRegion(names[i]);
}

function clickEl(el) {
  el.click();
}

// Pfeiltasten in Listen
function rowKey(e, el, rc) {
  const g = listOf(el);
  const rows = rowsIn(g, rc);
  const i = rows.indexOf(el);
  const go = (j) => { j = Math.max(0, Math.min(rows.length - 1, j)); if (rows[j]) focusEl(rows[j]); };
  const isTree = el.matches('.tree-row, .filing-row');
  const tw = isTree && el.querySelector('.twisty:not(.empty)');
  switch (e.key) {
    case 'ArrowDown': go(i + 1); return true;
    case 'ArrowUp': go(i - 1); return true;
    case 'Home': go(0); return true;
    case 'End': go(rows.length - 1); return true;
    case 'ArrowRight':
      if (!isTree) return false;
      if (tw && !tw.classList.contains('open')) { refocusAfter(el, () => tw.click()); return true; }
      if (tw) go(i + 1);
      return true;
    case 'ArrowLeft': {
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

function onKey(e) {
  if (e.defaultPrevented || e.isComposing) return;
  const a = document.activeElement;
  const mod = e.metaKey || e.ctrlKey;

  if (e.key === 'Tab' && !e.metaKey && !e.altKey && !e.ctrlKey) {
    e.preventDefault();
    markKeyboard();
    moveTab(e.shiftKey);
    return;
  }
  if (!a || a === document.body) return;

  // ⌘Enter im Dialog: Hauptknopf
  if (e.key === 'Enter' && mod && !e.altKey) {
    const ov = a.closest('.overlay');
    const primary = ov && ov.querySelector('.dialog-foot .btn.primary');
    if (primary) { e.preventDefault(); primary.click(); }
    return;
  }

  if (mod || e.altKey) return;

  const rc = rowClass(a);
  if (rc && rowKey(e, a, rc)) { e.preventDefault(); markKeyboard(); return; }

  if ((e.key === 'Enter' || e.key === ' ') && !a.matches(TEXTY)) {
    // Knöpfe und klickbare Zeilen auslösen (bei <div> tut WebKit das nicht von selbst)
    if (a.matches('button, a[href], [role="button"], [role="menuitem"], [role="tab"], ' + CLICK + ', ' + ROVING) || a.dataset.kbStop) {
      if (a.matches('select')) return;
      e.preventDefault();
      markKeyboard();
      // Zeilen der Seitenleiste werden beim Öffnen oft neu gebaut: Fokus behalten
      if (a.matches('.tree-row')) refocusAfter(a, () => clickEl(a), true);
      else clickEl(a);
    }
  }
}

// iPad: iPadOS gibt Tab nicht an die Seite weiter (es braucht die Taste für den
// eigenen Fokus). Die App fängt Tab darum ab und ruft HeftKeys.tab auf; hier wird
// daraus wieder ein Tastendruck an derselben Stelle (Editor rückt ein, sonst
// springt der Fokus). Kommt die echte Taste doch noch an, zählt sie nicht doppelt.
let bridgedTabAt = 0, realTabAt = 0;
function bridgedTab(shift, ctrl) {
  if (performance.now() - realTabAt < 200) return;
  bridgedTabAt = performance.now();
  const t = document.activeElement || document.body;
  t.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', code: 'Tab', keyCode: 9, shiftKey: !!shift, ctrlKey: !!ctrl, bubbles: true, cancelable: true, composed: true }));
}

export function installKeyNav() {
  window.HeftKeys = { tab: bridgedTab };
  window.addEventListener('keydown', (e) => {
    if (e.key !== 'Tab' || !e.isTrusted) return;
    if (performance.now() - bridgedTabAt < 200) { e.preventDefault(); e.stopImmediatePropagation(); return; }
    realTabAt = performance.now();
  }, true);
  // Nach allen anderen Tastatur-Handlern (Editor, Menüs, Bildeditor): wer eine
  // Taste selbst braucht, ruft preventDefault/stopPropagation auf.
  window.addEventListener('keydown', onKey);
  document.addEventListener('focusin', (e) => {
    const t = e.target;
    lastFocus = t;
    if (t.closest && t.closest('.blocks') && t.matches('[contenteditable="true"], math-field, textarea')) lastText = t;
    const rc = t.matches && rowClass(t);
    if (rc) lastRow.set(listOf(t), t);
  });
  // Antippen/Klicken: Fokusring wieder aus
  document.addEventListener('pointerdown', (e) => { if (e.isTrusted) docRoot().classList.remove('kb-nav'); }, true);
  // ⌃Tab: Bereich wechseln – vor dem Editor, der Tab sonst zum Einrücken nimmt
  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Tab' || !e.ctrlKey || e.metaKey || e.altKey) return;
    e.preventDefault();
    e.stopPropagation();
    markKeyboard();
    moveRegion(e.shiftKey);
  }, true);
  // ⌥Enter (auch Kontextmenü-Taste, ⇧F10): Menü des fokussierten Elements –
  // vor dem Editor, der Enter in der Blockauswahl sonst zum Bearbeiten nimmt
  document.addEventListener('keydown', (e) => {
    const menuKey = (e.key === 'Enter' && e.altKey && !e.metaKey && !e.ctrlKey) || e.key === 'ContextMenu' || (e.key === 'F10' && e.shiftKey);
    if (!menuKey || e.isComposing) return;
    const a = document.activeElement;
    if (!a || a === document.body || a.matches(TEXTY)) return;
    if (contextMenuOf(a)) { e.preventDefault(); e.stopPropagation(); markKeyboard(); }
  }, true);
  // Viele iPad-Tastaturen (Magic Keyboard, Smart Keyboard) haben keine Escape-Taste:
  // ⌘. gilt wie Escape – wie in den Apps von Apple
  document.addEventListener('keydown', (e) => {
    if (e.key !== '.' || !e.metaKey || e.ctrlKey || e.altKey || e.shiftKey) return;
    e.preventDefault();
    e.stopPropagation();
    const t = document.activeElement || document.body;
    t.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', keyCode: 27, bubbles: true, cancelable: true, composed: true }));
  }, true);
  document.addEventListener('keydown', (e) => {
    if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Home', 'End', 'Escape'].includes(e.key) && !(e.target && e.target.closest && e.target.closest(TEXTY))) markKeyboard();
  }, true);
}

// Für Menüs/Popovers: per Tastatur geöffnet?
export const usingKeyboard = () => typeof document !== 'undefined' && docRoot().classList.contains('kb-nav');
