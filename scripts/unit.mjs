// Pure-function checks for the parts of this round that have no browser in
// them: environment classification, the footer's band arithmetic, and the
// report's context block.
//
//   npm test
//
// No test framework and no new dependency. esbuild (already here for the
// build) bundles the modules under test into one ESM file in a temp dir; the
// assertions are node:assert. Anything needing a real Chrome lives in
// scripts/acceptance.mjs instead.

import * as esbuild from 'esbuild';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const ROOT = new URL('..', import.meta.url).pathname.replace(/\/$/, '');
const dir = mkdtempSync(join(tmpdir(), 'ck-unit-'));

const ENTRY = `
export { classifyEnvironment } from '${ROOT}/src/lib/env-marker.ts';
export { bandHeight, stampLabel } from '${ROOT}/src/lib/capture-engine/stamp.ts';
export { readEncodedImageSize } from '${ROOT}/src/lib/capture-engine/image-size.ts';
export { contextBlock, buildBundleMarkdown, captureModeLabel, withLatestNotice, LATEST_NOTICE, OUTPUT_README } from '${ROOT}/src/lib/bundle/markdown.ts';
export { planScrollOffsets } from '${ROOT}/src/lib/capture-engine/segments.ts';
export { findFrameChain, FRAME_DOMINANT_SHARE } from '${ROOT}/src/lib/capture-engine/embedded-frame.ts';
export { planScrollStops, MAX_SCROLL_FRAMES, FRAME_OVERLAP } from '${ROOT}/src/lib/capture-engine/scroll-stitch.ts';
export { scrollStitchLabel } from '${ROOT}/src/lib/bundle/markdown.ts';
export { planSlices, wholeImageScale, scaledSize, baseSliceHeight, sliceFilename, SLICE_OVERLAP, MAX_SLICES, MAX_CAPTURE_HEIGHT } from '${ROOT}/src/lib/capture-engine/slices.ts';
export { tallPageSections, scaleLabel, buildContentsLine, buildSweepMarkdown, sweepModeChip } from '${ROOT}/src/lib/bundle/markdown.ts';
export { contentColumns, planTrim, TRIM_PADDING } from '${ROOT}/src/lib/capture-engine/slices.ts';
export { decidePageTrigger, parseSitePattern, normalizeSiteList, normalizeTriggerMode, DEFAULT_TRIGGER_SITES } from '${ROOT}/src/lib/site-access.ts';
export { storedTriggerMode } from '${ROOT}/src/lib/settings.ts';
export { flashesFor, FLASH_ATTR } from '${ROOT}/src/lib/flash.ts';
export { CAPTURE_TRIGGER_LABEL } from '${ROOT}/src/lib/messages.ts';
export { copiesFromPage, opensResultTab, clipboardText } from '${ROOT}/src/lib/clipboard-only.ts';
export { redactText, redactPage, redactedLabel, isJwt, REDACTED } from '${ROOT}/src/lib/redact.ts';
export { nextUniqueStem, captureBasename, timestampWithSeconds } from '${ROOT}/src/lib/bundle/filename.ts';
export { patternSources } from '${ROOT}/src/lib/mask-secrets.ts';
export { buildSessionIndex } from '${ROOT}/src/lib/session/manifest.ts';
export { frameDifference, selectFrames, FramePicker, changeBox, sheetPlan, sheetLayout, offsetLabel, eventsDuringClip, buildClipMarkdown, clampClipSeconds, clampClipDelay, frameFilename, THUMB_W, THUMB_H } from '${ROOT}/src/lib/clip/frames.ts';
export { decodeMappings, SourceMapIndex, parseSourceMap, cleanSourcePath, findSourceMapUrl, dataUrlText, parseFrame, formatFrame, FrameMapper, mapPageSources, sourceMapLabel } from '${ROOT}/src/lib/source-map.ts';
export { normalizeEndpoint, isReceiptsKey, pageOrigin, receiptBody, describeAnswer, MAX_SEND_BYTES } from '${ROOT}/src/lib/receipts.ts';
`;

const entryPath = join(dir, 'entry.ts');
writeFileSync(entryPath, ENTRY);
const outfile = join(dir, 'bundle.mjs');
await esbuild.build({
  entryPoints: [entryPath],
  outfile,
  bundle: true,
  format: 'esm',
  platform: 'neutral',
  logLevel: 'warning',
});

const mod = await import(pathToFileURL(outfile).href);

let passed = 0;
let failed = 0;
function test(name, fn) {
  try {
    fn();
    passed += 1;
    console.log(`  ok  ${name}`);
  } catch (error) {
    failed += 1;
    console.log(`FAIL  ${name}`);
    console.log(`      ${error.message.split('\n').join('\n      ')}`);
  }
}

async function atest(name, fn) {
  try {
    await fn();
    passed += 1;
    console.log(`  ok  ${name}`);
  } catch (error) {
    failed += 1;
    console.log(`  FAIL ${name}\n       ${error.message}`);
  }
}

function heading(text) {
  console.log(`\n${text}`);
}

// ------------------------------------------------- classifyEnvironment --

heading('classifyEnvironment — local');
for (const url of [
  'http://localhost:3000/dash',
  'https://app.localhost/x',
  'http://127.0.0.1:8765/?n=1',
  'http://127.0.0.53/health',
  'http://[::1]:5173/',
  'http://0.0.0.0:8080/',
  'http://mac-studio.local/preview',
  'file:///Users/adam/build/index.html',
  'http://192.168.1.42:3000/',
  'http://10.0.0.7/',
  'http://172.16.0.9/',
  'http://172.31.255.254/',
]) {
  test(url, () => assert.equal(mod.classifyEnvironment(url).kind, 'local'));
}

heading('classifyEnvironment — deployed');
for (const url of [
  'https://example.com/',
  'https://app.example.com/dash?q=1',
  'http://172.15.0.1/', // just below the private block
  'http://172.32.0.1/', // just above it
  'http://192.169.1.1/',
  'http://11.0.0.1/',
  'https://notlocalhost.com/',
  'https://localhost.example.com/', // suffix must be the whole label
  'https://my.local.example.com/',
]) {
  test(url, () => assert.equal(mod.classifyEnvironment(url).kind, 'deployed'));
}

heading('classifyEnvironment — edge cases');
test('empty URL is deployed, and says so', () => {
  const m = mod.classifyEnvironment('');
  assert.equal(m.kind, 'deployed');
  assert.match(m.label, /no URL/);
});
test('unparseable URL is deployed and carries the raw string', () => {
  const m = mod.classifyEnvironment('not a url at all');
  assert.equal(m.kind, 'deployed');
  assert.match(m.label, /not a url at all/);
});
test('label names the host', () => {
  assert.equal(mod.classifyEnvironment('http://localhost:3000/x').label, 'local (localhost:3000)');
  assert.equal(mod.classifyEnvironment('https://example.com/x').label, 'deployed (example.com)');
});

// ------------------------------------------------------------ bandHeight --

heading('bandHeight — clamped, proportional');
test('narrow images get the 22px floor', () => assert.equal(mod.bandHeight(375), 22));
test('1512px → 27px', () => assert.equal(mod.bandHeight(1512), 27));
test('wide images get the 40px ceiling', () => assert.equal(mod.bandHeight(4000), 40));
test('monotonic across the range', () => {
  let previous = 0;
  for (let w = 100; w <= 5000; w += 50) {
    const h = mod.bandHeight(w);
    assert.ok(h >= previous, `bandHeight(${w}) = ${h} dropped below ${previous}`);
    assert.ok(h >= 22 && h <= 40, `bandHeight(${w}) = ${h} out of range`);
    previous = h;
  }
});

heading('readEncodedImageSize');
test('reads PNG dimensions from the IHDR header', () => {
  // 1×1 PNG, 2×3 patched into IHDR to prove the bytes are being read.
  const png = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
    'base64',
  );
  png.writeUInt32BE(7, 16);
  png.writeUInt32BE(11, 20);
  assert.deepEqual(mod.readEncodedImageSize(png.toString('base64'), 'png'), { width: 7, height: 11 });
});
test('unreadable bytes return null rather than a guess', () => {
  assert.equal(mod.readEncodedImageSize('bm90YW5pbWFnZQ==', 'png'), null);
  assert.equal(mod.readEncodedImageSize('bm90YW5pbWFnZQ==', 'jpeg'), null);
});

heading('stampLabel');
test('absent stamp reads off', () => assert.equal(mod.stampLabel(undefined), 'off'));
test('extended names the height', () =>
  assert.match(mod.stampLabel({ mode: 'extended', height: 27 }), /^on — 27px footer appended/));
test('overlaid says it covered content', () =>
  assert.match(mod.stampLabel({ mode: 'overlaid', height: 40 }), /overlaid/));

// ---------------------------------------------------------- contextBlock --

const BLOCK_INPUT = {
  url: 'http://localhost:3000/dash',
  title: 'Dashboard',
  capturedAt: new Date('2026-08-23T18:12:04.881Z'),
  viewport: { width: 1512, height: 860 },
  contentSize: { width: 1512, height: 4210 },
  imageSize: { width: 1512, height: 4237 },
  captureMode: 'standard, segmented, 3 segments',
  trigger: 'icon',
  recorderActive: true,
  stamp: { mode: 'extended', height: 27 },
  userAgent: 'Mozilla/5.0 (test)',
};

heading('contextBlock');
test('URL is the first line and Environment the second', () => {
  const lines = mod.contextBlock(BLOCK_INPUT);
  assert.match(lines[0], /^- \*\*URL:\*\* http:\/\/localhost:3000\/dash$/);
  assert.match(lines[1], /^- \*\*Environment:\*\* local \(localhost:3000\)$/);
});
test('names the trigger in words, not a boolean', () => {
  const text = mod.contextBlock(BLOCK_INPUT).join('\n');
  assert.ok(text.includes(`- **Triggered by:** ${mod.CAPTURE_TRIGGER_LABEL.icon}`));
});
test('image-file size differs from full-page size when stamped', () => {
  const text = mod.contextBlock(BLOCK_INPUT).join('\n');
  assert.ok(text.includes('- **Full page:** 1512×4210'));
  assert.ok(text.includes('- **Image file:** 1512×4237'));
});
test('every field appears exactly once', () => {
  const text = mod.contextBlock(BLOCK_INPUT).join('\n');
  for (const field of [
    'URL:',
    'Environment:',
    'Viewport:',
    'Full page:',
    'Image file:',
    'Captured at:',
    'Capture mode:',
    'Triggered by:',
    'URL stamp:',
    'Recorder:',
    'Title:',
    'User agent:',
  ]) {
    const count = text.split(`**${field}**`).length - 1;
    assert.equal(count, 1, `${field} appears ${count} times`);
  }
});
test('no Relayout line when the captured layout is the on-screen one', () => {
  const text = mod.contextBlock(BLOCK_INPUT).join('\n');
  assert.ok(!text.includes('Relayout'));
});
test('Relayout line appears, and names both layouts, when they differ', () => {
  const text = mod
    .contextBlock({ ...BLOCK_INPUT, naturalSize: { width: 1608, height: 5578 } })
    .join('\n');
  assert.match(text, /- \*\*Relayout:\*\*/);
  assert.ok(text.includes('1608×5578'), 'pre-override layout not named');
  assert.ok(text.includes('1512×4210'), 'captured layout not named');
});
test('identical naturalSize does not trigger the Relayout line', () => {
  const text = mod
    .contextBlock({ ...BLOCK_INPUT, naturalSize: { width: 1512, height: 4210 } })
    .join('\n');
  assert.ok(!text.includes('Relayout'));
});
heading('pixel scale and browser zoom');
test('no Pixel scale line at 1:1', () => {
  assert.ok(!mod.contextBlock(BLOCK_INPUT).join('\n').includes('Pixel scale'));
});
test('Pixel scale line names the ratio on a high-DPI single shot', () => {
  const text = mod
    .contextBlock({
      ...BLOCK_INPUT,
      contentSize: { width: 1200, height: 5520 },
      imageSize: { width: 2400, height: 11040 },
      stamp: undefined,
    })
    .join('\n');
  assert.match(text, /- \*\*Pixel scale:\*\* 2×/);
});
test('no Browser zoom line at 100%', () => {
  const text = mod.contextBlock({ ...BLOCK_INPUT, browserZoom: 1 }).join('\n');
  assert.ok(!text.includes('Browser zoom'));
});
test('Browser zoom line states the tab zoom and that capture was at 100%', () => {
  const text = mod.contextBlock({ ...BLOCK_INPUT, browserZoom: 0.25 }).join('\n');
  assert.match(text, /- \*\*Browser zoom:\*\* the tab was at 25%/);
  assert.match(text, /captured at 100%|capture was taken at 100%/);
});

