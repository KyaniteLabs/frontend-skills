/**
 * Clean-room harness for desktop/plugin.js — runs the REAL plugin module in
 * node with stubbed '@hermes/plugin-sdk' and 'react' (the same two specifiers
 * the Desktop loader allowlists and rewrites). This exercises the plugin's
 * own logic end to end: registration (composer button AND palette entry),
 * folder grant flow, workspace-scoped surface resolution (newest-edit HTML,
 * CSS→nearest-HTML, never a sibling project, never tasteroll.html), valid
 * roll-attribute surgery on the real <html> element (parsed-tag controls, not
 * substring checks), roll column accumulation, per-column SHIP/HOLD gate
 * stamps (fail closed through ctx.rest), the workspace pane contract (stable
 * id, feature-detected BEFORE side effects, no phantom persist on host
 * failure) and the preview-frame sandbox attributes.
 *
 * It is NOT a live Desktop integration claim: the real renderer, registry and
 * pane host are stubbed. In-app click-through is the desktop-side step
 * (demo evidence), and rendered computed-style proof comes from the real
 * browser audit (agent half), not from here.
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, writeFileSync, mkdirSync, readFileSync, readdirSync, utimesSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

const PLUGIN = resolve(import.meta.dirname, '..', 'plugin.js')

function freshGlobals(overrides = {}) {
  globalThis.__tc = {
    cwd: '',
    notifies: [],
    errors: [],
    workspaces: [],
    openWorkspaceBroken: false,
    ...overrides
  }
}

/* A per-test in-memory ctx.files implementing the PluginFiles result shape. */
function makeFiles(root, extra = {}) {
  const list = async (folderId, rel) => {
    if (folderId !== 'f1') return { ok: false, error: 'unavailable', message: 'bad folder' }
    const dir = rel ? join(root, rel) : root
    const entries = listing(dir, rel)
    return { ok: true, entries, truncated: false }
  }
  return {
    folders: async () => extra.folders ?? [{ id: 'f1', name: 'proj', path: root }],
    requestFolder: async () => (typeof extra.requestFolder === 'function'
      ? extra.requestFolder()
      : { ok: true, folder: { id: 'f1', name: 'proj', path: root } }),
    list,
    stat: async (folderId, rel) => {
      try {
        const st = statSync(join(root, rel))
        return { ok: true, exists: true, isDirectory: st.isDirectory(), mtimeMs: st.mtimeMs, size: st.size }
      } catch {
        return { ok: true, exists: false }
      }
    },
    readText: async (folderId, rel) => {
      if (folderId !== 'f1') return { ok: false, error: 'unavailable', message: 'bad folder' }
      try {
        const text = readFileSync(join(root, rel), 'utf8')
        return { ok: true, mtimeMs: 1, size: text.length, text }
      } catch {
        return { ok: false, error: 'not-found', message: 'no such file' }
      }
    }
  }
}

function listing(dir, rel) {
  try {
    return readdirSync(dir, { withFileTypes: true }).map((e) => ({
      name: e.name,
      isDirectory: e.isDirectory(),
      path: rel ? `${rel}/${e.name}` : e.name
    }))
  } catch {
    return []
  }
}

function makeCtx(files, storageInit = {}, rest = null) {
  const store = { ...storageInit }
  return {
    files,
    rest,
    storage: {
      get: (k, fb) => (k in store ? JSON.parse(JSON.stringify(store[k])) : fb),
      set: (k, v) => { store[k] = JSON.parse(JSON.stringify(v)) },
      remove: (k) => { delete store[k] }
    },
    _store: store,
    registered: [],
    register(c) { this.registered.push(c); return () => {} }
  }
}

/* A ctx.rest stand-in for the plugin's own backend namespace: queue verdicts. */
const okShip = { ok: true, verdict: 'SHIP', hold_reasons: [], evidence_dir: '/ev/1', target: '/t/column.html' }
const okHold = { ok: false, verdict: 'HOLD', hold_reasons: ['contrast 2.9:1 on body text', 'h1 clips at 320px'], evidence_dir: '/ev/2', target: '/t/column.html' }
function restQueue(...responses) {
  const queue = [...responses]
  const calls = []
  const fn = async (path, opts) => {
    /* The gateway file seam is not part of the audit queue: this stand-in is
     * an agent half without it, so the local grant flow runs as before. */
    if (path.startsWith('/files/')) return { ok: false, error: 'unavailable', message: 'no gateway files' }
    calls.push({ path, opts })
    const r = queue.shift()
    if (r instanceof Error) throw r
    return r
  }
  fn.calls = calls
  return fn
}

async function importFresh() {
  const url = `file://${PLUGIN}?t=${Date.now()}-${Math.random().toString(36).slice(2)}`
  return import(url)
}

/* The real React onClick is fire-and-forget; the plugin's runRoll + audit are
 * async. Drain the queue so every stubbed await settles before we assert. */
const click = async (btn) => {
  btn.props.onClick({ preventDefault: () => {} })
  for (let i = 0; i < 80; i++) await new Promise((r) => setImmediate(r))
}

/* Pin mtimes explicitly — surface resolution is newest-edit-wins. */
const T0 = 1770000000
const age = (root, rel, t) => utimesSync(join(root, rel), t, t)

function fixtureProject() {
  const root = mkdtempSync(join(tmpdir(), 'tasteroll-'))
  writeFileSync(join(root, 'tasteroll.html'), '<html><body>canned demo — never this</body></html>')
  writeFileSync(join(root, 'notes.md'), '# notes')
  writeFileSync(join(root, 'app.html'),
    '<!doctype html><html lang="en"><head><title>My App</title></head><body><main><h1>My own work</h1><p>Real project content.</p></main></body></html>')
  mkdirSync(join(root, 'docs'))
  writeFileSync(join(root, 'docs', 'deep.html'), '<html><body>deeper page</body></html>')
  age(root, 'docs/deep.html', T0)
  age(root, 'tasteroll.html', T0 + 5)
  age(root, 'notes.md', T0 + 5)
  age(root, 'app.html', T0 + 30) /* newest HTML = the user's actual surface */
  return root
}

function paneColumns(rendered) {
  const strip = rendered.children.find((c) => c && c.type === 'div' && c.props.style && c.props.style.overflowX === 'auto')
  assert.ok(strip, 'pane has a horizontal column strip')
  return strip.children
}

/* Materialize one column's iframe props (function components invoked). */
function frameProps(col) {
  const cf = col.children[1]
  const rendered = typeof cf.type === 'function' ? cf.type(cf.props) : cf
  return rendered.props
}

/* All text under a React-ish tree (strings, children recursed, function
 * components invoked to their rendered element). */
function allText(node, out = []) {
  if (typeof node === 'string') out.push(node)
  else if (node && typeof node === 'object') {
    if (typeof node.type === 'function') {
      allText(node.type(node.props), out)
    } else if (typeof node.children !== 'undefined') {
      [].concat(node.children).forEach((c) => allText(c, out))
    }
  }
  return out
}

/* ---- R1 control: an INDEPENDENT lexical oracle ----------------
 * The old parseHtmlOpenTag regex shared the implementation's blind spot (it
 * matched `<html` inside comments). This oracle walks tokens — comments,
 * doctypes, raw-text elements — and reads attributes ONLY off the first REAL
 * open tag, so roll attributes landing inside a comment fail loudly. */
const ORACLE_RAW_TEXT = ['script', 'style', 'textarea', 'title', 'xmp']

function lexRealOpenTags(doc, want = 'html') {
  /* All REAL open tags named `want` (comment/raw-text aware): [{ attrs, tag }].
   * Also returns every comment's verbatim text for preservation asserts. */
  const out = []
  const comments = []
  let i = 0
  while (i < doc.length) {
    const lt = doc.indexOf('<', i)
    if (lt < 0) break
    if (doc.startsWith('<!--', lt)) {
      const e = doc.indexOf('-->', lt + 4)
      comments.push(doc.slice(lt, e < 0 ? doc.length : e + 3))
      i = e < 0 ? doc.length : e + 3
      continue
    }
    if (doc.startsWith('<!', lt) || doc.startsWith('</', lt)) {
      const gt = doc.indexOf('>', lt)
      i = gt < 0 ? doc.length : gt + 1
      continue
    }
    const nameM = /^<([a-zA-Z][a-zA-Z0-9:_-]*)/.exec(doc.slice(lt, lt + 40))
    if (!nameM) { i = lt + 1; continue }
    const name = nameM[1].toLowerCase()
    let q = null
    let j = lt + 1 + nameM[1].length
    for (; j < doc.length; j++) {
      const c = doc[j]
      if (q) { if (c === q) q = null } else if (c === '"' || c === "'") q = c
      else if (c === '>') break
    }
    if (j >= doc.length) { i = lt + 1; continue }
    if (name === want) {
      const attrText = doc.slice(lt + 1 + nameM[1].length, j)
      const attrs = {}
      const re = /([a-zA-Z_:][-a-zA-Z0-9_:.]*)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/g
      let m
      while ((m = re.exec(attrText))) attrs[m[1].toLowerCase()] = m[2] ?? m[3] ?? m[4]
      out.push({ attrs, tag: doc.slice(lt, j + 1) })
    }
    if (ORACLE_RAW_TEXT.includes(name)) {
      const closeRe = new RegExp('</\\s*' + name + '\\s*>', 'i')
      const cm = closeRe.exec(doc.slice(j + 1))
      i = cm ? j + 1 + cm.index + cm[0].length : doc.length
      continue
    }
    i = j + 1
  }
  return { tags: out, comments }
}

