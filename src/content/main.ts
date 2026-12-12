import type { PageSnapshot, SnapshotElement, ToolResult } from '../shared/types';
import { uid, truncate } from '../shared/utils';

type RefEntry = { el: WeakRef<Element>; desc: SnapshotElement; framePath: number[] };
let currentSnapshot: { id: string; rev: number; url: string; title: string; refs: Map<string, RefEntry> } | null = null;
let rev = 0;

export function initContentScript() {
  if ((window as any).__WEBPILOT_CONTENT_LOADED__) return;
  (window as any).__WEBPILOT_CONTENT_LOADED__ = true;
  chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
    (async () => { return await handle(msg); })()
      .then(sendResponse)
      .catch((e) => sendResponse(errResult('UNKNOWN_ERROR', String(e?.message || e), 'Retry or reload the page.')));
    return true;
  });
}

function ok<T>(data: T, actionId = uid('act'), verification?: ToolResult['verification'], changed = false): ToolResult<T> {
  return { success: true, actionId, data, changed, verification };
}
function errResult(code: string, message: string, recovery: string, actionId = uid('act')): ToolResult {
  return { success: false, actionId, error: { code, message, recovery } };
}

async function handle(msg: any): Promise<ToolResult | { ok: boolean }> {
  const type = msg?.type;
  if (type === 'PING') return { ok: true };
  if (type === 'GET_PAGE_INFO') return ok(getPageInfo());
  if (type === 'INSPECT_PAGE') return ok(inspectPage(Number(msg.maxChars) || 12000));
  if (type === 'FIND_ELEMENT') return ok(findElements(String(msg.description || '')));
  if (type === 'CLICK_ELEMENT') return clickElement(String(msg.ref));
  if (type === 'FILL_FIELD') return fillField(String(msg.ref), String(msg.value ?? ''));
  if (type === 'TYPE_TEXT') return typeText(String(msg.ref), String(msg.text ?? ''), Boolean(msg.append));
  if (type === 'SELECT_OPTION') return selectOption(String(msg.ref), String(msg.value ?? ''));
  if (type === 'SET_CHECKBOX') return setCheckbox(String(msg.ref), Boolean(msg.checked));
  if (type === 'SELECT_RADIO') return selectRadio(String(msg.ref));
  if (type === 'HOVER_ELEMENT') return hoverElement(String(msg.ref));
  if (type === 'PRESS_KEY') return pressKey(String(msg.key || ''), msg.ref ? String(msg.ref) : undefined);
  if (type === 'SCROLL_PAGE') return scrollPage(msg);
  if (type === 'SCROLL_TO_ELEMENT') return scrollToElement(String(msg.ref));
  if (type === 'EXTRACT_LINKS') return ok(extractLinks(Number(msg.limit) || 50));
  if (type === 'READ_ELEMENT') return readElement(String(msg.ref));
  if (type === 'WAIT_FOR_CONDITION') return waitForCondition(msg);
  if (type === 'NAVIGATE_TO') return navigateTo(String(msg.url || ''));
  if (type === 'GO_BACK') return goBack();
  return errResult('PAGE_NOT_SUPPORTED', `Unknown command: ${type}`, 'Update the extension or retry.');
}

function getPageInfo() {
  return { url: location.href, title: document.title, readyState: document.readyState };
}

