import type { CaptureRequest, CaptureResult, CaptureStrategy } from './types';
import { CdpFullPageStrategy } from './cdp-fullpage';
import { innerScrollPage } from './inner-scroll';

/**
 * Embedded-page capture: the page the user reads lives inside an iframe that
 * fills the tab, and the tab's own document does not scroll at all. A Claude
 * artifact (claude.ai/artifact/...) is built this way - the top document is
 * one screen of app chrome with body overflow:hidden, and the artifact runs in
 * a cross-origin frame on claudeusercontent.com. Measured on Adam's Mac
 * 2026-12-03: top document 1289px tall at a 1289px viewport, frame 2560x1244.
 * Every other path measures and scrolls the top document only, so the capture
 * came back one screen tall and said "standard, single-shot".
 *
 * The fix makes the frame as tall as the page inside it, then lets the normal
 * CDP pipeline photograph the now-tall top document:
 *
 *   1. Every frame reports its viewport, its document height and its iframes
 *      (chrome.scripting with allFrames). The chain is followed down from the
 *      top while a frame barely scrolls and one iframe fills most of it - an
 *      artifact can be a frame inside a frame.
 *   2. Innermost first: the frame's own inner scrollers are unrolled (the same
 *      expansion as a top-level app shell), its viewport-unit lengths are
 *      recorded, and its content height is measured.
 *   3. Its iframe element in the parent is held at that height, and every
 *      ancestor that clipped it opens up (the inner-scroll ancestor rules).
 *   4. The frame's viewport is now that tall, so a `height:100vh` hero would
 *      grow with it. Lengths that moved are held at their on-screen values,
 *      then the height is measured again and the iframe re-held until stable.
 *
 * The frame's viewport becomes the whole page, so lazy images and
 * scroll-reveal sections inside it are in view; the top-level reveal pass then
 * scrolls the tall top document past them as well.
 *
 * Every change is undone in a finally, top first. Scripts run through
 * chrome.scripting (not Runtime.evaluate), so they reach cross-origin frames
 * the debugger session cannot, and a frame's CSP does not block them.
 */

// ---------------------------------------------------------------------------
// In-page functions. Each runs via chrome.scripting.executeScript and must
// stay fully self-contained: no outer-scope references survive serialization.
// ---------------------------------------------------------------------------

export interface FrameProbe {
  width: number;
  height: number;
  origin: string;
  docHeight: number;
  frames: { index: number; origin: string; width: number; height: number; share: number }[];
}

function probeFrame(): FrameProbe {
  const docEl = document.scrollingElement || document.documentElement;
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const frames: FrameProbe['frames'] = [];
  Array.from(document.querySelectorAll('iframe')).forEach((frame, index) => {
    const rect = frame.getBoundingClientRect();
    const visW = Math.max(0, Math.min(rect.right, vw) - Math.max(rect.left, 0));
    const visH = Math.max(0, Math.min(rect.bottom, vh) - Math.max(rect.top, 0));
    if (visW === 0 || visH === 0) return;
    let origin = '';
    try {
      const src = frame.getAttribute('src');
      if (src) origin = new URL(src, location.href).origin;
    } catch {
      /* unparseable src - match on size alone */
    }
    frames.push({
      index,
      origin,
      // The frame's viewport is its content box: clientWidth/Height minus padding.
      width: frame.clientWidth,
      height: frame.clientHeight,
      share: (visW * visH) / Math.max(1, vw * vh),
    });
  });
  return {
    width: vw,
    height: vh,
    origin: location.origin,
    docHeight: Math.max(docEl.scrollHeight, document.body ? document.body.scrollHeight : 0),
    frames,
  };
}

type GrowAction = 'grow' | 'restore';

/**
 * Holds iframe #index at `height` px and opens every ancestor that would clip
 * it - the same rules inner-scroll uses for an unrolled scroller's ancestors.
 * Re-runnable with a new height: it updates the hold in place.
 */