function parseHtmlOpenTag(doc) {
  const { tags } = lexRealOpenTags(doc, 'html')
  assert.ok(tags.length >= 1, 'doc has a real <html> open tag (not one inside a comment)')
  return { attrs: tags[0].attrs, tag: tags[0].tag, attrText: tags[0].tag, realOpens: tags.length }
}

function assertValidRolledDoc(srcDoc, original) {
  const { tags, comments } = lexRealOpenTags(srcDoc, 'html')
  assert.equal(tags.length, 1, 'exactly one REAL <html> open tag (comments do not count)')
  const { attrs, tag } = tags[0]
  assert.equal(attrs['data-taste-roll'], '1')
  assert.match(attrs['data-roll'] || '', /^s\d+$/)
  assert.ok(attrs['data-ref'] && attrs['data-vibe'] && attrs['data-mode'] && attrs['data-sig'])
  assert.ok(!tag.includes('>>'), 'no doubled >')
  assert.ok(!/>\s+data-/.test(tag), 'no attributes emitted after the tag close (R1 defect shape)')
  /* roll attributes must NEVER appear inside a comment (R1 defect) */
  for (const c of comments) {
    assert.ok(!/data-taste-roll|data-roll=|data-ref=|data-vibe=|data-sig=/.test(c),
      `roll attributes leaked into a comment: ${c}`)
  }
  assert.equal((srcDoc.match(/data-taste-roll="1"/g) || []).length, 1, 'roll marker exactly once')
  assert.ok(srcDoc.includes('tastecheck-roll'), 'roll stylesheet injected')
  if (original) {
    for (const keep of ['My own work', 'Real project content.']) assert.ok(srcDoc.includes(keep), `user content preserved: ${keep}`)
    assert.ok(!srcDoc.includes('canned demo'), 'never the canned page')
  }
  return attrs
}

/* ------------------------------------------------------------------ tests */

test('register contributes composer action AND palette entry; id matches backend namespace', async () => {
  freshGlobals({ cwd: '/x' })
  const mod = await importFresh()
  const ctx = makeCtx(makeFiles('/x'))
  mod.default.register(ctx)
  const action = ctx.registered.find((c) => c.area === 'composer.actions' && c.id === 'taste-roll')
  assert.ok(action, 'composer action registered')
  const btn = action.render()
  assert.equal(btn.type, 'button')
  assert.match(btn.props['aria-label'], /^Taste Roll/, 'icon-only button keeps an accessible name')
  assert.equal(btn.children.length, 1, 'one glyph child, no text label')
  assert.equal(typeof btn.children[0].type, 'function', 'inline line glyph, not an emoji string')
  assert.doesNotMatch(JSON.stringify(btn), /\p{Extended_Pictographic}/u, 'no emoji anywhere on the button')
  assert.equal(btn.props.title, btn.props['aria-label'], 'native tooltip only because this host stub has no Tip')
  assert.equal(typeof btn.props.onClick, 'function')
  const palette = ctx.registered.find((c) => c.area === 'palette')
  assert.ok(palette, 'palette contribution registered (R5)')
  assert.equal(palette.id, 'taste-roll')
  assert.equal(palette.data.label, 'Taste Roll: restyle my page')
  assert.equal(typeof palette.data.run, 'function')
  assert.equal(mod.default.id, 'tastecheck-hermes', 'id aligns with the package folder (ctx.rest namespace)')
})

test('palette run behaves like the button click (same lane)', async () => {
  const root = fixtureProject()
  freshGlobals({ cwd: root })
  const mod = await importFresh()
  const rest = restQueue(okShip)
  const ctx = makeCtx(makeFiles(root), {}, rest)
  mod.default.register(ctx)
  const palette = ctx.registered.find((c) => c.area === 'palette')
  palette.data.run()
  for (let i = 0; i < 80; i++) await new Promise((r) => setImmediate(r))
  assert.ok(globalThis.__tc.workspaces.length >= 1, 'pane opened from palette run')
  assert.equal(rest.calls.length, 1, 'gate ran')
})

test('clicks accumulate GATED restyled columns of the user page; original stays unchanged', async () => {
  const root = fixtureProject()
  freshGlobals({ cwd: root })
  const realNow = Date.now
  Date.now = () => 1770000000000
  try {
    const mod = await importFresh()
    const rest = restQueue(okShip, okHold, okShip)
    const ctx = makeCtx(makeFiles(root), {}, rest)
    mod.default.register(ctx)
    const btn = ctx.registered.find((c) => c.id === 'taste-roll').render()

    await click(btn)
    await click(btn)
    await click(btn)

    const ws = globalThis.__tc.workspaces
    assert.ok(ws.length >= 3, 'openWorkspace called (per click, plus gate re-renders)')
    assert.ok(ws.every((w) => w.id === 'tastecheck:tasteroll'), 'stable pane id')

    const pane = ws[ws.length - 1].options.render()
    const cols = paneColumns(pane)
    assert.equal(cols.length, 4, 'original + three rolls — no column discarded')

    const [original, ...rolls] = cols.map(frameProps)
    assert.equal(original.srcDoc, readFileSync(join(root, 'app.html'), 'utf8'), 'left column is the user page UNCHANGED')
    assert.ok(!original.srcDoc.includes('data-taste-roll'))

    rolls.forEach((colProps) => {
      assert.equal(colProps.sandbox, 'allow-forms allow-scripts', 'preview-frame sandbox')
      assert.equal(colProps.allow, 'fullscreen')
      assert.equal(colProps.referrerPolicy, 'no-referrer')
      assertValidRolledDoc(colProps.srcDoc, readFileSync(join(root, 'app.html'), 'utf8'))
    })

    /* R2: per-column gate stamps — SHIP, HOLD and the hold reasons show, and
     * the HOLD column is still here (visible). */
    const texts = cols.map((c) => allText(c.children[0]).join(' '))
    assert.match(texts[1], /SHIP/)
    assert.match(texts[2], /HOLD/)
    assert.match(texts[2], /contrast/)
    assert.match(texts[3], /SHIP/)
    assert.ok(texts.slice(1).every((t) => /s\d+/.test(t)), 'roll id labeled per column')

    /* the gate audited the EXACT generated column srcdocs */
    assert.equal(rest.calls.length, 3)
    rest.calls.forEach((call, i) => {
      assert.equal(call.path, '/roll-audit')
      assert.equal(call.opts.method, 'POST')
      assert.equal(call.opts.body.html, rolls[i].srcDoc, 'gate input is that column\'s exact srcdoc')
      assert.match(call.opts.body.label, /s\d+ /, 'label carries the roll id')
    })

    const header = allText(pane.children[0]).join(' ')
    assert.ok(header.includes('app.html'), 'chosen file is named in the pane header')

    const saved = ctx._store.comparisons[`roll:${root}`]
    assert.ok(saved && saved.columns.length === 3, 'history persisted')
    assert.ok(saved.columns.every((c) => !('srcdoc' in c) && !('srcDoc' in c)), 'storage stays slim')
  } finally {
    Date.now = realNow
  }
})