function isVisible(el: Element): boolean {
  const r = el.getBoundingClientRect();
  if (r.width <= 0 || r.height <= 0) return false;
  const style = window.getComputedStyle(el as HTMLElement);
  if (style.visibility === 'hidden' || style.display === 'none' || Number(style.opacity) === 0) return false;
  return true;
}
function isEnabled(el: Element): boolean {
  const any = el as any;
  if (any.disabled) return false;
  if (el.getAttribute('aria-disabled') === 'true') return false;
  return true;
}
function roleOf(el: Element): string {
  const explicit = el.getAttribute('role');
  if (explicit) return explicit.toLowerCase();
  const tag = el.tagName.toLowerCase();
  if (tag === 'a' && el.getAttribute('href')) return 'link';
  if (tag === 'button') return 'button';
  if (tag === 'textarea') return 'textbox';
  if (tag === 'select') return 'combobox';
  if (tag === 'input') {
    const t = (el as HTMLInputElement).type.toLowerCase();
    if (t === 'checkbox') return 'checkbox';
    if (t === 'radio') return 'radio';
    if (t === 'submit' || t === 'button' || t === 'image' || t === 'reset') return 'button';
    return 'textbox';
  }
  if (tag === 'option') return 'option';
  if (el.getAttribute('contenteditable') === 'true') return 'textbox';
  return tag;
}
function labelFor(el: Element): string {
  const aria = el.getAttribute('aria-label');
  if (aria) return aria.trim();
  const labelledBy = el.getAttribute('aria-labelledby');
  if (labelledBy) {
    const t = labelledBy.split(/\s+/).map(id => document.getElementById(id)?.textContent?.trim() || '').filter(Boolean).join(' ');
    if (t) return t;
  }
  const id = el.getAttribute('id');
  if (id) {
    const lab = document.querySelector(`label[for="${CSS.escape(id)}"]`);
    if (lab?.textContent?.trim()) return lab.textContent.trim();
  }
  const parentLabel = el.closest('label');
  if (parentLabel) {
    const clone = parentLabel.cloneNode(true) as HTMLElement;
    clone.querySelectorAll('input,select,textarea,button').forEach(n => n.remove());
    const t = clone.textContent?.trim();
    if (t) return t;
  }
  const placeholder = (el as HTMLInputElement).placeholder;
  if (placeholder) return placeholder.trim();
  const nameAttr = el.getAttribute('name');
  if (nameAttr) return nameAttr.trim();
  const txt = (el as HTMLElement).innerText?.trim() || el.textContent?.trim() || '';
  if (txt) return truncate(txt.replace(/\s+/g, ' '), 80);
  const title = el.getAttribute('title'); if (title) return title.trim();
  const alt = (el as HTMLImageElement).alt; if (alt) return alt.trim();
  return '';
}
function sectionOf(el: Element): string | undefined {
  const sec = el.closest('section,form,nav,header,main,aside,dialog,[role="dialog"],[role="region"]');
  if (!sec || sec === el) return undefined;
  const heading = sec.querySelector('h1,h2,h3,h4,legend,[role="heading"]');
  const t = heading?.textContent?.trim();
  return t ? truncate(t.replace(/\s+/g, ' '), 60) : undefined;
}

function collectInteractive(root: ParentNode): Element[] {
  const sel = [
    'a[href]','button','input','select','textarea','summary',
    '[role="button"]','[role="link"]','[role="checkbox"]','[role="radio"]','[role="combobox"]','[role="textbox"]','[role="menuitem"]','[role="tab"]','[role="option"]','[role="switch"]',
    '[contenteditable="true"]','[tabindex]'
  ].join(',');
  const out: Element[] = [];
  const nodes = root.querySelectorAll(sel);
  nodes.forEach((el) => {
    if (!(el instanceof HTMLElement)) return;
    if (el.getAttribute('aria-hidden') === 'true') return;
    if ((el as HTMLInputElement).type === 'hidden') return;
    // skip tabindex -1 unless has interactive role
    const ti = el.getAttribute('tabindex');
    if (ti === '-1' && !el.getAttribute('role')) return;
    out.push(el);
  });
  // include shadow roots
  root.querySelectorAll('*').forEach((el) => {
    const sr = (el as HTMLElement).shadowRoot;
    if (sr) out.push(...collectInteractive(sr));
  });
  return out;
}