function growFrameElement(
  action: GrowAction,
  index: number,
  height: number,
): { ok: boolean; reflowed: number } {
  const STYLE_ID = '__capture_kit_frame_grow__';
  const ATTR = 'data-capture-kit-grow';
  const ATTR_FB = 'data-capture-kit-grow-fb';
  const ATTR_POS = 'data-capture-kit-grow-pos';
  const NOSTYLE = 'data-capture-kit-grow-nostyle';
  const H_VAR = '--capture-kit-grow-h';
  const W_VAR = '--capture-kit-grow-w';
  const X_VAR = '--capture-kit-grow-x';

  const restore = () => {
    document.getElementById(STYLE_ID)?.remove();
    for (const el of Array.from(
      document.querySelectorAll(`[${ATTR}], [${ATTR_FB}], [${ATTR_POS}]`),
    ) as HTMLElement[]) {
      el.removeAttribute(ATTR);
      el.removeAttribute(ATTR_FB);
      el.removeAttribute(ATTR_POS);
      el.style.removeProperty(H_VAR);
      el.style.removeProperty(W_VAR);
      el.style.removeProperty(X_VAR);
      if (el.hasAttribute(NOSTYLE)) {
        el.removeAttribute(NOSTYLE);
        if (!el.getAttribute('style')) el.removeAttribute('style');
      }
    }
  };
  if (action === 'restore') {
    restore();
    return { ok: true, reflowed: 0 };
  }

  const frame = document.querySelectorAll('iframe')[index] as HTMLIFrameElement | undefined;
  if (!frame) return { ok: false, reflowed: 0 };

  // The frame keeps its on-screen width; only its height grows. Its padding
  // and border are added, since the page inside sees the content box.
  const cs = getComputedStyle(frame);
  const extra =
    parseFloat(cs.paddingTop) + parseFloat(cs.paddingBottom) +
    parseFloat(cs.borderTopWidth) + parseFloat(cs.borderBottomWidth);
  const held = height + (cs.boxSizing === 'border-box' ? extra : 0) + 'px';
  const grownOk = () => Math.abs(frame.getBoundingClientRect().height - height) < 2 + extra;

  // Already grown: only the held height changes.
  if (frame.getAttribute(ATTR) === 'frame') {
    frame.style.setProperty(H_VAR, held);
    return { ok: grownOk(), reflowed: 0 };
  }

  restore(); // a capture that died before restoring
  const mark = (el: HTMLElement) => {
    if (!el.hasAttribute('style') && !el.hasAttribute(NOSTYLE)) el.setAttribute(NOSTYLE, '');
  };
  mark(frame);
  frame.style.setProperty(H_VAR, held);
  frame.setAttribute(ATTR, 'frame');
  for (let node = frame.parentElement; node; node = node.parentElement) {
    node.setAttribute(ATTR, 'ancestor');
  }

  // flex:1 1 0px inside a column never takes its size from content (see
  // inner-scroll's columnItems) - flex-basis:auto on the vertical axis only.
  const marked = Array.from(document.querySelectorAll(`[${ATTR}]`)) as HTMLElement[];
  for (const el of marked) {
    const parent = el.parentElement;
    if (!parent) continue;
    const pcs = getComputedStyle(parent);
    if (/flex/.test(pcs.display) && /column/.test(pcs.flexDirection)) el.setAttribute(ATTR_FB, '');
  }

  // A panel pinned with position:absolute; top:0; bottom:0 takes its height
  // from its parent and never the other way round, so it joins the flow for
  // the capture, held at its on-screen width and position (NOBC-166's rule).
  // claude.ai's artifact page pins its <main> exactly like this.
  const positioned: { el: HTMLElement; left: number }[] = [];
  for (const el of marked) {
    const pos = getComputedStyle(el).position;
    if (pos !== 'absolute' && pos !== 'fixed') continue;
    const rect = el.getBoundingClientRect();
    mark(el);
    el.style.setProperty(W_VAR, rect.width + 'px');
    positioned.push({ el, left: rect.left });
  }
  for (const { el } of positioned) el.setAttribute(ATTR_POS, '');

  const style = document.createElement('style');
  style.id = STYLE_ID;
  style.textContent =
    `iframe[${ATTR}="frame"]{height:var(${H_VAR}) !important;min-height:0 !important;` +
    `max-height:none !important;flex:none !important;}` +
    `[${ATTR}="ancestor"]{height:auto !important;max-height:none !important;}` +
    `[${ATTR_FB}]:not(iframe){flex-basis:auto !important;}` +
    `[${ATTR_POS}]{position:relative !important;top:auto !important;bottom:auto !important;` +
    `right:auto !important;left:var(${X_VAR},0px) !important;flex:none !important;` +
    `width:var(${W_VAR}) !important;}`;
  document.documentElement.appendChild(style);

  for (const { el, left } of positioned) {
    const shift = left - el.getBoundingClientRect().left;
    if (Math.abs(shift) >= 0.5) el.style.setProperty(X_VAR, shift + 'px');
  }

  const ok = grownOk();
  if (!ok) restore();
  return { ok, reflowed: positioned.length };
}