test('R1: pre-rolled and oddly-quoted <html> attributes are replaced, not duplicated', async () => {
  const root = mkdtempSync(join(tmpdir(), 'tasteroll-quirks-'))
  /* existing roll attrs + single quotes + a quoted '>' inside an attr value */
  writeFileSync(join(root, 'index.html'),
    `<!doctype html><html lang='en' data-taste-roll="9" data-roll="s999" data-ref="old" data-x="a>b"><head><title>Q</title></head><body><h1>My own work</h1><p>Real project content.</p></body></html>`)
  age(root, 'index.html', T0 + 9)
  freshGlobals({ cwd: root })
  const mod = await importFresh()
  const rest = restQueue(okShip)
  const ctx = makeCtx(makeFiles(root), {}, rest)
  mod.default.register(ctx)
  const btn = ctx.registered.find((c) => c.id === 'taste-roll').render()
  await click(btn)
  const srcDoc = frameProps(paneColumns(globalThis.__tc.workspaces.at(-1).options.render())[1]).srcDoc
  const { attrs } = parseHtmlOpenTag(srcDoc)
  assert.equal(attrs['lang'], 'en', 'user attribute preserved')
  assert.equal(attrs['data-x'], 'a>b', 'quoted > inside an attribute survives')
  assert.equal(attrs['data-taste-roll'], '1', 'old marker replaced')
  assert.notEqual(attrs['data-ref'], 'old', 'stale roll attr replaced')
  assert.equal((srcDoc.match(/data-taste-roll=/g) || []).length, 1, 'marker exactly once')
  assert.equal((srcDoc.match(/data-roll=/g) || []).length, 1)
})

test('R1: fragment and body-only documents become valid rolled documents', async () => {
  /* An earlier version clicked the sticky newer body.html twice and never
   * covered frag.html. Two FRESH plugin instances/workspaces — one fixture each. */
  for (const [name, file, content] of [
    ['frag', 'frag.html', '<h1>My own work</h1><p>Real project content.</p>'],
    ['body', 'body.html', '<body><h1>My own work</h1><p>Real project content.</p></body>']
  ]) {
    const root = mkdtempSync(join(tmpdir(), `tasteroll-${name}-`))
    writeFileSync(join(root, file), content)
    age(root, file, T0)
    freshGlobals({ cwd: root })
    const mod = await importFresh()
    const ctx = makeCtx(makeFiles(root), {}, restQueue(okShip))
    mod.default.register(ctx)
    const btn = ctx.registered.find((c) => c.id === 'taste-roll').render()
    await click(btn)
    const cols = paneColumns(globalThis.__tc.workspaces.at(-1).options.render())
    assert.equal(cols.length, 2, `${name}: original + one roll`)
    assertValidRolledDoc(frameProps(cols[1]).srcDoc)
  }
})

test('R1: roll attributes land on the REAL html element, never inside a comment', async () => {
  const root = mkdtempSync(join(tmpdir(), 'tasteroll-comment-'))
  const original = '<!doctype html><!-- example: <html lang="demo"> --><html lang="en"><head></head><body><main><h1>My own work</h1><p>Real project content.</p></main></body></html>'
  writeFileSync(join(root, 'index.html'), original)
  age(root, 'index.html', T0 + 9)
  freshGlobals({ cwd: root })
  const mod = await importFresh()
  const ctx = makeCtx(makeFiles(root), {}, restQueue(okShip))
  mod.default.register(ctx)
  const btn = ctx.registered.find((c) => c.id === 'taste-roll').render()
  await click(btn)
  const srcDoc = frameProps(paneColumns(globalThis.__tc.workspaces.at(-1).options.render())[1]).srcDoc
  const attrs = assertValidRolledDoc(srcDoc, original)
  assert.equal(attrs.lang, 'en', 'real element keeps its own attributes')
  /* the illustrative comment survives byte-for-byte and takes NO attributes */
  assert.ok(srcDoc.includes('<!-- example: <html lang="demo"> -->'),
    'comment preserved verbatim (roll attrs must not land inside it)')
  assert.equal((srcDoc.match(/lang="demo"/g) || []).length, 1, 'the commented html is untouched')
  /* raw regex counting sees two <html spellings; only one is real — the point
   * of the R1 finding. */
  assert.equal((srcDoc.match(/<html[\s>]/gi) || []).length, 2, 'comment spelling still present as text')
})

test('R1: roll-like text inside a quoted attribute value survives verbatim', async () => {
  const root = mkdtempSync(join(tmpdir(), 'tasteroll-quoted-'))
  const original = `<!doctype html><html lang="en" title="literal data-ref='keep' text"><head><title>Q</title></head><body><h1>My own work</h1><p>Real project content.</p></body></html>`
  writeFileSync(join(root, 'index.html'), original)
  age(root, 'index.html', T0 + 9)
  freshGlobals({ cwd: root })
  const mod = await importFresh()
  const ctx = makeCtx(makeFiles(root), {}, restQueue(okShip))
  mod.default.register(ctx)
  const btn = ctx.registered.find((c) => c.id === 'taste-roll').render()
  await click(btn)
  const srcDoc = frameProps(paneColumns(globalThis.__tc.workspaces.at(-1).options.render())[1]).srcDoc
  const attrs = assertValidRolledDoc(srcDoc, original)
  assert.equal(attrs.title, "literal data-ref='keep' text",
    'unrelated attribute value with roll-like words preserved EXACTLY (was corrupted before)')
  assert.equal(attrs.lang, 'en')
  assert.ok(srcDoc.includes('title="literal data-ref=\'keep\' text"'), 'verbatim bytes kept')
})

test('R1: </head> inside a comment never takes the roll stylesheet', async () => {
  const root = mkdtempSync(join(tmpdir(), 'tasteroll-headcomment-'))
  const original = '<!doctype html><!-- </head> sketch --><html lang="en"><head><title>H</title></head><body><h1>My own work</h1><p>Real project content.</p></body></html>'
  writeFileSync(join(root, 'index.html'), original)
  age(root, 'index.html', T0 + 9)
  freshGlobals({ cwd: root })
  const mod = await importFresh()
  const ctx = makeCtx(makeFiles(root), {}, restQueue(okShip))
  mod.default.register(ctx)
  const btn = ctx.registered.find((c) => c.id === 'taste-roll').render()
  await click(btn)
  const srcDoc = frameProps(paneColumns(globalThis.__tc.workspaces.at(-1).options.render())[1]).srcDoc
  assertValidRolledDoc(srcDoc, original)
  /* the style lands after the REAL </head>, not inside the comment */
  const commentEnd = srcDoc.indexOf('<!-- </head> sketch -->') + '<!-- </head> sketch -->'.length
  const styleAt = srcDoc.indexOf('tastecheck-roll')
  assert.ok(styleAt > commentEnd, 'roll stylesheet injected after the real </head>, not in the comment')
  assert.ok(srcDoc.includes('<!-- </head> sketch -->'), 'comment preserved')
})

/* ---- R3: a supported active-file seam binds the surface --------------- */

test('R3: active non-frontend file → nearest HTML in ITS directory, not the newest anywhere', async () => {
  /* Reviewer boundary fixture: docs/notes.md is newest and "current",
   * docs/page.html is nearest, root index.html is a NEWER html elsewhere. */
  const root = mkdtempSync(join(tmpdir(), 'tasteroll-seam-notes-'))
  mkdirSync(join(root, 'docs'))
  writeFileSync(join(root, 'index.html'), '<html><body><h1>My own work</h1><p>Real project content.</p></body></html>')
  writeFileSync(join(root, 'docs', 'page.html'), '<html><body><h1>My own work</h1><p>Real project content.</p></body></html>')
  writeFileSync(join(root, 'docs', 'notes.md'), '# notes')
  age(root, 'index.html', T0 + 20)
  age(root, 'docs/page.html', T0)
  age(root, 'docs/notes.md', T0 + 50) /* the file they are actually on */
  freshGlobals({ cwd: root, activeFile: join(root, 'docs', 'notes.md') })
  const mod = await importFresh()
  const ctx = makeCtx(makeFiles(root), {}, restQueue(okShip))
  mod.default.register(ctx)
  const btn = ctx.registered.find((c) => c.id === 'taste-roll').render()
  await click(btn)
  const pane = globalThis.__tc.workspaces.at(-1).options.render()
  const header = allText(pane.children[0]).join(' ')
  assert.ok(header.includes('docs/page.html'), 'nearest HTML to the ACTIVE file is chosen')
  assert.match(header, /notes\.md/, 'the active non-frontend file is named')
  assert.match(header, /active file/, 'the strip says the choice came from the active surface')
  assert.ok(!header.includes('no active-file API'), 'seam present — no fallback label')
})

test('R3: an OLDER active HTML beats a newer edit elsewhere', async () => {
  const root = fixtureProject() /* app.html newest… */
  writeFileSync(join(root, 'other.html'), '<html><body><h1>My own work</h1><p>Real project content.</p></body></html>')
  age(root, 'other.html', T0 + 90) /* newer than app.html */
  freshGlobals({ cwd: root, activeFile: join(root, 'app.html') }) /* but they are ON app.html */
  const mod = await importFresh()
  const ctx = makeCtx(makeFiles(root), {}, restQueue(okShip))
  mod.default.register(ctx)
  const btn = ctx.registered.find((c) => c.id === 'taste-roll').render()
  await click(btn)
  const pane = globalThis.__tc.workspaces.at(-1).options.render()
  const header = allText(pane.children[0]).join(' ')
  assert.ok(header.includes('app.html'), 'the ACTIVE html wins over a newer edit')
  assert.match(header, /your active file/)
})