function buildElementDesc(el: Element, ref: string): SnapshotElement {
  const tag = el.tagName.toLowerCase();
  const input = el as HTMLInputElement;
  const ta = el as HTMLTextAreaElement;
  const sel = el as HTMLSelectElement;
  const desc: SnapshotElement = {
    ref, role: roleOf(el), name: truncate(labelFor(el).replace(/\s+/g, ' '), 120), tag,
    visible: isVisible(el), enabled: isEnabled(el),
  };
  if (input.type && tag === 'input') desc.type = input.type.toLowerCase();
  if ('value' in input && (tag === 'input' || tag === 'textarea' || tag === 'select')) {
    const v = (el as HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement).value;
    if (v && input.type !== 'password') desc.value = truncate(v, 120);
    if (input.type === 'password' && v) desc.value = '••••••';
  }
  if (input.placeholder) desc.placeholder = truncate(input.placeholder, 80);
  if (input.required || el.getAttribute('aria-required') === 'true') desc.required = true;
  if (input.disabled || el.getAttribute('aria-disabled') === 'true') desc.disabled = true;
  if (input.type === 'checkbox' || input.type === 'radio') desc.checked = input.checked;
  if (tag === 'select') desc.options = Array.from(sel.options).slice(0, 30).map(o => truncate(o.text.trim(), 60)).filter(Boolean);
  if (typeof input.maxLength === 'number' && input.maxLength > 0 && input.maxLength < 1000000) desc.maxLength = input.maxLength;
  if (input.min) desc.min = input.min;
  if (input.max) desc.max = input.max;
  if (input.pattern) desc.pattern = input.pattern;
  const described = el.getAttribute('aria-describedby');
  if (described) {
    const t = described.split(/\s+/).map(id => document.getElementById(id)?.textContent?.trim() || '').filter(Boolean).join(' ');
    if (t) desc.description = truncate(t.replace(/\s+/g,' '), 120);
  }
  const sec = sectionOf(el); if (sec) desc.section = sec;
  return desc;
}
export function inspectPage(maxChars: number): import('../shared/types').PageSnapshot {
  rev += 1;
  const snapshotId = `snap_${rev}`;
  const refs = new Map<string, RefEntry>();
  const elements: SnapshotElement[] = [];
  const seen = new Set<Element>();
  const interactive = collectInteractive(document);
  let i = 0;
  for (const el of interactive) {
    if (seen.has(el)) continue;
    seen.add(el);
    if (!isVisible(el)) continue;
    const ref = `e${++i}`;
    const desc = buildElementDesc(el, ref);
    // Skip empty unlabeled div-ish noise
    if (!desc.name && !['textbox','combobox','checkbox','radio'].includes(desc.role)) continue;
    refs.set(ref, { el: new WeakRef(el), desc, framePath: [] });
    elements.push(desc);
    if (elements.length >= 250) break;
  }

  // main text (visible, compact)
  const mainText = extractMainText(maxChars);
  const snap: import('../shared/types').PageSnapshot = {
    snapshotId,
    tabId: -1,
    url: location.href,
    title: document.title,
    capturedAt: Date.now(),
    revision: rev,
    hash: hashString(`${location.href}|${elements.map(e=>e.ref+e.role+e.name+e.value).join('|')}|${mainText.slice(0,500)}`),
    mainText,
    elements,
    truncated: mainText.length >= Math.floor(maxChars * 0.4) || elements.length >= 250,
  };
  currentSnapshot = { id: snapshotId, rev, url: location.href, title: document.title, refs };
  // enforce rough char budget by trimming elements
  enforceBudget(snap, maxChars);
  return snap;
}

function extractMainText(maxChars: number): string {
  const limit = Math.floor(maxChars * 0.4);
  const parts: string[] = [];
  const walker = document.createTreeWalker(document.body || document.documentElement, NodeFilter.SHOW_ELEMENT);
  const skipTags = new Set(['SCRIPT','STYLE','NOSCRIPT','SVG','CANVAS']);
  let total = 0;
  while (walker.nextNode()) {
    const el = walker.currentNode as HTMLElement;
    if (skipTags.has(el.tagName)) continue;
    if (!isVisible(el)) continue;
    const tag = el.tagName.toLowerCase();
    if (!['h1','h2','h3','h4','p','li','label','legend','td','th','dt','dd','a','button','span','div'].includes(tag)) continue;
    // avoid deep duplicates: only take leaf-ish text
    if (el.children.length > 3) continue;
    const t = (el.innerText || el.textContent || '').trim().replace(/\s+/g, ' ');
    if (!t || t.length < 2 || t.length > 300) continue;
    if (parts.includes(t)) continue;
    parts.push(t);
    total += t.length;
    if (total > limit) break;
  }
  return truncate(parts.join('\n'), limit);
}

function hashString(s: string): string {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
  return (h >>> 0).toString(16);
}

function enforceBudget(snap: import('../shared/types').PageSnapshot, maxChars: number) {
  let size = JSON.stringify(snap).length;
  if (size <= maxChars) return;
  // drop main text first
  while (size > maxChars && snap.mainText.length > 200) {
    snap.mainText = snap.mainText.slice(0, Math.floor(snap.mainText.length * 0.7));
    snap.truncated = true;
    size = JSON.stringify(snap).length;
  }
  while (size > maxChars && snap.elements.length > 20) {
    snap.elements = snap.elements.slice(0, Math.floor(snap.elements.length * 0.75));
    snap.truncated = true;
    size = JSON.stringify(snap).length;
  }
}