type VhAction = 'record' | 'hold' | 'release';

/**
 * The viewport-height hold from cdp-fullpage (VH_RECORD/HOLD/RELEASE_SCRIPT),
 * as a function so chrome.scripting can run it inside a frame. Recorded at the
 * frame's on-screen size; after the frame grows, any length that moved is held
 * at its recorded value, so a 100vh hero stays one screen tall.
 */
function frameViewportHold(action: VhAction): { count: number; height: number } {
  const PROPS = [
    'height', 'min-height', 'max-height', 'padding-top', 'padding-bottom',
    'margin-top', 'margin-bottom', 'row-gap', 'top', 'bottom', 'flex-basis', 'font-size',
  ];
  const ATTR = 'data-capture-kit-fvh';
  const NOSTYLE = 'data-capture-kit-fvh-nostyle';
  const STYLE_ID = '__capture_kit_fvh__';
  const KEY = '__captureKitFrameVhRecord';
  const w = window as unknown as Record<string, unknown>;
  const measure = () => {
    const docEl = document.scrollingElement || document.documentElement;
    return Math.max(docEl.scrollHeight, document.body ? document.body.scrollHeight : 0);
  };
  const px = (el: Element, prop: string): number | null => {
    try {
      const v = el.computedStyleMap().get(prop) as CSSUnitValue | undefined;
      return v && v.unit === 'px' ? v.value : null;
    } catch {
      return null;
    }
  };

  if (action === 'record') {
    const record = new Map<HTMLElement, Record<string, number>>();
    for (const el of Array.from(document.querySelectorAll('*'))) {
      if (!(el instanceof HTMLElement) || typeof el.computedStyleMap !== 'function') continue;
      const vals: Record<string, number> = {};
      let any = false;
      for (const prop of PROPS) {
        const v = px(el, prop);
        if (v !== null) {
          vals[prop] = v;
          any = true;
        }
      }
      if (any) record.set(el, vals);
    }
    w[KEY] = record;
    return { count: record.size, height: measure() };
  }

  if (action === 'release') {
    document.getElementById(STYLE_ID)?.remove();
    for (const el of Array.from(document.querySelectorAll(`[${ATTR}]`)) as HTMLElement[]) {
      for (const prop of (el.getAttribute(ATTR) || '').split(/\s+/)) {
        if (prop) el.style.removeProperty('--capture-kit-fvh-' + prop);
      }
      el.removeAttribute(ATTR);
      if (el.hasAttribute(NOSTYLE)) {
        el.removeAttribute(NOSTYLE);
        if (!el.getAttribute('style')) el.removeAttribute('style');
      }
    }
    delete w[KEY];
    return { count: 0, height: measure() };
  }

  const record = w[KEY] as Map<HTMLElement, Record<string, number>> | undefined;
  if (!record) return { count: 0, height: measure() };
  const moved: [HTMLElement, Record<string, number>, string[]][] = [];
  for (const [el, vals] of record) {
    if (!el.isConnected || el.hasAttribute(ATTR)) continue;
    const props: string[] = [];
    for (const prop of PROPS) {
      if (!(prop in vals)) continue;
      const v = px(el, prop);
      if (v === null || Math.abs(v - vals[prop]) > 0.5) props.push(prop);
    }
    if (props.length > 0) moved.push([el, vals, props]);
  }
  for (const [el, vals, props] of moved) {
    if (!el.hasAttribute('style')) el.setAttribute(NOSTYLE, '');
    for (const prop of props) el.style.setProperty('--capture-kit-fvh-' + prop, vals[prop] + 'px');
    el.setAttribute(ATTR, props.join(' '));
  }
  if (moved.length > 0 && !document.getElementById(STYLE_ID)) {
    const style = document.createElement('style');
    style.id = STYLE_ID;
    style.textContent = PROPS.map(
      (p) => `[${ATTR}~="${p}"]{${p}:var(--capture-kit-fvh-${p}) !important;}`,
    ).join('');
    document.documentElement.appendChild(style);
  }
  // Let layout settle before the caller reads the height.
  return { count: moved.length, height: measure() };
}