test('recorder-inactive wording is unmistakable', () => {
  const text = mod.contextBlock({ ...BLOCK_INPUT, recorderActive: false }).join('\n');
  assert.match(text, /NOT ACTIVE for this page/);
});

// ------------------------------------------------------ full page report --

const BUNDLE_INPUT = {
  meta: {
    url: 'https://app.example.com/dash',
    title: 'Dashboard',
    viewport: { width: 1512, height: 860 },
    userAgent: 'Mozilla/5.0 (test)',
  },
  contentSize: { width: 1512, height: 4210 },
  fullSize: { width: 1512, height: 4210 },
  imageSize: { width: 1512, height: 4210 },
  truncated: false,
  consoleEntries: [],
  networkFailures: [],
  recorderActive: true,
  includeLogs: true,
  capturedAt: new Date('2026-08-23T18:12:04.881Z'),
  imageFilename: 'dashboard_2026-08-23_18-12.jpg',
  captureMode: 'standard',
  revealForced: 0,
  segments: 1,
  trigger: 'shortcut',
};

heading('buildBundleMarkdown');
test('H1 is line 1 and the context block is the first content block', () => {
  const lines = mod.buildBundleMarkdown(BUNDLE_INPUT).split('\n');
  assert.match(lines[0], /^# Capture — Dashboard$/);
  assert.equal(lines[1], '');
  assert.match(lines[2], /^Image: /);
  assert.match(lines[3], /^Contents: /);
  assert.match(lines[4], /^- \*\*URL:\*\* /);
  assert.match(lines[5], /^- \*\*Environment:\*\* deployed \(app\.example\.com\)/);
});
test('the context block precedes every console section', () => {
  const text = mod.buildBundleMarkdown(BUNDLE_INPUT);
  assert.ok(text.indexOf('- **Environment:**') < text.indexOf('## Console'));
});
test('URL stamp reads off when nothing was stamped', () => {
  assert.ok(mod.buildBundleMarkdown(BUNDLE_INPUT).includes('- **URL stamp:** off'));
});

// ------------------------------------------------ segmented grid coverage --
//
// The black-right-column defect was a planning bug: the grid was laid out
// against a viewport that did not exist. These lock the invariant that matters
// — whatever viewport is passed, the offsets must cover the whole extent.

heading('planScrollOffsets — full coverage, no gaps');
function coversFully(total, viewport) {
  const offsets = mod.planScrollOffsets(total, viewport);
  let reach = 0;
  for (const o of offsets) {
    if (o > reach) return { ok: false, gapAt: reach, offsets };
    reach = Math.max(reach, o + viewport);
  }
  return { ok: reach >= total, reach, offsets };
}
test('viewport narrower than content tiles without gaps', () => {
  for (const [total, viewport] of [
    [2016, 1608], // the reproduced case: canvas 2016, real viewport 1608
    [2293, 1871], // Adam's numbers
    [5544, 2048],
    [1000, 300],
    [1001, 1000],
  ]) {
    const r = coversFully(total, viewport);
    assert.ok(r.ok, `total ${total} viewport ${viewport} → ${JSON.stringify(r)}`);
  }
});
test('the old buggy planning width leaves the right edge uncovered', () => {
  // What the code used to do: plan against min(remeasured, segmentSize) rather
  // than the override actually in force. One offset, 1608px of real viewport,
  // 2016px of canvas — 408px never reached. This is the regression guard.
  assert.deepEqual(mod.planScrollOffsets(2016, 2016), [0]);
  const covered = coversFully(2016, 1608);
  assert.deepEqual(covered.offsets, [0, 408]);
  assert.ok(covered.ok);
});
test('viewport at least the content is a single offset', () => {
  assert.deepEqual(mod.planScrollOffsets(800, 800), [0]);
  assert.deepEqual(mod.planScrollOffsets(800, 1200), [0]);
});

// --------------------------------------------------------- latest.* notice --

heading('withLatestNotice');
test('sits immediately under the H1', () => {
  const out = mod.withLatestNotice('# Capture — Thing\n\nImage: a.jpg\nContents: x\n');
  const lines = out.split('\n');
  assert.equal(lines[0], '# Capture — Thing');
  assert.equal(lines[1], '');
  assert.equal(lines[2], mod.LATEST_NOTICE);
  assert.equal(lines[3], '');
  assert.equal(lines[4], 'Image: a.jpg');
});
test('the rest of the report is untouched', () => {
  const body = '# H\n\nrest\n\n## Console\n\nnone\n';
  assert.ok(mod.withLatestNotice(body).endsWith('rest\n\n## Console\n\nnone\n'));
});
test('a report with no heading still gets the notice', () => {
  assert.ok(mod.withLatestNotice('no heading here').startsWith(mod.LATEST_NOTICE));
});
test('applied to a real report, the H1 stays line 1', () => {
  const lines = mod.withLatestNotice(mod.buildBundleMarkdown(BUNDLE_INPUT)).split('\n');
  assert.match(lines[0], /^# Capture — Dashboard$/);
  assert.equal(lines[2], mod.LATEST_NOTICE);
});

heading('OUTPUT_README');
test('names every artefact kind the folder can hold', () => {
  for (const needle of ['latest.jpg', 'latest.md', 'session_', '_sweep.md', '.jpg', '.md']) {
    assert.ok(mod.OUTPUT_README.includes(needle), `missing ${needle}`);
  }
});
test('says latest.* is the stable path for an assistant', () => {
  assert.match(mod.OUTPUT_README, /stable path to point an AI assistant at/);
});
test('is plain text, not markdown', () => {
  assert.ok(!/^#|\*\*/m.test(mod.OUTPUT_README));
});

/**
 * The stylesheet innerScrollPage injects, evaluated rather than eyeballed.
 *
 * innerScrollPage is not exported - it is serialized into the page by
 * chrome.scripting.executeScript, so it has to stay self-contained - and the
 * assignment is a chain of template literals interpolating ATTR/ATTR_H. So the
 * file is de-typed with esbuild (already a dependency), the assignment
 * expression is lifted out, and it is evaluated with those two names bound.
 * What comes back is the literal CSS the extension puts on the page.
 *
 * This is leak 1's regression guard. The whole fix is that the ancestor rule
 * carries no `overflow` declaration: an ancestor at height:auto grows to
 * contain the expanded scroller, so its own overflow:hidden clips nothing on
 * the scroll axis, while still clipping an off-canvas sibling on the cross
 * axis. Put `overflow` back on that rule and NOBC-82 is reopened.
 */
heading('innerScrollPage injected stylesheet');
const innerScrollJs = (
  await esbuild.transform(readFileSync(`${ROOT}/src/lib/capture-engine/inner-scroll.ts`, 'utf8'), {
    loader: 'ts',
    format: 'esm',
  })
).code;
const assignment = /styleEl\.textContent\s*=\s*([\s\S]*?);\n/.exec(innerScrollJs);
assert.ok(assignment, 'could not find the styleEl.textContent assignment after de-typing');
const injectedCss = new Function(
  'ATTR',
  'ATTR_H',
  'ATTR_FB',
  'ATTR_IF',
  'FRAME_VAR',
  'ATTR_POS',
  'POS_X_VAR',
  'POS_W_VAR',
  `return ${assignment[1]};`,
)(
  'data-capture-kit-expand',
  'data-capture-kit-expand-h',
  'data-capture-kit-expand-fb',
  'data-capture-kit-expand-frame',
  '--capture-kit-frame-h',
  'data-capture-kit-expand-pos',
  '--capture-kit-pos-x',
  '--capture-kit-pos-w',
);

/** One rule body by selector substring, e.g. `="ancestor"`. */
function ruleFor(selectorPart) {
  const rule = injectedCss
    .split('}')
    .map((s) => s + '}')
    .find((s) => s.includes(selectorPart));
  assert.ok(rule, `no rule in the injected stylesheet matched ${selectorPart}`);
  return rule;
}

test('the scroller rule releases its own overflow', () => {
  const rule = ruleFor('="scroller"');
  assert.match(rule, /overflow:visible/);
  assert.match(rule, /height:auto/);
  assert.match(rule, /max-height:none/);
});

test('the ancestor rule carries no overflow declaration', () => {
  const rule = ruleFor('="ancestor"');
  assert.ok(
    !/overflow/.test(rule),
    `ancestor rule must not touch overflow, got: ${rule}`,
  );
});

test('the ancestor rule still releases height', () => {
  const rule = ruleFor('="ancestor"');
  assert.match(rule, /height:auto/);
  assert.match(rule, /max-height:none/);
});

test('a pinned panel joins the flow where it was, at its own width (NOBC-166)', () => {
  const rule = ruleFor('[data-capture-kit-expand-pos]{');
  assert.match(rule, /position:relative !important/);
  assert.match(rule, /top:auto !important/);
  assert.match(rule, /bottom:auto !important/);
  assert.match(rule, /left:var\(--capture-kit-pos-x,0px\)/);
  assert.match(rule, /flex:none/);
  assert.ok(!/overflow/.test(rule), `the pinned-panel rule must not touch overflow, got: ${rule}`);
  const width = ruleFor(':not([data-capture-kit-expand-h])');
  assert.match(width, /width:var\(--capture-kit-pos-w\)/);
});

test('the horizontal rule releases width for both roles', () => {
  const rule = ruleFor('data-capture-kit-expand-h');
  assert.match(rule, /width:auto/);
  assert.match(rule, /max-width:none/);
  // Unscoped by role on purpose: a horizontal scroller and its ancestors both
  // need the width release, and neither needs an overflow change to get it.
  assert.ok(!/="(scroller|ancestor)"/.test(rule), `horizontal rule must stay role-agnostic: ${rule}`);
});

test('the column-item rule releases flex-basis and nothing else', () => {
  const rule = ruleFor('data-capture-kit-expand-fb');
  assert.match(rule, /flex-basis:auto/);
  // Width, height and overflow belong to the other rules; this one exists
  // only so a flex:1 1 0px item takes its size from its content.
  assert.ok(!/(^|[;{])\s*(width|height|overflow)/.test(rule), `fb rule must not touch other properties: ${rule}`);
});

test('embedded frames are held at their recorded height', () => {
  const rule = ruleFor('data-capture-kit-expand-frame]');
  assert.match(rule, /height:var\(--capture-kit-frame-h\) !important/);
});

heading('captureModeLabel - viewport heights held');

test('says when embedded frames were kept at screen height', () => {
  assert.equal(
    mod.captureModeLabel('expanded-inner-scroll', 0, 1, 0, 2, 1),
    'expanded inner scroll (2 scrollers, 1 embedded frame kept at screen height), single-shot',
  );
});

test('counts unrolled scrollers when there are several', () => {
  assert.equal(
    mod.captureModeLabel('expanded-inner-scroll', 0, 1, 0, 2),
    'expanded inner scroll (2 scrollers), single-shot',
  );
  assert.equal(mod.captureModeLabel('expanded-inner-scroll', 0, 1, 0, 1), 'expanded inner scroll, single-shot');
});

test('names the hold with its count on a segmented capture', () => {
  assert.equal(
    mod.captureModeLabel('standard', 0, 2, 6),
    'standard, segmented, 2 segments + viewport heights held (6 elements)',
  );
});

test('says nothing about the hold when nothing was held', () => {
  assert.equal(mod.captureModeLabel('standard', 0, 1, 0), 'standard, single-shot');
  assert.equal(mod.captureModeLabel('standard', 0, 1), 'standard, single-shot');
});

test('keeps reveal-forced ahead of the hold', () => {
  assert.equal(
    mod.captureModeLabel('expanded-inner-scroll', 17, 3, 2),
    'expanded inner scroll, segmented, 3 segments + reveal-forced (17 elements)' +
      ' + viewport heights held (2 elements)',
  );
});

heading('straight to clipboard - when the page copies and when a tab opens');

const ON = { autoCopyImage: true, openResult: false };
test('shortcut and icon copy from the page when the tab is off', () => {
  assert.equal(mod.copiesFromPage(ON, 'shortcut'), true);
  assert.equal(mod.copiesFromPage(ON, 'icon'), true);
});

test('popup, agent, session and sweep never copy from the page', () => {
  for (const trigger of ['popup', 'agent', 'session', 'sweep']) {
    assert.equal(mod.copiesFromPage(ON, trigger), false, trigger);
  }
});

test('nothing copies from the page unless both settings ask for it', () => {
  assert.equal(mod.copiesFromPage({ autoCopyImage: false, openResult: false }, 'shortcut'), false);
  assert.equal(mod.copiesFromPage({ autoCopyImage: true, openResult: true }, 'shortcut'), false);
});

test('no tab opens after a page copy that landed', () => {
  assert.equal(mod.opensResultTab(ON, true), false);
});

test('a failed page copy opens the tab so the capture is not lost', () => {
  assert.equal(mod.opensResultTab(ON, false), true);
});

heading('clipboard - image only (NOBC-156)');
test('off: the report rides along with the image', () => {
  assert.equal(mod.clipboardText({ clipboardImageOnly: false }, '# report'), '# report');
});
test('on: the report stays off the clipboard', () => {
  assert.equal(mod.clipboardText({ clipboardImageOnly: true }, '# report'), undefined);
});
test('an empty report never goes on the clipboard either way', () => {
  assert.equal(mod.clipboardText({ clipboardImageOnly: false }, ''), undefined);
  assert.equal(mod.clipboardText({ clipboardImageOnly: false }, undefined), undefined);
});
test('image only never changes whether a copy happens or a tab opens', () => {
  const on = { autoCopyImage: true, openResult: false, clipboardImageOnly: true };
  assert.equal(mod.copiesFromPage(on, 'icon'), true);
  assert.equal(mod.opensResultTab(on, true), false);
});

test('with both settings off, no tab and no copy - as before', () => {
  assert.equal(mod.opensResultTab({ autoCopyImage: false, openResult: false }, false), false);
});

test('the tab always opens when asked for', () => {
  assert.equal(mod.opensResultTab({ autoCopyImage: false, openResult: true }, false), true);
  assert.equal(mod.opensResultTab({ autoCopyImage: true, openResult: true }, true), true);
});


// ------------------------------------------------------------- redact --
// Fake secrets are assembled at runtime so no credential-shaped literal sits
// in the repo for a secret scanner to flag. The AWS id is AWS's own
// documentation example.

const b64url = (o) => btoa(JSON.stringify(o)).replace(/=+$/, '').replace(/\+/g, '-').replace(/\//g, '_');
const FAKE = {
  jwt: `${b64url({ alg: 'HS256', typ: 'JWT' })}.${b64url({ sub: 'adam', iat: 1760000000 })}.c2lnbmF0dXJlLXRoYXQtaXMtZmFrZQ`,
  aws: 'AKIA' + 'IOSFODNN7EXAMPLE',
  bearer: 'Bearer ' + 'abc123DEF456ghi789JKL0',
  stripe: ['sk', 'live', '4eC39HqLyjWDarjtT1zdp7dc'].join('_'),
};

heading('redact - the four the ticket names');
test('a JWT is replaced', () => {
  const r = mod.redactText(`token was ${FAKE.jwt} ok`);
  assert.equal(r.text, `token was ${mod.REDACTED} ok`);
  assert.equal(r.count, 1);
});
test('a JWT cut off by the message cap is still caught', () => {
  const cut = FAKE.jwt.split('.')[0] + '.' + FAKE.jwt.split('.')[1].slice(0, 6);
  assert.equal(mod.redactText(cut).count, 1);
});
test('base64 JSON that is not a JWT survives', () => {
  const imageParams = b64url({ width: 400, height: 300, fit: 'crop', src: 'avatar.png' });
  const url = `https://img.clerk.com/${imageParams}`;
  assert.equal(mod.redactText(url).text, url);
});
test('an AWS access key id is replaced', () => {
  assert.equal(mod.redactText(`key ${FAKE.aws} loaded`).text, `key ${mod.REDACTED} loaded`);
});
test('a Bearer header keeps its scheme and loses its value', () => {
  assert.equal(mod.redactText(`Authorization: ${FAKE.bearer}`).text, `Authorization: Bearer ${mod.REDACTED}`);
});
test('a Stripe-style live key is replaced', () => {
  assert.equal(mod.redactText(`stripe init ${FAKE.stripe}`).text, `stripe init ${mod.REDACTED}`);
});
test('all four in one message count as four', () => {
  const r = mod.redactText(`${FAKE.jwt} ${FAKE.aws} Authorization: ${FAKE.bearer} ${FAKE.stripe}`);
  assert.equal(r.count, 4);
  for (const value of [FAKE.jwt, FAKE.aws, FAKE.bearer.split(' ')[1], FAKE.stripe]) {
    assert.ok(!r.text.includes(value), `survived: ${value}`);
  }
});

heading('redact - by name');
test('a credential query value goes, the rest of the URL stays', () => {
  const r = mod.redactText('https://app.example.com/cb?access_token=abc123xyz&state=home#id_token=zzz999');
  assert.equal(r.text, `https://app.example.com/cb?access_token=${mod.REDACTED}&state=home#id_token=${mod.REDACTED}`);
  assert.equal(r.count, 2);
});
test('S3 signed URLs lose their signature and credential', () => {
  const r = mod.redactText('https://b.s3.amazonaws.com/f.png?X-Amz-Credential=ABC%2F2026&X-Amz-Signature=deadbeef&X-Amz-Expires=300');
  assert.match(r.text, /X-Amz-Credential=\[REDACTED\]&X-Amz-Signature=\[REDACTED\]&X-Amz-Expires=300/);
});
test('JSON password goes, author stays', () => {
  const r = mod.redactText('{"email":"a@b.co","password":"hunter2","author":"Adam"}');
  assert.equal(r.text, `{"email":"a@b.co","password":"${mod.REDACTED}","author":"Adam"}`);
});
test('a pasted cookie header goes as one value', () => {
  const r = mod.redactText('Cookie: sid=abc; theme=dark');
  assert.equal(r.text, `Cookie: ${mod.REDACTED}`);
  assert.equal(r.count, 1);
});
test('a pasted API key header goes', () => {
  assert.equal(mod.redactText('X-Api-Key: 9f8e7d6c5b4a3210').text, `X-Api-Key: ${mod.REDACTED}`);
});
test('a private key cut off before its END line goes', () => {
  const r = mod.redactText('loaded -----BEGIN PRIVATE KEY-----\nMIIEvQIBADANBgkqhkiG9w0BAQEFAASC');
  assert.equal(r.text, `loaded ${mod.REDACTED}`);
});

heading('redact - ordinary text survives');
for (const text of [
  "TypeError: Cannot read properties of undefined (reading 'map')",
  'session_initializedSuccessfully',
  'Failed to set cookie: SameSite attribute missing',
  'GET https://api.example.com/v1/users?page=2&sort=name 500',
  'Token expired, refreshing',
  '{"author":"Adam","title":"Dinner"}',
  'https://app.thenobadcompany.com/operator/events/cmv8aygpl000006jke5kp3xxd/builder#rail-look',
]) {
  test(`untouched: ${text.slice(0, 50)}`, () => {
    const r = mod.redactText(text);
    assert.equal(r.text, text);
    assert.equal(r.count, 0);
  });
}
test('text that already says [REDACTED] is not counted again', () => {
  const once = mod.redactText(`a ${FAKE.stripe} b`).text;
  assert.equal(mod.redactText(once).count, 0);
});

heading('redactPage - one seam for every field');
test('URL, title, console message, call site and request URL are all scrubbed and counted', () => {
  const r = mod.redactPage({
    meta: { url: 'https://x.co/?token=aaa111', title: `Reset ${FAKE.aws}`, viewport: { width: 1, height: 1 }, userAgent: 'UA' },
    console: [{ level: 'error', message: `boom ${FAKE.jwt}`, source: 'https://x.co/app.js?sig=bbb222:1:2', timestamp: 1 }],
    network: [{ method: 'GET', url: `https://x.co/api?api_key=ccc333`, status: 401, durationMs: 5, timestamp: 2 }],
  });
  assert.equal(r.redacted, 5);
  assert.equal(r.meta.url, `https://x.co/?token=${mod.REDACTED}`);
  assert.equal(r.meta.userAgent, 'UA');
  assert.equal(r.console[0].level, 'error');
  assert.equal(r.network[0].status, 401);
  assert.ok(!JSON.stringify(r).includes('aaa111') && !JSON.stringify(r).includes('ccc333'));
});
test('the input record is not modified', () => {
  const console = [{ level: 'log', message: FAKE.stripe, timestamp: 1 }];
  mod.redactPage({ meta: { url: '', title: '', viewport: { width: 1, height: 1 }, userAgent: '' }, console, network: [] });
  assert.equal(console[0].message, FAKE.stripe);
});

heading('the Redacted line');
test('plural, singular and none, each with the screenshot caveat', () => {
  assert.match(mod.redactedLabel(3), /^3 values that looked like passwords, tokens or keys, shown as \[REDACTED\]\./);
  assert.match(mod.redactedLabel(1), /^1 value that/);
  assert.match(mod.redactedLabel(0), /^none found\./);
  for (const n of [0, 1, 3]) assert.match(mod.redactedLabel(n), /still in the screenshot/);
});
test('a page report prints it after the user agent', () => {
  const lines = mod.buildBundleMarkdown({ ...BUNDLE_INPUT, redacted: 2 }).split('\n');
  const ua = lines.findIndex((l) => l.startsWith('- **User agent:**'));
  assert.match(lines[ua + 1], /^- \*\*Redacted:\*\* 2 values/);
});
test('a report built without a count prints no line', () => {
  assert.ok(!mod.buildBundleMarkdown(BUNDLE_INPUT).includes('**Redacted:**'));
});
test('the session index states the total across pages', () => {
  const page = (redacted) => ({
    title: 't', url: 'https://x.co', contents: 'Contents: full-page image', imageFilename: 'a.jpg', markdownFilename: 'a.md',
    mirrorImageFilename: '01.jpg', mirrorMarkdownFilename: '01.md', errors: [], thirdPartyErrors: [], networkFailures: [],
    thirdPartyFailures: [], warningCount: 0, recorderActive: true, redacted,
  });
  const text = mod.buildSessionIndex({ capturedAt: new Date(), pages: [page(2), page(3)], failures: [], timings: [], totalMs: 1, cancelled: false });
  assert.match(text, /Redacted: 5 values/);
});


// ---------------------------------------------------- source maps (NOBC-153) --

heading('source maps - decoding');
test('a hand-made mappings string decodes to sorted segments per line', () => {
  // "AAAA,CAAC;AACD": line 0 -> (0 -> src0 L0 C0), (1 -> src0 L0 C1);
  // line 1 -> (0 -> src0 L1 C0). Only the generated column resets per line;
  // source index, original line and original column stay relative across lines.
  assert.deepEqual(mod.decodeMappings('AAAA,CAAC;AACD'), [
    [[0, 0, 0, 0], [1, 0, 0, 1]],
    [[0, 0, 1, 0]],
  ]);
});
test('segments without a source are dropped, names are skipped', () => {
  // "A" = generated column only; "AAAAA" carries a name index too.
  assert.deepEqual(mod.decodeMappings('A,CAAAA'), [[[1, 0, 0, 0]]]);
});
test('lookup takes the nearest segment at or before the column, 1-based in and out', () => {
  const index = new mod.SourceMapIndex({ sources: ['src/a.ts'], mappings: 'AAAA,KACE' });
  assert.deepEqual(index.lookup(1, 1), { file: 'src/a.ts', line: 1, column: 1 });
  assert.deepEqual(index.lookup(1, 5), { file: 'src/a.ts', line: 1, column: 1 });
  assert.deepEqual(index.lookup(1, 6), { file: 'src/a.ts', line: 2, column: 3 });
  assert.deepEqual(index.lookup(1, 99), { file: 'src/a.ts', line: 2, column: 3 });
  assert.equal(index.lookup(2, 1), null);
});
test('maps this module does not understand come back null', () => {
  assert.equal(mod.parseSourceMap('not json'), null);
  assert.equal(mod.parseSourceMap('{"version":3,"sections":[]}'), null);
  assert.equal(mod.parseSourceMap('{"version":3,"sources":[],"mappings":5}'), null);
  assert.ok(mod.parseSourceMap('{"version":3,"sources":["a.ts"],"mappings":"AAAA"}'));
});

heading('source maps - the real thing, built by esbuild');
const SRC = [
  "export function save(form) {",
  "  if (!form.title) {",
  "    throw new Error('boom');",
  "  }",
  "  return form;",
  "}",
].join('\n');
const built = await esbuild.build({
  stdin: { contents: SRC, sourcefile: 'src/components/EventForm.tsx', loader: 'ts', resolveDir: dir },
  bundle: true,
  minify: true,
  format: 'esm',
  sourcemap: 'external',
  write: false,
  outfile: join(dir, 'chunk-8f3a.js'),
});
const chunkJs = built.outputFiles.find((f) => f.path.endsWith('.js')).text;
const chunkMap = built.outputFiles.find((f) => f.path.endsWith('.map')).text;
test('a minified throw maps back to EventForm.tsx and the throw line', () => {
  const at = chunkJs.indexOf('Error(');
  assert.ok(at > 0, 'minified output has the throw');
  const before = chunkJs.slice(0, at);
  const line = before.split('\n').length;
  const column = at - before.lastIndexOf('\n');
  const index = mod.parseSourceMap(chunkMap);
  const hit = index.lookup(line, column);
  assert.ok(hit, 'mapped');
  assert.match(hit.file, /src\/components\/EventForm\.tsx$/);
  assert.equal(hit.line, 3);
});

heading('source maps - finding the map');
const noHeaders = { get: () => null };
test('the SourceMap header wins over the comment', () => {
  const headers = { get: (n) => (n === 'SourceMap' ? 'maps/chunk.js.map' : null) };
  assert.equal(
    mod.findSourceMapUrl('https://x.co/static/chunk.js', headers, '//# sourceMappingURL=other.map'),
    'https://x.co/static/maps/chunk.js.map',
  );
});
test('a relative comment resolves against the script URL', () => {
  assert.equal(
    mod.findSourceMapUrl('https://x.co/static/chunk.js', noHeaders, 'var a=1;\n//# sourceMappingURL=chunk.js.map\n'),
    'https://x.co/static/chunk.js.map',
  );
});
test('a data: map is handed back as is', () => {
  const url = 'data:application/json;base64,eyJ2ZXJzaW9uIjozfQ==';
  assert.equal(mod.findSourceMapUrl('https://x.co/a.js', noHeaders, `//# sourceMappingURL=${url}`), url);
  assert.equal(mod.dataUrlText(url), '{"version":3}');
});
test('no header and no comment means no map', () => {
  assert.equal(mod.findSourceMapUrl('https://x.co/a.js', noHeaders, 'var a=1;'), null);
});
test('the comment is only read from the tail of a big script', () => {
  const big = '//# sourceMappingURL=early.map\n' + 'x'.repeat(10000);
  assert.equal(mod.findSourceMapUrl('https://x.co/a.js', noHeaders, big), null);
});

heading('source maps - paths and frames');
test('bundler prefixes and climbs are stripped from source paths', () => {
  assert.equal(mod.cleanSourcePath('webpack://_N_E/./src/app/page.tsx'), 'src/app/page.tsx');
  assert.equal(mod.cleanSourcePath('webpack:///./src/x.ts'), 'src/x.ts');
  assert.equal(mod.cleanSourcePath('../../src/lib/a.ts'), 'src/lib/a.ts');
  assert.equal(mod.cleanSourcePath('lib/a.ts', '../src/'), 'src/lib/a.ts');
  assert.equal(mod.cleanSourcePath('node_modules/react/index.js'), 'node_modules/react/index.js');
});
test('only http(s) url:line:col is a frame', () => {
  assert.deepEqual(mod.parseFrame('https://x.co/a.js?v=2:12:34'), { url: 'https://x.co/a.js?v=2', line: 12, column: 34 });
  assert.equal(mod.parseFrame('chrome-extension://abc/x.js:1:1'), null);
  assert.equal(mod.parseFrame('just text'), null);
});
test('a frame prints its verdict either way', () => {
  assert.equal(mod.formatFrame('https://x.co/static/chunk-8f3a.js:1:48213', null), 'https://x.co/static/chunk-8f3a.js:1:48213 (no source map)');
  assert.equal(
    mod.formatFrame('https://x.co/static/chunk-8f3a.js?v=9:1:48213', { file: 'src/EventForm.tsx', line: 84, column: 12 }),
    'src/EventForm.tsx:84:12 (mapped from chunk-8f3a.js:1:48213)',
  );
});

heading('source maps - the pass over a page record');
const SCRIPT_URL = 'https://preview.example.com/_next/static/chunks/chunk-8f3a.js';
const makeFetch = (log) => async (url) => {
  log.push(url);
  if (url === SCRIPT_URL) return { ok: true, headers: noHeaders, text: async () => chunkJs + '\n//# sourceMappingURL=chunk-8f3a.js.map\n' };
  if (url === SCRIPT_URL + '.map') return { ok: true, headers: noHeaders, text: async () => chunkMap };
  return { ok: false, headers: noHeaders, text: async () => '' };
};
const throwAt = (() => {
  const at = chunkJs.indexOf('Error(');
  const before = chunkJs.slice(0, at);
  return `${SCRIPT_URL}:${before.split('\n').length}:${at - before.lastIndexOf('\n')}`;
})();
const PAGE = (sources) => ({
  meta: { url: 'https://preview.example.com/events', title: 'Events', viewport: { width: 1, height: 1 }, userAgent: 'UA' },
  console: [
    { level: 'error', message: `Uncaught Error: boom\n    at save (${throwAt})\n    at https://cdn.other.com/lib.js:3:4`, source: throwAt, timestamp: 1 },
    { level: 'warn', message: 'plain warning', source: 'chrome-extension://abc/x.js:1:1', timestamp: 2 },
  ],
  network: [{ method: 'GET', url: `${SCRIPT_URL}:1:1`, status: 404, durationMs: 1, timestamp: 3 }],
});
await atest('call sites and stack lines are mapped, tagged and counted; one fetch per script', async () => {
  const log = [];
  const out = await mod.mapPageSources(PAGE(), new mod.FrameMapper({ fetch: makeFetch(log) }));
  assert.equal(out.frames, 3);
  assert.equal(out.mappedFrames, 2);
  assert.match(out.console[0].source, /^src\/components\/EventForm\.tsx:3:\d+ \(mapped from chunk-8f3a\.js:\d+:\d+\)$/);
  assert.match(out.console[0].message, /at save \(src\/components\/EventForm\.tsx:3:\d+ \(mapped from chunk-8f3a\.js:\d+:\d+\)\)/);
  assert.match(out.console[0].message, /at https:\/\/cdn\.other\.com\/lib\.js:3:4 \(no source map\)/);
  assert.equal(out.console[1].source, 'chrome-extension://abc/x.js:1:1');
  assert.equal(out.console[1].message, 'plain warning');
  assert.deepEqual(out.network, PAGE().network);
  assert.equal(log.filter((u) => u === SCRIPT_URL).length, 1, 'script fetched once');
  assert.equal(log.filter((u) => u === SCRIPT_URL + '.map').length, 1, 'map fetched once');
});
await atest('a fetch that throws leaves every frame raw and the capture alive', async () => {
  const mapper = new mod.FrameMapper({ fetch: async () => { throw new Error('offline'); } });
  const out = await mod.mapPageSources(PAGE(), mapper);
  assert.equal(out.frames, 3);
  assert.equal(out.mappedFrames, 0);
  assert.equal(out.console[0].source, `${throwAt} (no source map)`);
});
await atest('the script cap leaves later scripts raw', async () => {
  const mapper = new mod.FrameMapper({ fetch: makeFetch([]), maxScripts: 0 });
  const out = await mod.mapPageSources(PAGE(), mapper);
  assert.equal(out.mappedFrames, 0);
});
await atest('the input record is not modified', async () => {
  const page = PAGE();
  const before = JSON.stringify(page);
  await mod.mapPageSources(page, new mod.FrameMapper({ fetch: makeFetch([]) }));
  assert.equal(JSON.stringify(page), before);
});

heading('source maps - time limits (NOBC-160)');
const hang = () => new Promise(() => {});
await atest('a map whose body never finishes gives up inside the deadline, frame left raw', async () => {
  let aborted = false;
  const fetch = async (url, signal) => {
    signal?.addEventListener('abort', () => { aborted = true; });
    if (url === SCRIPT_URL) return { ok: true, headers: noHeaders, text: async () => chunkJs + '\n//# sourceMappingURL=chunk-8f3a.js.map\n' };
    return { ok: true, headers: noHeaders, text: hang };
  };
  const t0 = Date.now();
  const out = await mod.mapPageSources(PAGE(), new mod.FrameMapper({ fetch, timeoutMs: 60 }));
  const took = Date.now() - t0;
  assert.ok(took < 1000, `took ${took} ms`);
  assert.equal(out.mappedFrames, 0);
  assert.equal(out.console[0].source, `${throwAt} (no source map)`);
  assert.ok(aborted, 'the download was told to stop');
});
await atest('headers that never arrive are covered by the same deadline', async () => {
  const t0 = Date.now();
  const out = await mod.mapPageSources(PAGE(), new mod.FrameMapper({ fetch: hang, timeoutMs: 60 }));
  assert.ok(Date.now() - t0 < 1000);
  assert.equal(out.frames, 3);
  assert.equal(out.mappedFrames, 0);
});
await atest('many slow scripts share one budget for the whole capture', async () => {
  const many = {
    meta: PAGE().meta,
    console: Array.from({ length: 10 }, (_, i) => ({
      level: 'error', message: 'x', source: `https://s${i}.example.com/a.js:1:1`, timestamp: i,
    })),
    network: [],
  };
  const t0 = Date.now();
  const out = await mod.mapPageSources(many, new mod.FrameMapper({ fetch: hang, timeoutMs: 100, budgetMs: 250 }));
  const took = Date.now() - t0;
  assert.ok(took < 600, `10 hanging scripts took ${took} ms - the budget did not hold`);
  assert.equal(out.frames, 10);
  assert.equal(out.mappedFrames, 0);
});
await atest('a map the server says is too big is never downloaded', async () => {
  let read = false;
  const fetch = async (url) => {
    if (url === SCRIPT_URL) return { ok: true, headers: noHeaders, text: async () => chunkJs + '\n//# sourceMappingURL=chunk-8f3a.js.map\n' };
    if (url !== SCRIPT_URL + '.map') return { ok: false, headers: noHeaders, text: async () => '' };
    return {
      ok: true,
      headers: { get: (n) => (n.toLowerCase() === 'content-length' ? '999999999' : null) },
      text: async () => { read = true; return chunkMap; },
    };
  };
  const out = await mod.mapPageSources(PAGE(), new mod.FrameMapper({ fetch, maxMapChars: 1000 }));
  assert.equal(out.mappedFrames, 0);
  assert.equal(read, false);
});

heading('source maps - the report line');
test('no frames, no line; otherwise the count and what happened to the rest', () => {
  assert.equal(mod.sourceMapLabel(0, 0), null);
  assert.match(mod.sourceMapLabel(3, 0), /^none of 3 frames had a source map/);
  assert.match(mod.sourceMapLabel(1, 1), /^all 1 frame mapped to the original file and line\.$/);
  assert.match(mod.sourceMapLabel(3, 3), /^all 3 frames mapped/);
  assert.match(mod.sourceMapLabel(5, 2), /^2 of 5 frames mapped to the original file and line; the rest/);
});
test('the context block prints it after Redacted, and only when there were frames', () => {
  const withFrames = mod.buildBundleMarkdown({ ...BUNDLE_INPUT, redacted: 0, sourceMaps: { frames: 2, mapped: 1 } }).split('\n');
  const r = withFrames.findIndex((l) => l.startsWith('- **Redacted:**'));
  assert.match(withFrames[r + 1], /^- \*\*Source maps:\*\* 1 of 2 frames mapped/);
  assert.ok(!mod.buildBundleMarkdown({ ...BUNDLE_INPUT, sourceMaps: { frames: 0, mapped: 0 } }).includes('**Source maps:**'));
});


// --------------------------------------------------------- clips (NOBC-158) --

const thumb = (value) => new Uint8Array(mod.THUMB_W * mod.THUMB_H).fill(value);
const frame = (at, value) => ({ at, luma: thumb(value) });

heading('clips - which frames make the sheet');
test('frame difference is the percent of pixels that moved past the noise floor', () => {
  assert.equal(mod.frameDifference(thumb(10), thumb(10)), 0);
  assert.equal(mod.frameDifference(thumb(10), thumb(14)), 0, 'a 4-step wobble everywhere is noise');
  assert.equal(mod.frameDifference(thumb(10), thumb(200)), 100);
  const half = thumb(0);
  half.fill(255, 0, half.length / 2);
  assert.equal(mod.frameDifference(thumb(0), half), 50);
  assert.equal(mod.frameDifference(new Uint8Array(0), new Uint8Array(0)), 0);
});
test('a small element moving across a big page is kept', () => {
  // A box 2% of the thumbnail moves one slot per frame on an otherwise still page.
  const size = Math.round(mod.THUMB_W * mod.THUMB_H * 0.02);
  const withBox = (at, offset) => {
    const luma = thumb(255);
    luma.fill(0, offset, offset + size);
    return { at, luma };
  };
  const frames = [withBox(0, 0), withBox(125, size), withBox(250, size * 2), withBox(375, size * 3), withBox(500, size * 3)];
  assert.deepEqual(mod.selectFrames(frames), [0, 1, 2, 3, 4]);
});
test('a page that sits still gives first and last only', () => {
  const frames = [frame(0, 50), frame(125, 50), frame(250, 51), frame(375, 50), frame(500, 50)];
  assert.deepEqual(mod.selectFrames(frames), [0, 4]);
});
test('the moments it moved are kept, in time order', () => {
  const frames = [frame(0, 0), frame(125, 0), frame(250, 60), frame(375, 60), frame(500, 120), frame(625, 120), frame(750, 120)];
  assert.deepEqual(mod.selectFrames(frames), [0, 2, 4, 6]);
});
test('past the cap the kept frames spread across the clip, not into one burst', () => {
  // Every frame changes, but the change is biggest in two short bursts - the
  // fast moments of an eased animation. A biggest-change rule put all the
  // frames in the bursts; the sheet should cover the whole clip.
  const frames = [];
  for (let i = 0; i < 40; i++) {
    const fast = (i >= 8 && i <= 11) || (i >= 28 && i <= 31);
    // Fast: a big block toggles (about half the picture). Slow: a small one (under 2%).
    const luma = thumb(0);
    if (i % 2) luma.fill(255, 0, fast ? 3000 : 100);
    frames.push({ at: i * 125, luma });
  }
  const chosen = mod.selectFrames(frames, { maxFrames: 12 });
  assert.equal(chosen.length, 12);
  assert.equal(chosen[0], 0);
  assert.equal(chosen[11], 39);
  const gaps = chosen.slice(1).map((v, i) => frames[v].at - frames[chosen[i]].at);
  const ideal = (39 * 125) / 11;
  assert.ok(Math.max(...gaps) <= ideal * 1.6, `largest gap ${Math.max(...gaps)} ms vs ideal ${ideal.toFixed(0)}`);
});
test('past the cap only the moments that moved are thinned - a still stretch adds nothing', () => {
  // Moves for the first second, sits still for three: the frames stay where the motion was.
  const frames = Array.from({ length: 32 }, (_, i) => frame(i * 125, i < 8 ? (i % 2) * 200 : 200));
  const chosen = mod.selectFrames(frames, { maxFrames: 6 });
  assert.equal(chosen[chosen.length - 1], 31);
  for (const i of chosen.slice(0, -1)) assert.ok(i < 8, `frame ${i} is from the still stretch`);
});
test('one or zero frames do not break it', () => {
  assert.deepEqual(mod.selectFrames([]), []);
  assert.deepEqual(mod.selectFrames([frame(0, 1)]), [0]);
});

heading('clips - picking frames as they arrive');
// A seeded generator, so a failure reproduces.
const lcg = (seed) => () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648);
const runPicker = (frames, options) => {
  const picker = new mod.FramePicker(options);
  const held = new Set();
  let peak = 0;
  frames.forEach((f, i) => {
    for (const r of picker.push(f)) {
      assert.ok(held.has(r), `released ${r} which was not held`);
      held.delete(r);
    }
    held.add(i);
    peak = Math.max(peak, held.size);
  });
  assert.deepEqual([...held].sort((a, b) => a - b), picker.held(), 'release list and held() agree');
  return { held: picker.held(), peak };
};
test('what it holds at the end is exactly what selectFrames picks', () => {
  for (let seed = 1; seed <= 200; seed++) {
    const rand = lcg(seed);
    const count = 1 + Math.floor(rand() * 90);
    const frames = [];
    let level = Math.floor(rand() * 256);
    for (let i = 0; i < count; i++) {
      if (rand() < 0.5) level = Math.floor(rand() * 256);
      const luma = thumb(level);
      if (rand() < 0.3) luma.fill(255 - level, 0, Math.floor(rand() * luma.length * 0.05));
      frames.push({ at: i * 125, luma });
    }
    const maxFrames = 2 + Math.floor(rand() * 12);
    const { held, peak } = runPicker(frames, { maxFrames });
    const chosen = mod.selectFrames(frames, { maxFrames });
    assert.deepEqual(held, chosen, `seed ${seed}: what the recorder holds is what the sheet shows`);
    assert.ok(held.length <= maxFrames, `seed ${seed}: holds ${held.length} > ${maxFrames}`);
    assert.ok(peak <= maxFrames, `seed ${seed}: peak ${peak}`);
  }
});
test('a constantly moving page keeps memory flat - 80 frames, at most 12 held', () => {
  const frames = Array.from({ length: 80 }, (_, i) => frame(i * 125, (i * 37) % 256));
  const { peak } = runPicker(frames, { maxFrames: 12 });
  assert.ok(peak <= 12, `peak ${peak}`);
});
test('a still page holds just the first and the newest', () => {
  const frames = Array.from({ length: 40 }, (_, i) => frame(i * 125, 50));
  assert.deepEqual(runPicker(frames, { maxFrames: 12 }).held, [0, 39]);
});

heading('clips - cropping the sheet to what changed (NOBC-159)');
// A thumbnail with a dark block at (col, row), size w x h cells, on white.
const blockAt = (col, row, w = 2, h = 2) => {
  const luma = thumb(255);
  for (let r = row; r < row + h; r++) luma.fill(0, r * mod.THUMB_W + col, r * mod.THUMB_W + col + w);
  return luma;
};
test('a small element moving in one corner gives a crop around just that corner', () => {
  const frames = [0, 1, 2, 3].map((i) => ({ at: i * 125, luma: blockAt(10 + i * 2, 5) }));
  const box = mod.changeBox(frames, 2560, 1600);
  assert.ok(box, 'expected a crop');
  const cell = 2560 / mod.THUMB_W;
  assert.ok(box.x <= 10 * cell && box.x + box.width >= 18 * cell, 'covers the path left to right');
  assert.ok(box.y <= 5 * (1600 / mod.THUMB_H), 'covers the top of the element');
  assert.ok(box.width * box.height < 0.6 * 2560 * 1600, 'much smaller than the page');
  assert.ok(box.width >= 640 && box.height >= 360, 'keeps a minimum of context');
  assert.ok(box.x >= 0 && box.y >= 0 && box.x + box.width <= 2560 && box.y + box.height <= 1600, 'inside the frame');
});
test('a still page and a single frame give no crop', () => {
  assert.equal(mod.changeBox([frame(0, 40), frame(125, 40), frame(250, 41)], 2560, 1600), null);
  assert.equal(mod.changeBox([frame(0, 40)], 2560, 1600), null);
});
test('when most of the page changes the whole frame is kept', () => {
  assert.equal(mod.changeBox([frame(0, 0), frame(125, 200)], 2560, 1600), null);
});
test('a tiny change near the edge grows inward, never past the frame', () => {
  const frames = [{ at: 0, luma: thumb(255) }, { at: 125, luma: blockAt(mod.THUMB_W - 1, mod.THUMB_H - 1, 1, 1) }];
  const box = mod.changeBox(frames, 1920, 1080);
  assert.ok(box);
  assert.equal(box.x + box.width, 1920);
  assert.equal(box.y + box.height, 1080);
  assert.equal(box.width, 640);
  assert.equal(box.height, 360);
});
test('crops sit on the sheet at real size, up to four across; wide ones scale to two', () => {
  assert.deepEqual(mod.sheetPlan(500, 12), { columns: 4, sheetWidth: 4 * 516 + 16 });
  assert.deepEqual(mod.sheetPlan(500, 3), { columns: 3, sheetWidth: 3 * 516 + 16 });
  assert.deepEqual(mod.sheetPlan(1000, 12), { columns: 2, sheetWidth: 2 * 1016 + 16 });
  assert.deepEqual(mod.sheetPlan(2000, 12), { columns: 2, sheetWidth: 2000 });
});
test('the report says when and where the sheet was cropped', () => {
  const base = {
    url: 'u', title: 't', viewport: { width: 1, height: 1 }, userAgent: 'ua', startedAt: new Date(0), durationMs: 5000,
    triggerLabel: 'x', recorderActive: true, frameOffsetsMs: [0], sampledFrames: 1, sheetFilename: 's.jpg',
    videoFilename: 'v.webm', framesFolder: 'f', events: [],
  };
  assert.doesNotMatch(mod.buildClipMarkdown(base), /Cropped to/);
  const md = mod.buildClipMarkdown({ ...base, crop: { x: 10, y: 20, width: 480, height: 270 }, frameWidth: 2560, frameHeight: 1232 });
  assert.match(md, /Cropped to:\*\* the area that changed — 480×270 at \(10, 20\) of the 2560×1232 tab/);
});

heading('clips - the sheet');
test('three across by default, as many rows as needed, tiles keep the frame aspect', () => {
  const layout = mod.sheetLayout(7, 1440, 900, { sheetWidth: 1800, gap: 16, labelHeight: 28 });
  assert.equal(layout.columns, 3);
  assert.equal(layout.rows, 3);
  assert.equal(layout.tileWidth, Math.floor((1800 - 16 * 4) / 3));
  assert.equal(layout.tileHeight, Math.round(layout.tileWidth * (900 / 1440)));
  assert.equal(layout.tiles.length, 7);
  assert.deepEqual(layout.tiles[0], { x: 16, y: 16 });
  assert.equal(layout.tiles[3].x, 16, 'fourth tile starts a new row');
  assert.equal(layout.tiles[3].y, 16 + layout.tileHeight + 28 + 16);
  assert.equal(layout.height, 16 + 3 * (layout.tileHeight + 28 + 16));
});
test('fewer frames than columns shrinks the grid', () => {
  assert.equal(mod.sheetLayout(2, 100, 100).columns, 2);
  assert.equal(mod.sheetLayout(1, 100, 100).rows, 1);
});

heading('clips - the timeline');
test('offsets are relative and two decimals', () => {
  assert.equal(mod.offsetLabel(0), '+0.00s');
  assert.equal(mod.offsetLabel(1204), '+1.20s');
  assert.equal(mod.offsetLabel(-5), '+0.00s');
});
test('only events inside the clip, as offsets, sorted', () => {
  const start = 1_000_000;
  const events = mod.eventsDuringClip(
    [
      { level: 'error', message: 'late', timestamp: start + 9000 },
      { level: 'warn', message: 'mid', source: 'src/a.ts:1:2', timestamp: start + 1500 },
      { level: 'log', message: 'early', timestamp: start - 10 },
    ],
    [{ method: 'GET', url: 'https://x.co/api', status: 500, durationMs: 40, timestamp: start + 700 }],
    start,
    5000,
  );
  assert.deepEqual(events.map((e) => [e.offsetMs, e.kind]), [[700, 'network'], [1500, 'console']]);
  assert.match(events[0].text, /GET https:\/\/x\.co\/api - HTTP 500 \(40 ms\)/);
  assert.match(events[1].text, /mid\n    at src\/a\.ts:1:2/);
});
test('the report names each tile and stamps each event', () => {
  const md = mod.buildClipMarkdown({
    url: 'https://x.co/page', title: 'Page', viewport: { width: 1440, height: 900 }, userAgent: 'UA',
    startedAt: new Date('2026-10-16T21:00:00Z'), durationMs: 5020, triggerLabel: 'popup Record clip button',
    recorderActive: true, frameOffsetsMs: [0, 1250, 5020], sampledFrames: 41,
    sheetFilename: 'page_frames.jpg', videoFilename: 'page_clip.webm', framesFolder: 'page_frames',
    events: [{ offsetMs: 1500, kind: 'console', level: 'error', text: 'boom' }],
    redacted: 'none found.', sourceMaps: 'all 1 frame mapped to the original file and line.',
  });
  assert.match(md, /^# Clip — Page/);
  assert.match(md, /\*\*Length:\*\* 5\.0 s/);
  assert.match(md, /3 of 41 sampled frames, the ones where the picture changed; each at full size in page_frames\//);
  assert.match(md, /1\. \+0\.00s\n2\. \+1\.25s\n3\. \+5\.02s/);
  assert.match(md, /\+1\.50s \[error\] boom/);
  assert.match(md, /\*\*Redacted:\*\* none found/);
  assert.match(md, /\*\*Source maps:\*\* all 1 frame/);
});
test('an inactive recorder is said plainly, not shown as a quiet clip', () => {
  const md = mod.buildClipMarkdown({
    url: '', title: '', viewport: { width: 1, height: 1 }, userAgent: '', startedAt: new Date(0), durationMs: 1000,
    triggerLabel: 't', recorderActive: false, frameOffsetsMs: [0, 1000], sampledFrames: 9,
    sheetFilename: 'a', videoFilename: 'b', framesFolder: 'c', events: [],
  });
  assert.match(md, /NOT ACTIVE/);
  assert.match(md, /reload the tab, reproduce, and record again/);
  assert.ok(!md.includes('No console output'));
});
test('kept frames are named by their place and offset', () => {
  assert.equal(mod.frameFilename(0, 0), '01_+0.00s.jpg');
  assert.equal(mod.frameFilename(11, 4504), '12_+4.50s.jpg');
});
test('the count-in is clamped to 0-5 seconds', () => {
  assert.equal(mod.clampClipDelay(-1), 0);
  assert.equal(mod.clampClipDelay(9), 5);
  assert.equal(mod.clampClipDelay(NaN), 2);
});
test('clip length is clamped to 2-10 seconds', () => {
  assert.equal(mod.clampClipSeconds(1), 2);
  assert.equal(mod.clampClipSeconds(99), 10);
  assert.equal(mod.clampClipSeconds(4.6), 5);
  assert.equal(mod.clampClipSeconds(NaN), 5);
});


heading('Tall pages - slices and whole-image scale (NOBC-161)');
function checkCoverage(plan, height) {
  assert.equal(plan[0].top, 0, 'starts at the top');
  const last = plan[plan.length - 1];
  assert.equal(last.top + last.height, height, 'ends exactly at the bottom');
  for (let i = 1; i < plan.length; i++) {
    assert.ok(plan[i].top > plan[i - 1].top, 'tops strictly increase');
    // No gap, and every boundary is inside the overlap so a line of text cut
    // by one slice's edge is whole in its neighbour.
    assert.ok(plan[i].top <= plan[i - 1].top + plan[i - 1].height - mod.SLICE_OVERLAP, 'overlap at least SLICE_OVERLAP');
    assert.equal(plan[i].height, plan[0].height, 'every slice is the same height');
  }
}
test('a page that fits on two screens is not sliced', () => {
  assert.equal(mod.planSlices(1280, 3200), null);
  assert.equal(mod.planSlices(1280, 900), null);
  assert.equal(mod.planSlices(0, 5000), null);
});
test('slice height is about a screen: 1.25 x width, 1000-4000', () => {
  assert.equal(mod.baseSliceHeight(1280), 1600);
  assert.equal(mod.baseSliceHeight(390), 1000);
  assert.equal(mod.baseSliceHeight(5120), 4000);
});
test('the 47,962 px page from the real-use run is covered with no gaps', () => {
  const plan = mod.planSlices(1280, 47962);
  checkCoverage(plan, 47962);
  assert.equal(plan[0].height, 1600);
  assert.ok(plan.length <= mod.MAX_SLICES);
  assert.equal(plan.length, 32); // ceil((47962 - 64) / 1536)
});
test('slices grow taller past MAX_SLICES rather than more numerous', () => {
  const plan = mod.planSlices(1280, mod.MAX_CAPTURE_HEIGHT);
  checkCoverage(plan, mod.MAX_CAPTURE_HEIGHT);
  assert.equal(plan.length, mod.MAX_SLICES);
  assert.ok(plan[0].height > 1600);
});
test('coverage holds across awkward sizes', () => {
  for (const [w, h] of [[1280, 3201], [390, 2001], [2560, 40000], [1440, 9999], [800, 2001], [1920, 131072]]) {
    const plan = mod.planSlices(w, h);
    assert.ok(plan, `${w}x${h} slices`);
    checkCoverage(plan, h);
  }
});
test('whole-image scale is 1 when the page fits in one canvas', () => {
  assert.equal(mod.wholeImageScale(1280, 32767), 1);
  assert.equal(mod.wholeImageScale(1280, 10000), 1);
});
test('a page past 32,767 px is scaled to fit, never cut', () => {
  const s = mod.wholeImageScale(1280, 47962);
  assert.ok(s < 1 && s > 0.68 && s <= 32767 / 47962);
  const size = mod.scaledSize(1280, 47962, s);
  assert.ok(size.height <= 32767 && size.width <= 32767);
  assert.ok(size.width * size.height <= 2 ** 28);
});
test('a page past the area limit but under 32,767 tall is scaled too', () => {
  const s = mod.wholeImageScale(10000, 30000);
  const size = mod.scaledSize(10000, 30000, s);
  assert.ok(s < 1);
  assert.ok(size.width * size.height <= 2 ** 28);
});
test('scale labels never round up to 100%', () => {
  assert.equal(mod.scaleLabel(0.683), '68.3%');
  assert.equal(mod.scaleLabel(0.25), '25%');
  assert.equal(mod.scaleLabel(0.9999), '99.9%');
});
test('slice files are numbered from 01', () => {
  assert.equal(mod.sliceFilename(0, 'jpeg'), 'slice-01.jpg');
  assert.equal(mod.sliceFilename(30, 'png'), 'slice-31.png');
});
test('the report says the image was scaled and lists the slices in order', () => {
  const parts = mod.tallPageSections({
    scale: 0.683,
    fullSize: { width: 1280, height: 47962 },
    imageSize: { width: 874, height: 32758 },
    slices: [
      { path: 'p_slices/slice-01.jpg', top: 0, height: 1600, width: 1280 },
      { path: 'p_slices/slice-02.jpg', top: 1536, height: 1600, width: 1280 },
    ],
  });
  const text = parts.join('\n\n');
  assert.match(text, /scaled to 68\.3% \(874×32758\)\. Nothing is cut off\./);
  assert.match(text, /## Slices/);
  assert.match(text, /overlaps the next by 64 px/);
  assert.match(text, /\| p_slices\/slice-01\.jpg \| 0–1600 \|/);
  assert.match(text, /\| p_slices\/slice-02\.jpg \| 1536–3136 \|/);
});
test('a short page gets no tall-page sections at all', () => {
  assert.deepEqual(mod.tallPageSections({ fullSize: { width: 1, height: 1 }, imageSize: { width: 1, height: 1 } }), []);
});
test('the contents line names a scaled image and the slices', () => {
  const line = mod.buildContentsLine({
    truncated: false, fullSize: { width: 1280, height: 47962 }, contentSize: { width: 1280, height: 47962 },
    recorderActive: true, errors: 0, warnings: 0, logs: 0, networkFailures: 0, thirdPartyErrors: 0, thirdPartyFailures: 0,
    scale: 0.683, slices: 31,
  });
  assert.equal(line, 'Contents: full-page image (scaled to 68.3%) + 31 image slices + no console or network issues');
});
test('the full report carries the slices section and the scaled pixel scale', () => {
  const md = mod.buildBundleMarkdown({
    ...BUNDLE_INPUT,
    contentSize: { width: 1280, height: 47962 },
    fullSize: { width: 1280, height: 47962 },
    imageSize: { width: 874, height: 32758 },
    scale: 0.683,
    slices: [{ path: 'x_slices/slice-01.jpg', top: 0, height: 1600, width: 1280 }, { path: 'x_slices/slice-02.jpg', top: 1536, height: 1600, width: 1280 }],
  });
  assert.match(md, /Contents: full-page image \(scaled to 68\.3%\) \+ 2 image slices/);
  assert.match(md, /Pixel scale:\*\* 0\.68× — the whole-page image is scaled down/);
  assert.ok(!md.includes('high-DPI'), 'a scaled image is not described as a high-DPI one');
  assert.ok(md.indexOf('## Slices') < md.indexOf('## Console'), 'slices come before the console');
});

// --- NOBC-162: per-site trigger control ------------------------------------
const decide = (mode, sites, url) => mod.decidePageTrigger(mode, sites, url);
test('off refuses every page with the old message an agent already knows', () => {
  assert.deepEqual(decide('off', ['localhost'], 'http://localhost:3000/'), { allowed: false, reason: 'in-page trigger is turned off in Settings' });
});
test('any page allows anything, file pages included', () => {
  assert.equal(decide('any', [], 'https://evil.example/').allowed, true);
  assert.equal(decide('any', [], 'file:///tmp/x.html').allowed, true);
});
test('a bare host allows every port and both schemes', () => {
  assert.equal(decide('allowed', ['localhost'], 'http://localhost:3000/app').allowed, true);
  assert.equal(decide('allowed', ['localhost'], 'https://localhost/').allowed, true);
});
test('a host with a port allows only that port, default ports included', () => {
  assert.equal(decide('allowed', ['localhost:3000'], 'http://localhost:3000/').allowed, true);
  assert.equal(decide('allowed', ['localhost:3000'], 'http://localhost:5173/').allowed, false);
  assert.equal(decide('allowed', ['example.com:443'], 'https://example.com/').allowed, true);
});
test('a bare host does not allow its subdomains, a wildcard does', () => {
  assert.equal(decide('allowed', ['example.com'], 'https://app.example.com/').allowed, false);
  assert.equal(decide('allowed', ['*.example.com'], 'https://app.example.com/').allowed, true);
  assert.equal(decide('allowed', ['*.example.com'], 'https://example.com/').allowed, true);
  assert.equal(decide('allowed', ['*.example.com'], 'https://badexample.com/').allowed, false);
});
test('a pasted URL counts as its host', () => {
  assert.equal(decide('allowed', ['https://App.Example.com/some/path?q=1'], 'https://app.example.com/other').allowed, true);
});
test('a refused page is told its host and where the setting lives', () => {
  const d = decide('allowed', ['localhost'], 'https://news.example.org/a');
  assert.equal(d.allowed, false);
  assert.match(d.reason, /not allowed on news\.example\.org - add it under Settings → Automation → Allowed sites/);
});
test('allowed-sites mode never matches a file page', () => {
  assert.equal(decide('allowed', ['localhost'], 'file:///Users/x/index.html').allowed, false);
});
test('IPv6 loopback can be listed', () => {
  assert.equal(decide('allowed', ['[::1]:3000'], 'http://[::1]:3000/').allowed, true);
});
test('the site list drops junk lines and duplicates and keeps order', () => {
  assert.deepEqual(mod.normalizeSiteList('localhost\n\n  127.0.0.1 \nlocalhost\nhttp://\nexample.com:abc\n*.dev.test'), ['localhost', '127.0.0.1', '*.dev.test']);
});
test('an unknown mode reads as off', () => {
  assert.equal(mod.normalizeTriggerMode('sometimes'), 'off');
});
test('an old profile with the boolean on keeps working as any page', () => {
  assert.equal(mod.storedTriggerMode({ allowInPageTrigger: true }), 'any');
  assert.equal(mod.storedTriggerMode({}), 'off');
  assert.equal(mod.storedTriggerMode({ pageTriggerMode: null, allowInPageTrigger: true }), 'any', 'null is "not stored", as getSettings reads it');
});
test('the new mode wins over a stale boolean', () => {
  assert.equal(mod.storedTriggerMode({ allowInPageTrigger: true, pageTriggerMode: 'allowed' }), 'allowed');
});

// --- NOBC-162: slice margin trim --------------------------------------------
function rowsOf(width, rows, paint) {
  const data = new Uint8ClampedArray(width * rows * 4);
  for (let r = 0; r < rows; r++) {
    for (let x = 0; x < width; x++) {
      const [R, G, B] = paint(x, r);
      const i = (r * width + x) * 4;
      data[i] = R; data[i + 1] = G; data[i + 2] = B; data[i + 3] = 255;
    }
  }
  return data;
}
test('content columns find a centred text column on a white page', () => {
  const data = rowsOf(100, 5, (x, r) => (x >= 30 && x < 70 && (x + r) % 3 === 0 ? [0, 0, 0] : [255, 255, 255]));
  assert.deepEqual(mod.contentColumns(data, 100, 5), { left: 30, right: 70 });
});
test('a full-width header band counts as margin, not content', () => {
  const data = rowsOf(100, 4, (x, r) => (r === 0 ? [20, 40, 200] : x === 50 ? [0, 0, 0] : [255, 255, 255]));
  assert.deepEqual(mod.contentColumns(data, 100, 4), { left: 50, right: 51 });
});
test('JPEG-level noise in the margin is still margin', () => {
  const data = rowsOf(100, 3, (x) => (x === 60 ? [0, 0, 0] : [250 + (x % 5), 255, 251]));
  assert.deepEqual(mod.contentColumns(data, 100, 3), { left: 60, right: 61 });
});
test('a blank slice is left whole', () => {
  const data = rowsOf(50, 3, () => [255, 255, 255]);
  assert.deepEqual(mod.contentColumns(data, 50, 3), { left: 0, right: 50 });
});
test('the trim keeps padding and skips small wins', () => {
  assert.deepEqual(mod.planTrim(2560, 480, 2080), { left: 480 - mod.TRIM_PADDING, width: 1600 + 2 * mod.TRIM_PADDING });
  assert.equal(mod.planTrim(1280, 40, 1240), null, 'a 40 px margin each side is not worth a narrower slice');
  assert.equal(mod.planTrim(1280, 0, 1280), null);
});
test('a trimmed slice table names the columns each slice shows', () => {
  const sections = mod.tallPageSections({
    fullSize: { width: 2560, height: 9000 }, imageSize: { width: 2560, height: 9000 },
    slices: [
      { path: 'x_slices/slice-01.jpg', top: 0, height: 3200, width: 1632, left: 464 },
      { path: 'x_slices/slice-02.jpg', top: 3136, height: 3200, width: 2560, left: 0 },
    ],
  });
  const text = sections.join('\n');
  assert.match(text, /\| Slice \| Rows \| Columns \|/);
  assert.match(text, /\| x_slices\/slice-01\.jpg \| 0–3200 \| 464–2096 \|/);
  assert.match(text, /\| x_slices\/slice-02\.jpg \| 3136–6336 \| 0–2560 \|/);
  assert.match(text, /3200 px tall each/);
});

// --- NOBC-166: app shells that blank on expansion ---------------------------
test('pinned panels brought into the flow are named in the capture mode', () => {
  assert.equal(
    mod.captureModeLabel('expanded-inner-scroll', 0, 1, 0, 1, 0, 5),
    'expanded inner scroll (5 pinned panels brought into the flow), single-shot',
  );
  assert.equal(
    mod.captureModeLabel('expanded-inner-scroll', 0, 1, 0, 2, 0, 1),
    'expanded inner scroll (2 scrollers, 1 pinned panel brought into the flow), single-shot',
  );
});
test('an undone expansion says the capture is one screen, and why', () => {
  assert.equal(
    mod.captureModeLabel('standard', 0, 1, 0, 1, 0, 0, true),
    'standard (inner-scroll expansion undone - it would have hidden the page, so this is the page as it looks on screen), single-shot',
  );
});
test('a plain standard capture is unchanged', () => {
  assert.equal(mod.captureModeLabel('standard', 0, 1), 'standard, single-shot');
});
test('a page that redraws on scroll says it was captured at full height, not single-shot', () => {
  assert.equal(
    mod.captureModeLabel('standard', 0, 1, 0, 0, 0, 0, false, true),
    'standard, full-height viewport, 1 segment + page redraws as it scrolls',
  );
  assert.equal(
    mod.captureModeLabel('standard', 2, 3, 0, 0, 0, 0, false, true),
    'standard, segmented, 3 segments + reveal-forced (2 elements) + page redraws as it scrolls',
  );
});

heading('scroll and stitch - planning and report line');
test('stops start at 0, end exactly at the bottom, and overlap by FRAME_OVERLAP', () => {
  const { stops, truncated } = mod.planScrollStops(2000, 800);
  assert.equal(truncated, false);
  assert.equal(stops[0], 0);
  assert.equal(stops[stops.length - 1], 2000);
  for (let i = 1; i < stops.length - 1; i++) assert.equal(stops[i] - stops[i - 1], 800 - mod.FRAME_OVERLAP);
});
test('content that fits one screen is one stop', () => {
  assert.deepEqual(mod.planScrollStops(0, 800), { stops: [0], truncated: false });
});
test('a runaway feed is cut at the frame cap and says so', () => {
  const { stops, truncated } = mod.planScrollStops(1e7, 800);
  assert.equal(stops.length, mod.MAX_SCROLL_FRAMES);
  assert.equal(truncated, true);
});
test('a capture that stopped because the content shrank says so', () => {
  assert.match(
    mod.scrollStitchLabel({ target: 'page', how: 'page', label: 'the page', reason: 'asked', frames: 3, grew: false, shrank: true }),
    /got shorter while it was scrolled, so the capture ends where scrolling stopped, 3 screens/,
  );
});
test('a panel taller than the window says how much of its bottom is missing', () => {
  assert.match(
    mod.scrollStitchLabel({ target: 'panel', how: 'pointer', label: 'div#p', reason: 'asked', frames: 4, grew: false, cutRows: 220 }),
    /taller than the window, so its last 220 px are not in the image, 4 screens/,
  );
});
test('the report names what was scrolled and why it was picked', () => {
  assert.equal(
    mod.scrollStitchLabel({ target: 'panel', how: 'pointer', label: 'div#panel', reason: 'asked', frames: 9, grew: false }),
    'scrolled and stitched: the panel under your pointer (div#panel), 9 screens',
  );
  assert.match(
    mod.scrollStitchLabel({ target: 'panel', how: 'largest', label: 'div#scroller', reason: 'canvas', frames: 5, grew: false }),
    /largest scrolling panel \(div#scroller\) - chosen automatically: the panel is drawn on a canvas/,
  );
  assert.match(
    mod.scrollStitchLabel({ target: 'page', how: 'page', label: 'the page', reason: 'asked', frames: 1, grew: true }),
    /the page - the content grew while it was scrolled, so the capture stops at its starting length, 1 screen$/,
  );
});

heading('capture flash - who gets it');
test('a person firing a capture gets the flash when the setting is on', () => {
  for (const t of ['shortcut', 'scroll-shortcut', 'icon', 'popup']) assert.equal(mod.flashesFor(t, true), true, t);
});
test('pages, agents, sessions, sweeps and clips never flash', () => {
  for (const t of ['agent', 'session', 'sweep', 'clip', 'clip-shortcut', 'agent-clip']) {
    assert.equal(mod.flashesFor(t, true), false, t);
  }
});
test('the setting off means no flash for anyone', () => {
  for (const t of ['shortcut', 'icon', 'popup']) assert.equal(mod.flashesFor(t, false), false, t);
});

heading('responsive sweep - redraw-on-scroll widths say so');
test('a sweep width captured under a full-height viewport is labelled that way', () => {
  const md = mod.buildSweepMarkdown({
    meta: { url: 'https://example.com/list', title: 'List', viewport: { width: 1440, height: 900 }, userAgent: 'ua' },
    capturedAt: new Date('2026-10-21T15:00:00Z'),
    widths: [{
      width: 1440, filename: 'list_w1440.jpg',
      fullSize: { width: 1440, height: 6000 }, contentSize: { width: 1440, height: 6000 },
      imageSize: { width: 1440, height: 6000 }, truncated: false, captureMode: 'standard',
      revealForced: 0, segments: 1, drawnOnScroll: true,
    }],
    failures: [], consoleEntries: [], networkFailures: [], recorderActive: true, includeLogs: false,
    viewport: { width: 1440, height: 900 },
  });
  assert.match(md, /full-height viewport, 1 segment \+ page redraws as it scrolls/);
});

test('the sweep Mode chip states a path only when every width took it', () => {
  assert.equal(mod.sweepModeChip(['standard, single-shot', 'standard, single-shot']), 'standard, single-shot');
  assert.match(
    mod.sweepModeChip(['standard, single-shot', 'standard, full-height viewport, 1 segment + page redraws as it scrolls']),
    /differs by width/,
  );
  assert.equal(mod.sweepModeChip([]), '');
});

heading('NOBC-363 - unique names and the screenshot mask');
test('two captures in the same second get different names', () => {
  const at = new Date(2026, 10, 27, 15, 40, 7);
  const a = mod.captureBasename('Example Domain', 'https://example.com', at);
  const b = mod.captureBasename('Example Domain', 'https://example.com', at);
  assert.equal(a, 'example-domain_2026-11-27_15-40-07');
  assert.equal(b, 'example-domain_2026-11-27_15-40-07-2');
  assert.notEqual(mod.captureBasename('Example Domain', 'https://example.com', new Date(2026, 10, 27, 15, 40, 8)), b);
});
test('the counter restarts when the stem changes', () => {
  assert.deepEqual(mod.nextUniqueStem('a', 'b', 4), { name: 'a', count: 1 });
  assert.deepEqual(mod.nextUniqueStem('a', 'a', 2), { name: 'a-3', count: 3 });
});
test('the mask patterns survive the trip into the page and still match', () => {
  const res = mod.patternSources().map(([src, flags]) => new RegExp(src, flags));
  for (const secret of [FAKE.aws, FAKE.stripe]) {
    assert.ok(res.some((re) => { re.lastIndex = 0; return re.test(`key ${secret} here`); }), secret);
  }
  assert.ok(!res.some((re) => { re.lastIndex = 0; return re.test('An ordinary sentence about authors and sessions.'); }));
});

console.log('\nEmbedded frames (claude.ai artifacts)');
// Shapes measured on claude.ai/artifact on 2026-12-03: top document one
// screen (2560x1289), one frame 2560x1244 on claudeusercontent.com.
const ART = 'https://abc.frame.claudeusercontent.com';
const topShell = (frames, docHeight = 1289) => ({
  frameId: 0, width: 2560, height: 1289, origin: 'https://claude.ai', docHeight, frames,
});
const artFrame = { index: 0, origin: ART, width: 2560, height: 1244, share: 0.965 };
test('artifact page: follows the top into the frame that fills it', () => {
  const chain = mod.findFrameChain([
    topShell([artFrame, { index: 1, origin: '', width: 1, height: 1, share: 0 }]),
    { frameId: 7, width: 2560, height: 1244, origin: ART, docHeight: 6200, frames: [] },
  ]);
  assert.deepEqual(chain, [{ parentFrameId: 0, index: 0, childFrameId: 7 }]);
});
test('frame inside a frame: both links, top to bottom', () => {
  const chain = mod.findFrameChain([
    topShell([artFrame]),
    { frameId: 3, width: 2560, height: 1244, origin: ART, docHeight: 1244,
      frames: [{ index: 0, origin: 'https://inner.example', width: 2560, height: 1244, share: 1 }] },
    { frameId: 9, width: 2560, height: 1244, origin: 'https://inner.example', docHeight: 5000, frames: [] },
  ]);
  assert.deepEqual(chain.map((l) => l.childFrameId), [3, 9]);
});
test('a page that scrolls on its own is not an embedded-page shell', () => {
  assert.deepEqual(mod.findFrameChain([
    topShell([artFrame], 4000),
    { frameId: 7, width: 2560, height: 1244, origin: ART, docHeight: 6200, frames: [] },
  ]), []);
});
test('a small embed (video, map) is not the page', () => {
  assert.deepEqual(mod.findFrameChain([
    topShell([{ index: 0, origin: ART, width: 800, height: 450, share: 0.11 }]),
    { frameId: 7, width: 800, height: 450, origin: ART, docHeight: 900, frames: [] },
  ]), []);
});
test('two same-size frames with no origin to tell them apart: no guess', () => {
  assert.deepEqual(mod.findFrameChain([
    topShell([{ ...artFrame, origin: '' }]),
    { frameId: 7, width: 2560, height: 1244, origin: 'https://a.example', docHeight: 6200, frames: [] },
    { frameId: 8, width: 2560, height: 1244, origin: 'https://b.example', docHeight: 6200, frames: [] },
  ]), []);
});
test('one same-size frame and no src origin (srcdoc): matched on size', () => {
  const chain = mod.findFrameChain([
    topShell([{ ...artFrame, origin: '' }]),
    { frameId: 7, width: 2561, height: 1243, origin: 'null', docHeight: 6200, frames: [] },
  ]);
  assert.equal(chain.length, 1);
});
test('report names the embedded-frame path and its depth', () => {
  const label = mod.captureModeLabel('expanded-frame', 0, 1, 0, 0, 0, 0, false, false, undefined,
    { depth: 2, height: 6200, innerScroll: false });
  assert.match(label, /page inside an embedded frame, frame grown to 6200px \(2 frames deep\)/);
  assert.match(label, /full-height viewport, 1 segment/);
});
test('report says when the frame could not be grown', () => {
  const label = mod.captureModeLabel('standard', 0, 1, 0, 0, 0, 0, false, false, undefined, undefined, true);
  assert.match(label, /could not be grown/);
});

test('receipts: the app address must be https (http only for localhost)', () => {
  assert.equal(mod.normalizeEndpoint('https://app.example.com/operator/x'), 'https://app.example.com');
  assert.equal(mod.normalizeEndpoint('http://app.example.com'), null);
  assert.equal(mod.normalizeEndpoint('http://localhost:3000'), 'http://localhost:3000');
  assert.equal(mod.normalizeEndpoint('not a url'), null);
});
test('receipts: only a whole nobc_ key is accepted', () => {
  assert.equal(mod.isReceiptsKey('nobc_' + 'a'.repeat(40)), true);
  assert.equal(mod.isReceiptsKey('nobc_short'), false);
});
test('receipts: only the page origin is sent, never the path or query', () => {
  const body = mod.receiptBody({ requestId: 'ck_1234abcd', mime: 'image/jpeg', base64: 'AAAA', title: 'Your order', url: 'https://shop.example/orders/123?token=secret' });
  assert.equal(body.pageUrl, 'https://shop.example');
  assert.equal(body.pageTitle, 'Your order');
  assert.equal(mod.pageOrigin('chrome://settings'), null);
});
test('receipts: refuses a non-image or an oversize capture', () => {
  assert.throws(() => mod.receiptBody({ requestId: 'ck_1', mime: 'video/webm', base64: 'AAAA' }), /JPEG or PNG/);
  const big = 'A'.repeat(Math.ceil((mod.MAX_SEND_BYTES + 10) * 4 / 3));
  assert.throws(() => mod.receiptBody({ requestId: 'ck_1', mime: 'image/png', base64: big }), /over 3 MB/);
});
test('receipts: the answer in words', () => {
  assert.equal(mod.describeAnswer(201, { vendor: 'Uber', totalCents: 2340 }).summary, 'Uber $23.40 sent to receipts to sort.');
  assert.equal(mod.describeAnswer(200, { duplicate: true }).summary, 'Receipt was already sent.');
  assert.match(mod.describeAnswer(401, {}).message, /refused/);
  assert.equal(mod.describeAnswer(422, { error: 'That capture is empty.' }).message, 'That capture is empty.');
});

rmSync(dir, { recursive: true, force: true });
console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed === 0 ? 0 : 1);