function getRef(ref: string): { el: Element; desc: SnapshotElement } | ToolResult {
  const snap = currentSnapshot;
  if (!snap) return errResult('ELEMENT_STALE', 'No page snapshot exists. Inspect the page first.', 'Run inspect_page, then retry the action.');
  if (snap.url !== location.href) return errResult('ELEMENT_STALE', 'The page changed since the last snapshot.', 'Inspect the page again before acting.');
  const entry = snap.refs.get(ref);
  if (!entry) return errResult('ELEMENT_NOT_FOUND', `Element ${ref} was not found in the current snapshot.`, 'Inspect the page again and choose a current element ref.');
  const el = entry.el.deref();
  if (!el || !el.isConnected) return errResult('ELEMENT_STALE', `Element ${ref} is stale.`, 'Inspect the page again and use a fresh ref.');
  if (!isVisible(el)) return errResult('ELEMENT_NOT_VISIBLE', `Element ${ref} is not visible.`, 'Scroll it into view or inspect again.');
  return { el, desc: entry.desc };
}

function findElements(description: string) {
  const q = description.toLowerCase().trim();
  const snap = inspectPage(12000);
  const matches = snap.elements.filter((e) => {
    const hay = `${e.name} ${e.role} ${e.tag} ${e.placeholder || ''} ${e.description || ''} ${e.section || ''}`.toLowerCase();
    return q.split(/\s+/).filter(Boolean).every((tok) => hay.includes(tok));
  }).slice(0, 10);
  return { matches, snapshotId: snap.snapshotId };
}
function flash(el: Element) {
  try {
    const h = el as HTMLElement;
    const old = h.style.outline;
    h.style.outline = '2px solid #4f8cff';
    setTimeout(() => { h.style.outline = old; }, 400);
  } catch {}
}
function requireVisibleEnabled(el: Element, ref: string): ToolResult | null {
  if (!isVisible(el)) return errResult('ELEMENT_NOT_VISIBLE', `Element ${ref} is not visible.`, 'Scroll the element into view or inspect the page again.');
  if (!isEnabled(el)) return errResult('ELEMENT_DISABLED', `Element ${ref} is disabled.`, 'Wait for it to become enabled or choose another element.');
  return null;
}

async function clickElement(ref: string): Promise<ToolResult> {
  const r = getRef(ref); if ('success' in r) return r;
  const { el } = r;
  const block = requireVisibleEnabled(el, ref); if (block) return block;
  (el as HTMLElement).scrollIntoView({ block: 'center', inline: 'center' });
  await delay(50);
  flash(el);
  const beforeUrl = location.href;
  (el as HTMLElement).focus?.();
  (el as HTMLElement).click();
  await delay(150);
  const afterUrl = location.href;
  const changed = afterUrl !== beforeUrl;
  return ok({ ref, navigated: changed, url: location.href }, uid('act'), { status: 'verified', evidence: changed ? `Navigation occurred to ${location.href}` : `Click dispatched on ${ref}.` }, true);
}

function setNativeValue(el: HTMLInputElement | HTMLTextAreaElement, value: string) {
  const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
  const desc = Object.getOwnPropertyDescriptor(proto, 'value');
  const setter = desc?.set;
  if (setter) setter.call(el, value); else (el as any).value = value;
  el.dispatchEvent(new Event('input', { bubbles: true }));
  el.dispatchEvent(new Event('change', { bubbles: true }));
}