// ---------------------------------------------------------------------------
// Chain detection. Pure, so it is unit-tested.
// ---------------------------------------------------------------------------

/** One iframe must cover this share of its parent's viewport to be "the page". */
export const FRAME_DOMINANT_SHARE = 0.6;
/** Less hidden content than this is not worth unrolling. */
export const FRAME_HIDDEN_THRESHOLD = 32;
/** A frame chain deeper than this is not an embedded page, it is an ad stack. */
export const MAX_FRAME_DEPTH = 4;

export interface ProbedFrame extends FrameProbe {
  frameId: number;
}

export interface FrameLink {
  /** The frame (chrome frameId) holding the iframe element. */
  parentFrameId: number;
  /** The iframe element's index among the parent's iframes. */
  index: number;
  /** The frame (chrome frameId) running inside that iframe. */
  childFrameId: number;
}

const SIZE_TOLERANCE = 2;

/** True when a document is no more than one screen and a few pixels tall. */
function barelyScrolls(f: FrameProbe): boolean {
  return f.docHeight - f.height < f.height * 0.25;
}

/**
 * Follows the dominant iframe down from the top frame. A child frame is
 * matched to its iframe element by viewport size (the frame's viewport IS the
 * element's content box), with the src origin breaking ties. Returns the links
 * top to bottom; empty when the top document is not an embedded-page shell.
 */
export function findFrameChain(frames: ProbedFrame[]): FrameLink[] {
  const top = frames.find((f) => f.frameId === 0);
  if (!top) return [];
  const links: FrameLink[] = [];
  const used = new Set<number>([0]);
  let current = top;
  while (links.length < MAX_FRAME_DEPTH && barelyScrolls(current)) {
    const dominant = [...current.frames].sort((a, b) => b.share - a.share)[0];
    if (!dominant || dominant.share < FRAME_DOMINANT_SHARE) break;
    const candidates = frames.filter(
      (f) =>
        !used.has(f.frameId) &&
        Math.abs(f.width - dominant.width) <= SIZE_TOLERANCE &&
        Math.abs(f.height - dominant.height) <= SIZE_TOLERANCE,
    );
    const child =
      candidates.find((f) => dominant.origin && f.origin === dominant.origin) ??
      (candidates.length === 1 ? candidates[0] : undefined);
    if (!child) break;
    links.push({ parentFrameId: current.frameId, index: dominant.index, childFrameId: child.frameId });
    used.add(child.frameId);
    current = child;
  }
  return links;
}

// ---------------------------------------------------------------------------
// Orchestration
// ---------------------------------------------------------------------------

async function runIn<T>(
  tabId: number,
  frameId: number,
  func: (...args: never[]) => T,
  args: unknown[] = [],
): Promise<T> {
  const results = await chrome.scripting.executeScript({
    target: { tabId, frameIds: [frameId] },
    func: func as unknown as () => T,
    args: args as [],
  });
  return results[0]?.result as T;
}

const settle = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const FRAME_SETTLE_MS = 150;
const MAX_REMEASURE = 4;

export interface EmbeddedFramePlan {
  links: FrameLink[];
  /** The innermost frame has scrollers of its own to unroll. */
  innerScroll: boolean;
}

/**
 * Returns a plan when the tab is an embedded-page shell whose innermost frame
 * has more content than it shows; null otherwise (and on any failure, so the
 * caller falls through to the other strategies).
 */