test('R3: active CSS → nearest HTML to THAT CSS', async () => {
  const root = mkdtempSync(join(tmpdir(), 'tasteroll-seam-css-'))
  mkdirSync(join(root, 'styles'))
  writeFileSync(join(root, 'index.html'), '<html><body><h1>My own work</h1><p>Real project content.</p></body></html>')
  writeFileSync(join(root, 'styles', 'deep.html'), '<html><body><h1>My own work</h1><p>Real project content.</p></body></html>')
  writeFileSync(join(root, 'styles', 'main.css'), 'body{margin:0}')
  /* index.html is NEWER, but styles/deep.html is in the SAME directory as the
   * active CSS (hops 0 vs 1): the seam binds, mtime does not. */
  age(root, 'index.html', T0 + 30)
  age(root, 'styles/deep.html', T0)
  freshGlobals({ cwd: root, activeFile: join(root, 'styles', 'main.css') })
  const mod = await importFresh()
  const ctx = makeCtx(makeFiles(root), {}, restQueue(okShip))
  mod.default.register(ctx)
  const btn = ctx.registered.find((c) => c.id === 'taste-roll').render()
  await click(btn)
  const pane = globalThis.__tc.workspaces.at(-1).options.render()
  const header = allText(pane.children[0]).join(' ')
  assert.match(header, /styles\/deep\.html/, 'nearest HTML to the active CSS (same dir), not the newer root page')
  assert.match(header, /main\.css/, 'the active CSS is named')
})

test('R3: active file OUTSIDE the workspace cwd is ignored (fallback, honestly labeled)', async () => {
  const root = fixtureProject()
  freshGlobals({ cwd: root, activeFile: '/somewhere/else/entirely/notes.md' })
  const mod = await importFresh()
  const ctx = makeCtx(makeFiles(root), {}, restQueue(okShip))
  mod.default.register(ctx)
  const btn = ctx.registered.find((c) => c.id === 'taste-roll').render()
  await click(btn)
  const pane = globalThis.__tc.workspaces.at(-1).options.render()
  const header = allText(pane.children[0]).join(' ')
  assert.ok(header.includes('app.html'), 'fallback still rolls the newest HTML in the workspace')
  assert.match(header, /no active-file API/, 'the strip says the host gave no usable active file')
})

test('R3: no seam at all → honest label + explicit tap-a-file handoff in the strip', async () => {
  const root = fixtureProject()
  freshGlobals({ cwd: root }) /* no activeFile at all */
  const mod = await importFresh()
  const ctx = makeCtx(makeFiles(root), {}, restQueue(okShip, okShip))
  mod.default.register(ctx)
  const btn = ctx.registered.find((c) => c.id === 'taste-roll').render()
  await click(btn)
  const pane = globalThis.__tc.workspaces.at(-1).options.render()
  const header = allText(pane.children[0]).join(' ')
  assert.match(header, /no active-file API/, 'honest fallback label (mtime is never claimed as the active surface)')
  /* the picker row exists with the workspace's HTML files */
  const picker = pane.children.find((c) => c && typeof c.type === 'function')
  assert.ok(picker, 'surface picker row present')
  const pickerEl = picker.type(picker.props)
  const pickerText = allText(pickerEl).join(' ')
  assert.ok(pickerText.includes('app.html') && pickerText.includes('docs/deep.html'),
    'both workspace HTML files offered')
  /* explicit handoff: tapping docs/deep.html rebinds the surface and rolls IT */
  const deepBtn = pickerEl.children.find((c) => c && c.type === 'button' && c.children[0] === 'docs/deep.html')
  assert.ok(deepBtn, 'deep.html offered as a button')
  await click(deepBtn)
  const pane2 = globalThis.__tc.workspaces.at(-1).options.render()
  const header2 = allText(pane2.children[0]).join(' ')
  assert.ok(header2.includes('docs/deep.html'), 'surface switched to the named file')
  assert.match(header2, /you picked this file/, 'the strip credits the explicit handoff')
  assert.ok(!header2.includes('no active-file API'), 'no fallback label once the user named the surface')
  const cols = paneColumns(pane2)
  assert.equal(cols.length, 2, 'fresh comparison: original + first roll of the picked surface')
  assert.ok(frameProps(cols[0]).srcDoc.includes('deeper page'), 'left column is the PICKED page')
})

test('R2: gate unreachable or malformed → visible NOT AUDITED (never SHIP, never a terminal HOLD) with Retry', async () => {
  const root = fixtureProject()
  freshGlobals({ cwd: root })
  const mod = await importFresh()
  const rest = restQueue(new Error('gateway down'), { ok: true, verdict: 'WEIRD' })
  const ctx = makeCtx(makeFiles(root), {}, rest)
  mod.default.register(ctx)
  const btn = ctx.registered.find((c) => c.id === 'taste-roll').render()
  await click(btn)
  await click(btn)
  const cols = paneColumns(globalThis.__tc.workspaces.at(-1).options.render())
  assert.equal(cols.length, 3, 'both columns stay visible despite gate failures')
  const texts = cols.slice(1).map((c) => allText(c.children[0]).join(' '))
  assert.ok(texts.every((t) => /NOT AUDITED/.test(t)), 'fail-closed non-verdict stamps')
  assert.ok(texts.every((t) => !/SHIP|HOLD|gate passed/.test(t)), 'a transport failure is neither SHIP nor a HOLD verdict')
  assert.match(texts[0], /gateway down/)
  assert.match(texts[1], /no valid verdict/)
  cols.slice(1).forEach((c, i) => assert.ok(retryButton(c, i), `column ${i + 1} offers Retry`))
})

test('R2: no ctx.rest at all → honest unavailable NOT AUDITED, column still shown', async () => {
  const root = fixtureProject()
  freshGlobals({ cwd: root })
  const mod = await importFresh()
  const ctx = makeCtx(makeFiles(root), {}, null)
  mod.default.register(ctx)
  const btn = ctx.registered.find((c) => c.id === 'taste-roll').render()
  await click(btn)
  const cols = paneColumns(globalThis.__tc.workspaces.at(-1).options.render())
  assert.equal(cols.length, 2)
  const text = allText(cols[1].children[0]).join(' ')
  assert.match(text, /NOT AUDITED/)
  assert.doesNotMatch(text, /SHIP|HOLD/)
  assert.match(text, /gate unavailable/)
  assert.ok(retryButton(cols[1], 0), 'Retry offered')
})

test('R3: newest-edited HTML wins over shallower/older files', async () => {
  const root = mkdtempSync(join(tmpdir(), 'tasteroll-newest-'))
  writeFileSync(join(root, 'index.html'), '<html><body>shallow old</body></html>')
  mkdirSync(join(root, 'deep'))
  writeFileSync(join(root, 'deep', 'page.html'), '<html><body><h1>My own work</h1><p>Real project content.</p></body></html>')
  age(root, 'index.html', T0)
  age(root, 'deep/page.html', T0 + 50) /* newest — this is the surface they're on */
  freshGlobals({ cwd: root })
  const mod = await importFresh()
  const ctx = makeCtx(makeFiles(root), {}, restQueue(okShip))
  mod.default.register(ctx)
  const btn = ctx.registered.find((c) => c.id === 'taste-roll').render()
  await click(btn)
  const pane = globalThis.__tc.workspaces.at(-1).options.render()
  const header = allText(pane.children[0]).join(' ')
  assert.ok(header.includes('deep/page.html'), 'the newest HTML is chosen and NAMED')
  assert.ok(frameProps(paneColumns(pane)[0]).srcDoc.includes('My own work'))
})

test('R3: newest edit is CSS → nearest HTML in the same workspace is rolled and named', async () => {
  const root = mkdtempSync(join(tmpdir(), 'tasteroll-css-'))
  mkdirSync(join(root, 'styles'))
  writeFileSync(join(root, 'about.html'), '<html><body><h1>My own work</h1><p>Real project content.</p></body></html>')
  writeFileSync(join(root, 'index.html'), '<html><body><h1>My own work</h1><p>Real project content.</p></body></html>')
  writeFileSync(join(root, 'styles', 'main.css'), 'body{margin:0}')
  age(root, 'about.html', T0)
  age(root, 'index.html', T0 + 1)
  age(root, 'styles/main.css', T0 + 60) /* newest edit is CSS */
  freshGlobals({ cwd: root })
  const mod = await importFresh()
  const ctx = makeCtx(makeFiles(root), {}, restQueue(okShip))
  mod.default.register(ctx)
  const btn = ctx.registered.find((c) => c.id === 'taste-roll').render()
  await click(btn)
  const pane = globalThis.__tc.workspaces.at(-1).options.render()
  const header = allText(pane.children[0]).join(' ')
  assert.ok(header.includes('index.html'), 'nearest HTML chosen and named')
  assert.match(header, /main\.css/, 'the CSS edit that drove the choice is named')
})