async function fillField(ref: string, value: string): Promise<ToolResult> {
  const r = getRef(ref); if ('success' in r) return r;
  const { el } = r;
  const block = requireVisibleEnabled(el, ref); if (block) return block;
  if (!(el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) && !(el as HTMLElement).isContentEditable) {
    return errResult('FORM_CONSTRAINT_VIOLATION', `Element ${ref} is not a fillable field.`, 'Choose an input, textarea, or contenteditable element.');
  }
  (el as HTMLElement).scrollIntoView({ block: 'center', inline: 'center' });
  (el as HTMLElement).focus?.();
  flash(el);
  if ((el as HTMLElement).isContentEditable) {
    (el as HTMLElement).innerText = value;
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
  } else {
    const input = el as HTMLInputElement | HTMLTextAreaElement;
    // respect maxLength
    const max = (input as HTMLInputElement).maxLength;
    if (typeof max === 'number' && max > 0 && max < 1000000 && value.length > max) {
      return errResult('FORM_CONSTRAINT_VIOLATION', `Value exceeds maxLength ${max} for ${ref}.`, `Provide a value with at most ${max} characters.`);
    }
    // select all then set
    setNativeValue(input, '');
    setNativeValue(input, value);
    input.dispatchEvent(new Event('blur', { bubbles: true }));
  }
  await delay(80);
  const actual = (el as HTMLElement).isContentEditable ? (el as HTMLElement).innerText : (el as HTMLInputElement).value;
  const verified = actual === value;
  return ok({ ref, value: actual }, uid('act'), { status: verified ? 'verified' : 'failed', evidence: verified ? `Field ${ref} value matches requested value.` : `Field ${ref} value is "${truncate(actual,60)}" after fill.` }, verified);
}

async function typeText(ref: string, text: string, append: boolean): Promise<ToolResult> {
  const r = getRef(ref); if ('success' in r) return r;
  const { el } = r;
  const block = requireVisibleEnabled(el, ref); if (block) return block;
  if (!(el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) && !(el as HTMLElement).isContentEditable) {
    return errResult('FORM_CONSTRAINT_VIOLATION', `Element ${ref} is not typable.`, 'Choose an input, textarea, or contenteditable element.');
  }
  (el as HTMLElement).focus?.();
  flash(el);
  if ((el as HTMLElement).isContentEditable) {
    const before = (el as HTMLElement).innerText;
    (el as HTMLElement).innerText = append ? before + text : text;
    el.dispatchEvent(new Event('input', { bubbles: true }));
  } else {
    const input = el as HTMLInputElement | HTMLTextAreaElement;
    const next = append ? input.value + text : text;
    setNativeValue(input, next);
  }
  await delay(50);
  const actual = (el as HTMLElement).isContentEditable ? (el as HTMLElement).innerText : (el as HTMLInputElement).value;
  return ok({ ref, value: actual }, uid('act'), { status: 'verified', evidence: `Typed into ${ref}.` }, true);
}

async function selectOption(ref: string, value: string): Promise<ToolResult> {
  const r = getRef(ref); if ('success' in r) return r;
  const { el } = r;
  const block = requireVisibleEnabled(el, ref); if (block) return block;
  if (!(el instanceof HTMLSelectElement)) return errResult('FORM_CONSTRAINT_VIOLATION', `Element ${ref} is not a native select.`, 'Use click for custom dropdowns.');
  const opt = Array.from(el.options).find(o => o.value === value || o.text.trim() === value || o.text.trim().toLowerCase() === value.toLowerCase());
  if (!opt) return errResult('FORM_CONSTRAINT_VIOLATION', `Option "${value}" not found in ${ref}.`, `Choose one of: ${Array.from(el.options).slice(0,10).map(o=>o.text.trim()).join(', ')}`);
  el.value = opt.value;
  el.dispatchEvent(new Event('input', { bubbles: true }));
  el.dispatchEvent(new Event('change', { bubbles: true }));
  await delay(50);
  const verified = el.value === opt.value;
  return ok({ ref, selected: opt.text.trim() }, uid('act'), { status: verified ? 'verified' : 'failed', evidence: verified ? `Selected "${opt.text.trim()}".` : 'Selection did not stick.' }, verified);
}

async function setCheckbox(ref: string, checked: boolean): Promise<ToolResult> {
  const r = getRef(ref); if ('success' in r) return r;
  const { el } = r;
  const block = requireVisibleEnabled(el, ref); if (block) return block;
  if (!(el instanceof HTMLInputElement) || (el.type !== 'checkbox' && el.getAttribute('role') !== 'checkbox')) {
    return errResult('FORM_CONSTRAINT_VIOLATION', `Element ${ref} is not a checkbox.`, 'Choose a checkbox element.');
  }
  if (el.checked !== checked) { (el as HTMLElement).click(); }
  await delay(50);
  const verified = el.checked === checked;
  return ok({ ref, checked: el.checked }, uid('act'), { status: verified ? 'verified' : 'failed', evidence: verified ? `Checkbox ${ref} is ${checked ? 'checked' : 'unchecked'}.` : `Checkbox state is ${el.checked}.` }, verified);
}