export async function detectEmbeddedFrame(tabId: number): Promise<EmbeddedFramePlan | null> {
  try {
    const results = await chrome.scripting.executeScript({
      target: { tabId, allFrames: true },
      func: probeFrame,
    });
    const frames: ProbedFrame[] = results
      .filter((r) => r.result)
      .map((r) => ({ ...(r.result as FrameProbe), frameId: r.frameId }));
    const links = findFrameChain(frames);
    if (links.length === 0) return null;
    const innermost = frames.find((f) => f.frameId === links[links.length - 1].childFrameId)!;
    if (innermost.docHeight - innermost.height > FRAME_HIDDEN_THRESHOLD) {
      return { links, innerScroll: false };
    }
    // A frame whose own document is one screen can still hold the page in an
    // inner scroller (an app shell inside the artifact).
    const detect = await runIn(tabId, innermost.frameId, innerScrollPage, ['detect']);
    return detect?.shouldExpand ? { links, innerScroll: true } : null;
  } catch {
    return null;
  }
}

export class EmbeddedFrameStrategy implements CaptureStrategy {
  readonly name = 'embedded-frame';
  private readonly inner = new CdpFullPageStrategy();

  constructor(private readonly plan: EmbeddedFramePlan) {}

  async capture(request: CaptureRequest): Promise<CaptureResult> {
    const { tabId } = request;
    const { links, innerScroll } = this.plan;
    const innermostId = links[links.length - 1].childFrameId;
    // Every frame that gets a viewport hold or a grown iframe, for the finally.
    const held: number[] = [];
    const grown: number[] = [];
    let unrolled = false;
    let ok = true;
    let frameHeight = 0;
    try {
      if (innerScroll) {
        await runIn(tabId, innermostId, innerScrollPage, ['expand']);
        unrolled = true;
      }
      // Innermost first: each frame's height is what its parent must hold.
      for (let i = links.length - 1; i >= 0 && ok; i--) {
        const link = links[i];
        held.push(link.childFrameId);
        let { height } = await runIn(tabId, link.childFrameId, frameViewportHold, ['record']);
        grown.push(link.parentFrameId);
        for (let pass = 0; pass < MAX_REMEASURE; pass++) {
          const grow = await runIn(tabId, link.parentFrameId, growFrameElement, ['grow', link.index, height]);
          if (!grow?.ok) {
            ok = false;
            break;
          }
          await settle(FRAME_SETTLE_MS);
          const after = await runIn(tabId, link.childFrameId, frameViewportHold, ['hold']);
          if (Math.abs(after.height - height) <= 1) break;
          height = after.height;
        }
        if (i === links.length - 1) frameHeight = height;
      }
      if (!ok) {
        // Could not hold the frame open: the page as it looks on screen, said so.
        await this.restore(tabId, grown, held, unrolled ? innermostId : null);
        grown.length = 0;
        held.length = 0;
        unrolled = false;
        const result = await this.inner.capture(request);
        return { ...result, embeddedFrameAbandoned: true };
      }
      // Chrome paints a cross-site frame only inside the visible viewport, so a
      // one-shot capture beyond it comes back blank below the first screen
      // (measured on the fixture 2026-12-03). The segmented path makes the
      // viewport as tall as the page, which puts the whole frame on screen.
      const result = await this.inner.capture({ ...request, forceSegmented: true });
      return {
        ...result,
        mode: 'expanded-frame',
        embeddedFrame: { depth: links.length, height: frameHeight, innerScroll },
      };
    } finally {
      await this.restore(tabId, grown, held, unrolled ? innermostId : null);
    }
  }

  private async restore(tabId: number, grown: number[], held: number[], unrolledIn: number | null) {
    // Top first, the reverse of how it was applied.
    for (const frameId of [...grown].reverse()) {
      try {
        await runIn(tabId, frameId, growFrameElement, ['restore', 0, 0]);
      } catch {
        /* frame navigated away mid-capture */
      }
    }
    for (const frameId of held) {
      try {
        await runIn(tabId, frameId, frameViewportHold, ['release']);
      } catch {
        /* frame navigated away mid-capture */
      }
    }
    if (unrolledIn !== null) {
      try {
        await runIn(tabId, unrolledIn, innerScrollPage, ['restore']);
      } catch {
        /* frame navigated away mid-capture */
      }
    }
  }
}