test('R3: a sibling project under a wider grant is NEVER substituted', async () => {
  const wsRoot = mkdtempSync(join(tmpdir(), 'tasteroll-sib-'))
  mkdirSync(join(wsRoot, 'project'))
  writeFileSync(join(wsRoot, 'sibling.html'), '<html><body>sibling project — never this</body></html>')
  writeFileSync(join(wsRoot, 'project', 'notes.md'), 'no html here')
  const files = makeFiles(wsRoot) /* grant root = wsRoot (an ANCESTOR of cwd) */
  freshGlobals({ cwd: join(wsRoot, 'project') })
  const mod = await importFresh()
  const ctx = makeCtx(files, {}, restQueue(okShip))
  mod.default.register(ctx)
  const btn = ctx.registered.find((c) => c.id === 'taste-roll').render()
  await click(btn)
  const pane = globalThis.__tc.workspaces.at(-1).options.render()
  const text = allText(pane).join(' ')
  assert.match(text, /No HTML/, 'no-HTML state shown in the strip (R5), not a sibling substitution')
  assert.ok(!text.includes('sibling project'), 'sibling never read or shown')
})

test('R5: no HTML in workspace → strip says so in the pane (not only a toast)', async () => {
  const root = mkdtempSync(join(tmpdir(), 'tasteroll-empty-'))
  writeFileSync(join(root, 'tasteroll.html'), '<html><body>demo</body></html>')
  writeFileSync(join(root, 'main.py'), 'print(1)')
  freshGlobals({ cwd: root })
  const mod = await importFresh()
  const ctx = makeCtx(makeFiles(root), {}, restQueue(okShip))
  mod.default.register(ctx)
  const btn = ctx.registered.find((c) => c.id === 'taste-roll').render()
  await click(btn)
  assert.ok(globalThis.__tc.workspaces.length >= 1, 'pane opened with the no-HTML state')
  const text = allText(globalThis.__tc.workspaces.at(-1).options.render()).join(' ')
  assert.match(text, /No HTML/)
  assert.match(text, /tasteroll\.html is never used/)
  assert.ok(globalThis.__tc.notifies.some((n) => /No HTML/.test(n)), 'plus a toast')
  assert.ok(!ctx._store.comparisons, 'nothing persisted for the no-HTML state')
})

test('R5: host without openWorkspace → honest compatibility error, NO reads, NO persist', async () => {
  const root = fixtureProject()
  freshGlobals({ cwd: root })
  const mod = await importFresh()
  const sdk = await import('./stubs/plugin-sdk.mjs')
  const files = makeFiles(root)
  const reads = []
  const origRead = files.readText
  files.readText = async (...a) => { reads.push(a[1]); return origRead(...a) }
  const ctx = makeCtx(files, {}, restQueue(okShip))
  const prev = sdk.host.openWorkspace
  sdk.host.openWorkspace = undefined
  try {
    mod.default.register(ctx)
    const btn = ctx.registered.find((c) => c.id === 'taste-roll').render()
    await click(btn)
    assert.equal(reads.length, 0, 'no user file read before the capability check')
    assert.equal(globalThis.__tc.workspaces.length, 0)
    assert.ok(!ctx._store.comparisons, 'no phantom rolled column persisted')
    assert.equal(globalThis.__tc.errors.length, 1, 'one honest compatibility error')
    assert.match(globalThis.__tc.errors[0], /openWorkspace/)
  } finally {
    sdk.host.openWorkspace = prev
  }
})

test('R5: openWorkspace throws mid-click → column rolled back, nothing persisted', async () => {
  const root = fixtureProject()
  freshGlobals({ cwd: root, openWorkspaceBroken: true })
  const mod = await importFresh()
  const rest = restQueue(okShip)
  const ctx = makeCtx(makeFiles(root), {}, rest)
  mod.default.register(ctx)
  const btn = ctx.registered.find((c) => c.id === 'taste-roll').render()
  await click(btn)
  assert.ok(!ctx._store.comparisons, 'failed host open persists nothing')
  assert.equal(globalThis.__tc.errors.filter((e) => /comparison pane/.test(e)).length, 1, 'honest error about the pane')
  assert.equal(rest.calls.length, 0, 'gate never ran for a column the host refused')
})

test('sticky surface: later clicks keep rolling the same named file', async () => {
  const root = fixtureProject()
  freshGlobals({ cwd: root })
  const mod = await importFresh()
  const rest = restQueue(okShip, okShip)
  const ctx = makeCtx(makeFiles(root), {}, rest)
  mod.default.register(ctx)
  const btn = ctx.registered.find((c) => c.id === 'taste-roll').render()
  await click(btn)
  /* a NEWER html appears after the first roll — the comparison stays on its surface */
  writeFileSync(join(root, 'other.html'), '<html><body><h1>My own work</h1><p>Real project content.</p></body></html>')
  age(root, 'other.html', T0 + 90)
  await click(btn)
  const pane = globalThis.__tc.workspaces.at(-1).options.render()
  const header = allText(pane.children[0]).join(' ')
  assert.ok(header.includes('app.html'), 'same surface kept while it exists')
  assert.ok(frameProps(paneColumns(pane)[0]).srcDoc.includes('My own work'))
})

test('same frozen clock → same roll sequence (seeded engine determinism)', async () => {
  const root = fixtureProject()
  const realNow = Date.now
  Date.now = () => 1770000000000
  try {
    const rollLabels = async () => {
      freshGlobals({ cwd: root })
      const mod = await importFresh()
      const ctx = makeCtx(makeFiles(root), {}, restQueue(okShip, okShip))
      mod.default.register(ctx)
      const btn = ctx.registered.find((c) => c.id === 'taste-roll').render()
      await click(btn)
      await click(btn)
      const cols = paneColumns(globalThis.__tc.workspaces.at(-1).options.render())
      return cols.slice(1).map((c) => {
        const srcDoc = frameProps(c).srcDoc
        const m = srcDoc.match(/data-ref="(\w+)" data-vibe="(\w+)" data-mode="(\w+)" data-sig="([\w-]+)"/)
        return m && `${m[1]}/${m[2]}/${m[3]}/${m[4]}`
      })
    }
    assert.deepEqual(await rollLabels(), await rollLabels())
  } finally {
    Date.now = realNow
  }
})

test('folder grant is requested when cwd is not covered', async () => {
  const root = fixtureProject()
  let asked = 0
  freshGlobals({ cwd: root })
  const mod = await importFresh()
  const files = makeFiles(root, {
    folders: [],
    requestFolder: async () => { asked += 1; return { ok: true, folder: { id: 'f1', name: 'proj', path: root } } }
  })
  const ctx = makeCtx(files, {}, restQueue(okShip))
  mod.default.register(ctx)
  const btn = ctx.registered.find((c) => c.id === 'taste-roll').render()
  await click(btn)
  assert.equal(asked, 1, 'picker shown once')
  assert.ok(globalThis.__tc.workspaces.length >= 1)
})

test('remote gateway: a workspace no local grant covers is read through the agent half, no picker', async () => {
  const root = fixtureProject()
  freshGlobals({ cwd: root })
  const mod = await importFresh()
  let asked = 0
  const files = makeFiles(root, { folders: [], requestFolder: async () => { asked += 1; return { ok: true, folder: null } } })
  const local = makeFiles(root)
  const seen = []
  const audits = restQueue(okShip)
  const rest = async (path, opts) => {
    if (!path.startsWith('/files/')) return audits(path, opts)
    seen.push([path, opts.body.path])
    assert.equal(opts.method, 'POST')
    assert.equal(opts.body.cwd, root, 'every file call is scoped to the session cwd')
    const op = path.slice('/files/'.length)
    if (op === 'root') return { ok: true, path: root }
    if (op === 'list') return local.list('f1', opts.body.path)
    if (op === 'stat') return local.stat('f1', opts.body.path)
    if (op === 'read') return local.readText('f1', opts.body.path)
    return { ok: false, error: 'bad-op', message: op }
  }
  const ctx = makeCtx(files, {}, rest)
  mod.default.register(ctx)
  await click(ctx.registered.find((c) => c.id === 'taste-roll').render())
  assert.equal(asked, 0, 'no local folder picker for a remote workspace')
  assert.ok(seen.some(([p, rel]) => p === '/files/read' && rel === 'app.html'), JSON.stringify(seen))
  assert.equal(globalThis.__tc.errors.length, 0, globalThis.__tc.errors.join(' | '))
  assert.equal(paneColumns(globalThis.__tc.workspaces.at(-1).options.render()).length, 2, 'original + one roll')
  assert.equal(audits.calls.length, 1, 'the rolled column still goes to the gate')
})