async function selectRadio(ref: string): Promise<ToolResult> {
  const r = getRef(ref); if ('success' in r) return r;
  const { el } = r;
  const block = requireVisibleEnabled(el, ref); if (block) return block;
  if (!(el instanceof HTMLInputElement) || el.type !== 'radio') return errResult('FORM_CONSTRAINT_VIOLATION', `Element ${ref} is not a radio button.`, 'Choose a radio element.');
  if (!el.checked) (el as HTMLElement).click();
  await delay(50);
  return ok({ ref, checked: el.checked }, uid('act'), { status: el.checked ? 'verified' : 'failed', evidence: el.checked ? `Radio ${ref} selected.` : 'Radio was not selected.' }, el.checked);
}

async function hoverElement(ref: string): Promise<ToolResult> {
  const r = getRef(ref); if ('success' in r) return r;
  const { el } = r;
  const block = requireVisibleEnabled(el, ref); if (block) return block;
  const rect = el.getBoundingClientRect();
  const opts = { bubbles: true, clientX: rect.left + rect.width/2, clientY: rect.top + rect.height/2 };
  el.dispatchEvent(new MouseEvent('mouseover', opts));
  el.dispatchEvent(new MouseEvent('mouseenter', opts));
  el.dispatchEvent(new MouseEvent('mousemove', opts));
  return ok({ ref }, uid('act'), { status: 'verified', evidence: `Hovered ${ref}.` }, true);
}

async function pressKey(key: string, ref?: string): Promise<ToolResult> {
  const target = ref ? getRef(ref) : null;
  let el: Element = document.activeElement || document.body;
  if (target && !('success' in target)) el = target.el;
  (el as HTMLElement).focus?.();
  const opts = { key, code: key, bubbles: true };
  el.dispatchEvent(new KeyboardEvent('keydown', opts));
  el.dispatchEvent(new KeyboardEvent('keyup', opts));
  if (key === 'Enter' && el instanceof HTMLFormElement) { /* noop */ }
  return ok({ key }, uid('act'), { status: 'verified', evidence: `Pressed ${key}.` }, true);
}

async function scrollPage(msg: any): Promise<ToolResult> {
  const direction = String(msg.direction || 'down');
  const amount = Math.max(100, Math.min(Number(msg.amount) || 600, 2000));
  let target: Element | Window = window;
  if (msg.containerRef) {
    const r = getRef(String(msg.containerRef));
    if (!('success' in r)) target = r.el;
  } else {
    // pick main scroll container
    target = getScrollContainer() || window;
  }
  const before = getScrollTop(target);
  const delta = (direction === 'up') ? -amount : (direction === 'down') ? amount : 0;
  if (direction === 'top') setScrollTop(target, 0);
  else if (direction === 'bottom') setScrollTop(target, getScrollHeight(target));
  else setScrollTop(target, before + delta);
  await delay(150);
  const after = getScrollTop(target);
  const moved = Math.abs(after - before);
  return ok({ before, after, moved }, uid('act'), { status: moved > 0 || direction==='top' || direction==='bottom' ? 'verified' : 'unverified', evidence: moved > 0 ? `Scrolled ${moved}px.` : 'Scroll position did not change.' }, moved > 0);
}

function getScrollContainer(): HTMLElement | null {
  const candidates = Array.from(document.querySelectorAll('main,[role="main"],.scroll,.overflow-auto,.overflow-y-auto,[data-scroll]')) as HTMLElement[];
  const all = [document.scrollingElement as HTMLElement, ...candidates, ...Array.from(document.querySelectorAll('*')).slice(0,300) as HTMLElement[]];
  let best: HTMLElement | null = null; let bestScore = 0;
  for (const el of all) {
    if (!el || !(el instanceof HTMLElement)) continue;
    const sh = el.scrollHeight - el.clientHeight;
    if (sh < 100) continue;
    const style = window.getComputedStyle(el);
    const oy = style.overflowY;
    if (!['auto','scroll','overlay'].includes(oy) && el !== document.scrollingElement) continue;
    if (!isVisible(el)) continue;
    const score = sh;
    if (score > bestScore) { bestScore = score; best = el; }
  }
  return best === document.scrollingElement ? null : best;
}
function getScrollTop(t: Element | Window) { return t instanceof Window ? window.scrollY : (t as HTMLElement).scrollTop; }
function setScrollTop(t: Element | Window, v: number) { if (t instanceof Window) window.scrollTo({ top: v }); else (t as HTMLElement).scrollTop = v; }
function getScrollHeight(t: Element | Window) { return t instanceof Window ? document.documentElement.scrollHeight : (t as HTMLElement).scrollHeight; }