for (const code of ['outside-home', 'protected']) {
  test(`remote gateway refuses the cwd (${code}) → says why, no picker, no pane`, async () => {
    const root = fixtureProject()
    freshGlobals({ cwd: root })
    const mod = await importFresh()
    let asked = 0
    const files = makeFiles(root, { folders: [], requestFolder: async () => { asked += 1; return { ok: true, folder: null } } })
    const audits = restQueue(okShip)
    const rest = async (path, opts) => {
      if (!path.startsWith('/files/')) return audits(path, opts)
      return { ok: false, error: code, message: 'refused' }
    }
    const ctx = makeCtx(files, {}, rest)
    mod.default.register(ctx)
    await click(ctx.registered.find((c) => c.id === 'taste-roll').render())
    assert.equal(asked, 0, 'a local picker cannot fix a refused gateway workspace')
    assert.equal(globalThis.__tc.workspaces.length, 0)
    assert.ok(globalThis.__tc.notifies.some((n) => /project folder/i.test(n) && n.includes(root)), JSON.stringify(globalThis.__tc.notifies))
  })
}

test('cancelled grant → polite notify, no pane, no read', async () => {
  const root = fixtureProject()
  freshGlobals({ cwd: root })
  const mod = await importFresh()
  const files = makeFiles(root, { folders: [], requestFolder: async () => ({ ok: true, folder: null }) })
  const reads = []
  const orig = files.readText
  files.readText = async (...a) => { reads.push(a[1]); return orig(...a) }
  const ctx = makeCtx(files, {}, restQueue(okShip))
  mod.default.register(ctx)
  const btn = ctx.registered.find((c) => c.id === 'taste-roll').render()
  await click(btn)
  assert.equal(globalThis.__tc.workspaces.length, 0)
  assert.equal(reads.length, 0)
  assert.ok(globalThis.__tc.notifies.some((n) => /grant/i.test(n)))
  assert.ok(!ctx._store.comparisons)
})

test('restored columns show "not audited this session"; a stray stored verdict never stamps SHIP', async () => {
  const root = fixtureProject()
  freshGlobals({ cwd: root })
  /* Session 1: one real, gated roll — storage keeps { seed, roll } only. */
  const first = makeCtx(makeFiles(root), {}, restQueue(okShip))
  ;(await importFresh()).default.register(first)
  await click(first.registered.find((c) => c.id === 'taste-roll').render())
  const stored = JSON.parse(JSON.stringify(first._store.comparisons))
  const key = `roll:${root}`
  assert.deepEqual(Object.keys(stored[key].columns[0]).sort(), ['rating', 'reason', 'roll', 'seed', 'src'], 'no gate is persisted; only roll identity and the user\'s own rating')

  for (const stray of [{}, { verdict: 'SHIP' }, { gate: 'SHIP', reasons: [] }, { verdict: 'SHIP', restored: false }]) {
    freshGlobals({ cwd: root })
    const seeded = JSON.parse(JSON.stringify(stored))
    Object.assign(seeded[key].columns[0], stray)
    /* Session 2: the stored column comes back; the new click is HOLD. */
    const ctx = makeCtx(makeFiles(root), { comparisons: seeded }, restQueue(okHold))
    ;(await importFresh()).default.register(ctx)
    await click(ctx.registered.find((c) => c.id === 'taste-roll').render())
    const cols = paneColumns(globalThis.__tc.workspaces.at(-1).options.render())
    assert.equal(cols.length, 3, 'original + restored + new')
    const restored = allText(cols[1].children[0]).join(' ')
    assert.match(restored, /not audited this session/, `restored column with ${JSON.stringify(stray)}`)
    assert.doesNotMatch(restored, /SHIP|gate passed/, `stored ${JSON.stringify(stray)} must not stamp SHIP`)
    assert.match(allText(cols[2].children[0]).join(' '), /HOLD/)
  }
})

test('corrupt or oversized stored comparisons never break a roll, and history stays capped', async () => {
  const root = fixtureProject()
  for (const bad of [null, 'junk', 7, ['x'], true]) {
    freshGlobals({ cwd: root })
    const ctx = makeCtx(makeFiles(root), { comparisons: bad }, restQueue(okShip))
    ;(await importFresh()).default.register(ctx)
    await click(ctx.registered.find((c) => c.id === 'taste-roll').render())
    const saved = ctx._store.comparisons
    assert.ok(saved && typeof saved === 'object' && !Array.isArray(saved), `comparisons repaired from ${JSON.stringify(bad)}`)
    assert.ok(saved[`roll:${root}`], 'this click was saved')
  }
  /* One entry per workspace folder ever used: bounded, newest kept. */
  const many = {}
  for (let i = 0; i < 80; i++) many[`roll:/old/${i}`] = { columns: [{ seed: 1, roll: {} }] }
  freshGlobals({ cwd: root })
  const ctx = makeCtx(makeFiles(root), { comparisons: many }, restQueue(okShip))
  ;(await importFresh()).default.register(ctx)
  await click(ctx.registered.find((c) => c.id === 'taste-roll').render())
  const keys = Object.keys(ctx._store.comparisons)
  assert.ok(keys.length <= 40, `capped at 40 workspaces, got ${keys.length}`)
  assert.ok(keys.includes(`roll:${root}`), 'the current workspace survives the cap')
})

test('restored history under a WIDER grant rebases to the same absolute file, never a sibling', async () => {
  const wsRoot = mkdtempSync(join(tmpdir(), 'tasteroll-rebase-'))
  const app = join(wsRoot, 'app')
  mkdirSync(app)
  writeFileSync(join(app, 'index.html'), '<html><body><h1>the app page</h1></body></html>')
  writeFileSync(join(wsRoot, 'index.html'), '<html><body>sibling root page — never this</body></html>')
  /* Session 1: grant == the app folder; the comparison is saved on app/index.html. */
  freshGlobals({ cwd: app })
  const first = makeCtx(makeFiles(app), {}, restQueue(okShip))
  ;(await importFresh()).default.register(first)
  await click(first.registered.find((c) => c.id === 'taste-roll').render())
  const stored = JSON.parse(JSON.stringify(first._store.comparisons))
  /* Session 2: same cwd, but the grant is now the PARENT folder. */
  freshGlobals({ cwd: app })
  const ctx = makeCtx(makeFiles(wsRoot), { comparisons: stored }, restQueue(okShip))
  ;(await importFresh()).default.register(ctx)
  await click(ctx.registered.find((c) => c.id === 'taste-roll').render())
  const pane = globalThis.__tc.workspaces.at(-1).options.render()
  const docs = paneColumns(pane).map((c) => frameProps(c).srcDoc || '').join(' ')
  assert.ok(docs.includes('the app page'), 'rolled the same absolute file')
  assert.ok(!docs.includes('sibling root page'), 'the sibling at the old relative path is never read')
})

/* ---- taste learner + one-tap feedback ------------------------------------ */

function memStore(init = {}) {
  const s = { ...init }
  return { get: (k, fb) => (k in s ? JSON.parse(JSON.stringify(s[k])) : fb), set: (k, v) => { s[k] = JSON.parse(JSON.stringify(v)) }, _s: s }
}
function seededRng(seed) {
  let a = seed >>> 0
  return () => { a = (a + 0x6D2B79F5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296 }
}

test('learner: keeps on one look and passes on another steer later rolls', async () => {
  const mod = await importFresh()
  const t = mod.createTaste(memStore(), seededRng(7))
  for (let i = 0; i < 12; i++) {
    t.rate({ ref: 'mineral', vibe: 'warm', mode: 'dark', sig: 'rule' }, 'learned', 1)
    t.rate({ ref: 'brutalist', vibe: 'stark', mode: 'light', sig: 'bento' }, 'learned', 0)
  }
  let mineral = 0, brutalist = 0, learned = 0
  for (let i = 0; i < 200; i++) {
    const p = t.choose(1000 + i * 7919)
    if (p.src !== 'learned') continue
    learned++
    if (p.roll.ref === 'mineral') mineral++
    if (p.roll.ref === 'brutalist') brutalist++
  }
  assert.ok(learned > 120, `most rolls are learned (got ${learned}/200)`)
  assert.ok(mineral / learned > 0.5, `kept look dominates learned rolls (mineral ${mineral}/${learned}, chance is 1/8)`)
  assert.ok(brutalist / learned < 0.05, `passed look is avoided (brutalist ${brutalist}/${learned})`)
})

test('learner: every 10th roll is a random holdout and ~15% explore; nothing learned → plain seed', async () => {
  const mod = await importFresh()
  const fresh = mod.createTaste(memStore(), seededRng(1))
  const p0 = fresh.choose(4242)
  assert.equal(p0.src, 'random')
  assert.equal(p0.seed, 4242, 'no ratings yet → the plain seed, unchanged')
  const t = mod.createTaste(memStore(), seededRng(3))
  t.rate({ ref: 'Swiss', vibe: 'serious', mode: 'light', sig: 'rule' }, 'random', 1)
  const srcs = []
  for (let i = 1; i <= 100; i++) srcs.push(t.choose(i * 31).src)
  for (let i = 9; i < 100; i += 10) assert.equal(srcs[i], 'random', `roll ${i + 1} is a holdout`)
  const random = srcs.filter((s) => s === 'random').length
  assert.ok(random >= 15 && random <= 40, `holdout + exploration share is sane (${random}/100)`)
})

test('learner: rolls back to the last snapshot when tuned rolls lose to random ones', async () => {
  const mod = await importFresh()
  const store = memStore()
  const t = mod.createTaste(store, seededRng(5))
  const good = { ref: 'folio', vibe: 'refined', mode: 'light', sig: 'rule' }
  for (let i = 0; i < 10; i++) t.rate(good, 'learned', 1) /* snapshot taken here */
  const snap = JSON.stringify(store._s.taste.snaps.at(-1))
  for (let i = 0; i < 5; i++) assert.equal(t.rate(good, 'random', 1), null)
  let msg = null
  const bad = { ref: 'maximalist', vibe: 'decorative', mode: 'dual', sig: 'sixling' }
  for (let i = 0; i < 25 && !msg; i++) msg = t.rate(bad, 'learned', 0)
  assert.match(msg || '', /rolled its taste back/)
  assert.equal(JSON.stringify(store._s.taste.post), snap, 'posterior restored from the snapshot')
})

test('learner: hostile stored taste is sanitized, never trusted', async () => {
  const mod = await importFresh()
  const t = mod.createTaste(memStore({ taste: { v: 1, post: { ref: { mineral: [NaN, -1], Swiss: [1e9, 1] } }, rolls: -4, log: [{ src: 'evil', y: 7 }, 'x'], snaps: 'no' } }))
  const st = t.stats()
  assert.equal(st.ratings, 0)
  assert.deepEqual(Object.values(st.top), [null, null, null, null, null])
  assert.equal(t.choose(99).seed, 99)
})

test('feedback: Keep / Pass on a column, reason chips, toggle off, palette commands, Reset taste', async () => {
  const root = fixtureProject()
  freshGlobals({ cwd: root })
  const mod = await importFresh()
  const ctx = makeCtx(makeFiles(root), {}, restQueue(okShip, okHold))
  mod.default.register(ctx)
  const btn = ctx.registered.find((c) => c.id === 'taste-roll').render()
  await click(btn)
  const render = () => globalThis.__tc.workspaces.at(-1).options.render()
  const buttons = (node, out = []) => {
    if (node && typeof node === 'object') {
      if (typeof node.type === 'function') buttons(node.type(node.props), out)
      else {
        if (node.type === 'button') out.push(node)
        if (typeof node.children !== 'undefined') [].concat(node.children).forEach((c) => buttons(c, out))
      }
    }
    return out
  }
  const colButtons = () => buttons(paneColumns(render())[1])
  const byText = (list, t) => list.find((b) => [].concat(b.children).join('').includes(t) || (t === 'Keep' && /^Keep roll/.test(b.props['aria-label'] || '')) || (t === 'Pass' && /^Pass on roll/.test(b.props['aria-label'] || '')))

  let keep = byText(colButtons(), 'Keep')
  assert.ok(keep && byText(colButtons(), 'Pass'), 'every rolled column offers Keep and Pass')
  assert.equal(keep.props['aria-pressed'], false)
  assert.match(keep.props['aria-label'], /Keep roll 1/)
  assert.match(allText(render()).join(' '), /Keep or pass each roll/, 'first-run hint explains the learner')

  await click(keep)
  keep = byText(colButtons(), 'Keep')
  assert.equal(keep.props['aria-pressed'], true)
  assert.match([].concat(keep.children).join(''), /Kept/, 'pressed state is spelled out, not colour alone')
  assert.equal(ctx._store.taste.log.length, 1, 'one rating logged')
  assert.equal(ctx._store.comparisons[Object.keys(ctx._store.comparisons)[0]].columns[0].rating, 1, 'rating persists with the column')
  const chip = byText(colButtons(), 'Colour')
  assert.ok(chip && byText(colButtons(), 'Layout'), 'one-tap reason chips appear after rating')
  await click(chip)
  assert.match(allText(paneColumns(render())[1]).join(' '), /Kept for the colour/)
  assert.equal(byText(colButtons(), 'Type'), undefined, 'chips go away once a reason is given')
  assert.match(allText(render()).join(' '), /Learning from 1 rating/)

  await click(byText(colButtons(), 'Keep'))
  assert.equal(byText(colButtons(), 'Keep').props['aria-pressed'], false, 'tapping again clears the rating')
  assert.equal(ctx._store.taste.log.length, 0)

  const passCmd = ctx.registered.find((c) => c.id === 'taste-roll-pass')
  assert.ok(passCmd && ctx.registered.find((c) => c.id === 'taste-roll-keep'), 'keep/pass are in the command palette')
  passCmd.data.run()
  assert.equal(byText(colButtons(), 'Pass').props['aria-pressed'], true, 'palette Pass rates the latest column')

  const reset = buttons(render()).find((b) => [].concat(b.children).join('') === 'Reset taste')
  assert.ok(reset)
  await click(reset)
  assert.equal(ctx._store.taste.log.length, 0, 'Reset taste forgets everything')
  assert.equal(byText(colButtons(), 'Pass').props['aria-pressed'], false)
})

test('feedback: Keep, Pass and reason chips are 44px touch targets with full-ink text', () => {
  /* The pane's own source: the vendored theme below it has its own floors. */
  const src = readFileSync(new URL('../src/pane.js', import.meta.url), 'utf8')
  const btn = src.slice(src.indexOf('const FEEDBACK_BTN'), src.indexOf('function FeedbackRow'))
  assert.match(btn, /minHeight: '2\.75rem',\n  minWidth: '2\.75rem'/, 'Keep/Pass are at least 44px')
  assert.match(btn, /const CHIP = \{[^}]*minHeight: '2\.75rem'/, 'reason chips are at least 44px')
  assert.match(btn, /PRESSED = \{[^}]*border: '2px solid currentColor'/, 'pressed state shows by shape, not tint alone')
  assert.doesNotMatch(src, /opacity:/, 'no faded text: contrast stays the theme pair')
})

/* F25: stamps are announced politely; icon/file buttons carry accessible names. */
function findAll(node, pred, out = []) {
  if (!node || typeof node !== 'object') return out
  if (typeof node.type === 'function') return findAll(node.type(node.props), pred, out)
  if (pred(node)) out.push(node)
  if (typeof node.children !== 'undefined') [].concat(node.children).forEach((c) => findAll(c, pred, out))
  return out
}

test('F25/#23: ONE pane-level polite live region announces only the changed column; stamps are not live', async () => {
  const root = fixtureProject()
  freshGlobals({ cwd: root })
  const ctx = makeCtx(makeFiles(root), {}, restQueue(okShip, okHold, oldBusy))
  ;(await importFresh()).default.register(ctx)
  const button = ctx.registered.find((c) => c.id === 'taste-roll').render()
  assert.ok(button.props['aria-label'], 'composer button has an aria-label')
  await click(button)
  await click(ctx.registered.find((c) => c.id === 'taste-roll').render())
  await click(ctx.registered.find((c) => c.id === 'taste-roll').render())
  const render = () => globalThis.__tc.workspaces.at(-1).options.render()
  const pane = render()
  const live = findAll(pane, (n) => n.props && (n.props['aria-live'] || n.props.role === 'status' || n.props.role === 'alert'))
  assert.equal(live.length, 1, 'exactly one live region in the whole pane')
  assert.equal(live[0].props['aria-live'], 'polite')
  assert.equal(live[0].props.role, 'status')
  const said = allText(live[0]).join('')
  assert.match(said, /^Roll 3: GATE BUSY/, 'it speaks the column that just changed')
  assert.doesNotMatch(said, /Roll 1|Roll 2/, 'and only that column')
  /* Per-column stamps still SHOW every verdict, just not as live regions. */
  const cols = paneColumns(pane)
  const texts = cols.slice(1).map((c) => allText(c.children[0]).join(' '))
  assert.match(texts[0], /SHIP/)
  assert.match(texts[1], /HOLD/)
  assert.match(texts[2], /GATE BUSY/)
  cols.slice(1).forEach((c) => assert.equal(findAll(c, (n) => n.props && (n.props['aria-live'] || n.props.role === 'status')).length, 0, 'no live region inside a column'))
  /* A re-render with no new change carries the same text: nothing new to say. */
  assert.equal(allText(findAll(render(), (n) => n.props && n.props['aria-live'])[0]).join(''), said)
})

/* ---- #21/#22: non-verdict gate responses ------------------------------- */

const oldBusy = { ok: false, verdict: 'HOLD', hold_reasons: ['gate busy: another roll audit is running; click again when it finishes'], error: 'gate busy: another roll audit is running; click again when it finishes' }
const oldRefused = { ok: false, verdict: 'HOLD', hold_reasons: ['column is not self-contained: relative subresources (logo.png) cannot be audited from srcdoc; inline them or audit the built page'], error: 'column is not self-contained: relative subresources (logo.png) cannot be audited from srcdoc; inline them or audit the built page' }
const oldError = { ok: false, verdict: 'HOLD', hold_reasons: ['roll audit failed: boom'], error: 'roll audit failed: boom' }
const newBusy = { ...oldBusy, kind: 'busy' }
const newError = { ok: false, verdict: 'HOLD', kind: 'error', hold_reasons: ['audit did not produce evidence'], error: 'audit did not produce evidence' }

function retryButton(colNode, index) {
  return findAll(colNode, (n) => n.type === 'button' && n.props['aria-label'] === `Retry the gate on roll ${index + 1}`)[0]
}

/* The learned posterior only (choose() also saves a roll counter). A roll's
 * fresh posterior is the flat Beta(1, 1) prior everywhere. */
const FLAT = (post) => Object.values(post).every((dim) => Object.values(dim).every(([a, b]) => a === 1 && b === 1))
const tasteOf = (ctx) => {
  const post = ctx._store.taste && ctx._store.taste.post
  return post && !FLAT(post) ? JSON.stringify(post) : 'flat'
}

for (const [name, busy] of [['old backend (inferred)', oldBusy], ['typed kind', newBusy]]) {
  test(`#21/#22 busy (${name}) → not a verdict, no learning, Retry offered; Retry yields a real verdict`, async () => {
    const root = fixtureProject()
    freshGlobals({ cwd: root })
    const rest = restQueue(busy, okHold)
    const ctx = makeCtx(makeFiles(root), {}, rest)
    ;(await importFresh()).default.register(ctx)
    const before = tasteOf(ctx)
    await click(ctx.registered.find((c) => c.id === 'taste-roll').render())
    const render = () => globalThis.__tc.workspaces.at(-1).options.render()
    let col = paneColumns(render())[1]
    const text = allText(col.children[0]).join(' ')
    assert.match(text, /GATE BUSY/)
    assert.doesNotMatch(text, /\bHOLD\b|SHIP/, 'busy is never stamped as a verdict')
    assert.equal(tasteOf(ctx), before, 'a busy response teaches the learner nothing')
    const retry = retryButton(col, 0)
    assert.ok(retry, 'a visible Retry button')
    assert.equal(retry.props.type, 'button', 'a native button: focusable and keyboard-operable')
    await click(retry)
    assert.equal(rest.calls.length, 2, 'Retry re-ran the audit')
    assert.equal(rest.calls[1].opts.body.html, rest.calls[0].opts.body.html, 'on the same column srcdoc')
    col = paneColumns(render())[1]
    const after = allText(col.children[0]).join(' ')
    assert.match(after, /HOLD/)
    assert.match(after, /contrast/)
    assert.equal(retryButton(col, 0), undefined, 'a verdict offers no Retry')
    assert.notEqual(tasteOf(ctx), before, 'the real HOLD verdict IS weak negative signal')
    assert.equal(paneColumns(render()).length, 2, 'retry re-audits in place; no extra column')
  })
}

test('#21 refused and error responses (inferred and typed, transport too) never touch the learner', async () => {
  const root = fixtureProject()
  freshGlobals({ cwd: root })
  const rest = restQueue(oldRefused, oldError, newError, { ...oldRefused, kind: 'refused' }, new Error('socket hang up'))
  const ctx = makeCtx(makeFiles(root), {}, rest)
  ;(await importFresh()).default.register(ctx)
  const before = tasteOf(ctx)
  for (let i = 0; i < 5; i++) await click(ctx.registered.find((c) => c.id === 'taste-roll').render())
  assert.equal(rest.calls.length, 5)
  assert.equal(tasteOf(ctx), before, 'no non-verdict response reached the learner')
  const cols = paneColumns(globalThis.__tc.workspaces.at(-1).options.render()).slice(1)
  const texts = cols.map((c) => allText(c.children[0]).join(' '))
  assert.match(texts[0], /NOT AUDITABLE/)
  assert.match(texts[0], /not self-contained/)
  assert.match(texts[1], /NOT AUDITED/)
  assert.match(texts[1], /roll audit failed: boom/)
  assert.match(texts[2], /NOT AUDITED/)
  assert.match(texts[3], /NOT AUDITABLE/)
  assert.match(texts[4], /socket hang up/)
  texts.forEach((t) => assert.doesNotMatch(t, /\bHOLD\b|SHIP/))
  cols.forEach((c, i) => assert.ok(retryButton(c, i), `column ${i + 1} offers Retry`))
})

test('#22 a second roll while an audit runs waits its turn: no gate-busy HOLD, both get real verdicts', async () => {
  const root = fixtureProject()
  freshGlobals({ cwd: root })
  /* A backend with the real single audit lock: a call that arrives while
   * another is running answers "gate busy" (the bug's trigger). */
  const pending = []
  let running = 0
  const calls = []
  const rest = async (path, opts) => {
    if (path.startsWith('/files/')) return { ok: false, error: 'unavailable' }
    calls.push({ path, opts })
    if (running) return oldBusy
    running++
    return new Promise((resolve) => pending.push((r) => { running--; resolve(r) }))
  }
  const ctx = makeCtx(makeFiles(root), {}, rest)
  ;(await importFresh()).default.register(ctx)
  const before = tasteOf(ctx)
  const roll = () => click(ctx.registered.find((c) => c.id === 'taste-roll').render())
  const render = () => globalThis.__tc.workspaces.at(-1).options.render()
  await roll()
  await roll() /* while roll 1's audit is still running */
  assert.equal(calls.length, 1, 'the second audit is queued, not sent into the lock')
  let cols = paneColumns(render())
  assert.equal(cols.length, 3)
  assert.match(allText(cols[1].children[0]).join(' '), /auditing this column/)
  assert.match(allText(cols[2].children[0]).join(' '), /waiting for the gate/)
  pending.shift()(okShip)
  for (let i = 0; i < 40; i++) await new Promise((r) => setImmediate(r))
  assert.equal(calls.length, 2, 'roll 2 audits once roll 1 is done')
  assert.match(allText(paneColumns(render())[2].children[0]).join(' '), /auditing this column/)
  pending.shift()(okShip)
  for (let i = 0; i < 40; i++) await new Promise((r) => setImmediate(r))
  cols = paneColumns(render())
  const texts = cols.slice(1).map((c) => allText(c.children[0]).join(' '))
  texts.forEach((t) => assert.match(t, /SHIP/))
  texts.forEach((t) => assert.doesNotMatch(t, /HOLD|BUSY/))
  assert.equal(tasteOf(ctx), before, 'SHIP verdicts and the queue left the learner alone')
})

test('#22 a gate-busy answer (another client holds the lock) is retryable, never permanent', async () => {
  const root = fixtureProject()
  freshGlobals({ cwd: root })
  const rest = restQueue(okShip, oldBusy, okShip)
  const ctx = makeCtx(makeFiles(root), {}, rest)
  ;(await importFresh()).default.register(ctx)
  const roll = () => click(ctx.registered.find((c) => c.id === 'taste-roll').render())
  const render = () => globalThis.__tc.workspaces.at(-1).options.render()
  await roll()
  await roll()
  let col = paneColumns(render())[2]
  assert.match(allText(col.children[0]).join(' '), /GATE BUSY/)
  await click(retryButton(col, 1))
  col = paneColumns(render())[2]
  assert.match(allText(col.children[0]).join(' '), /SHIP/)
  assert.match(allText(findAll(render(), (n) => n.props && n.props['aria-live'])[0]).join(''), /^Roll 2: SHIP/)
})