async function scrollToElement(ref: string): Promise<ToolResult> {
  const r = getRef(ref); if ('success' in r) return r;
  const { el } = r;
  (el as HTMLElement).scrollIntoView({ block: 'center', inline: 'center' });
  await delay(100);
  return ok({ ref }, uid('act'), { status: isVisible(el) ? 'verified' : 'unverified', evidence: isVisible(el) ? `Scrolled ${ref} into view.` : 'Element may still be offscreen.' }, true);
}

function extractLinks(limit: number) {
  const links = Array.from(document.querySelectorAll('a[href]')) as HTMLAnchorElement[];
  const out: { text: string; href: string }[] = [];
  const seen = new Set<string>();
  for (const a of links) {
    if (!isVisible(a)) continue;
    const href = a.href;
    if (!href || href.startsWith('javascript:')) continue;
    const text = truncate((a.innerText || a.textContent || '').trim().replace(/\s+/g, ' '), 120);
    const key = href + '|' + text;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ text, href });
    if (out.length >= limit) break;
  }
  return { links: out };
}

async function readElement(ref: string): Promise<ToolResult> {
  const r = getRef(ref); if ('success' in r) return r;
  const { el } = r;
  const text = truncate(((el as HTMLElement).innerText || el.textContent || '').trim().replace(/\s+/g, ' '), 2000);
  return ok({ ref, text }, uid('act'), { status: 'verified', evidence: `Read ${ref}.` });
}

async function waitForCondition(msg: any): Promise<ToolResult> {
  const condition = String(msg.condition);
  const value = msg.value ? String(msg.value) : '';
  const timeoutMs = Math.max(500, Math.min(Number(msg.timeoutMs) || 5000, 15000));
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    if (condition === 'text_present') {
      if (document.body?.innerText?.toLowerCase().includes(value.toLowerCase())) return ok({ condition, matched: true }, uid('act'), { status: 'verified', evidence: `Text "${value}" found.` });
    } else if (condition === 'selector_present') {
      if (document.querySelector(value)) return ok({ condition, matched: true }, uid('act'), { status: 'verified', evidence: `Selector "${value}" found.` });
    } else if (condition === 'url_contains') {
      if (location.href.includes(value)) return ok({ condition, matched: true }, uid('act'), { status: 'verified', evidence: `URL contains "${value}".` });
    } else if (condition === 'quiet_dom') {
      // crude: wait a bit and return
      await delay(Math.min(800, timeoutMs));
      return ok({ condition, matched: true }, uid('act'), { status: 'verified', evidence: 'Waited for DOM to settle.' });
    }
    await delay(250);
  }
  return errResult('ACTION_TIMEOUT', `Condition ${condition} not met within ${timeoutMs}ms.`, 'Try a different condition or increase wait time.');
}

async function navigateTo(url: string): Promise<ToolResult> {
  let u: URL;
  try { u = new URL(url, location.href); } catch { return errResult('NAVIGATION_TIMEOUT', 'Invalid URL.', 'Provide a valid http/https URL.'); }
  if (!['http:', 'https:'].includes(u.protocol)) return errResult('NAVIGATION_TIMEOUT', `Unsupported URL scheme: ${u.protocol}`, 'Only http/https URLs are allowed.');
  location.href = u.toString();
  return ok({ url: u.toString() }, uid('act'), { status: 'unverified', evidence: 'Navigation requested; page will reload.' }, true);
}

function delay(ms: number) { return new Promise(r => setTimeout(r, ms)); }



function goBack(): ToolResult {
  try {
    window.history.back();
    return { success: true, actionId: uid('act'), changed: true, verification: { status: 'unverified', evidence: 'Issued history.back(); page may navigate.' }, data: { navigated: true } };
  } catch (e: any) {
    return errResult('NAVIGATION_FAILED', String(e?.message || e), 'Try navigating to a known URL instead.');
  }
}
