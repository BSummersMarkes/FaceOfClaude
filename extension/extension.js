// Claude face - VS Code extension host side.
// Tails ~/.claude-face/events.jsonl, keeps the persistent state, and feeds the
// murmuration webview.
'use strict';
const vscode = require('vscode');
const fs = require('fs');
const path = require('path');
const os = require('os');
const engine = require('./state');

const DIR = process.env.CLAUDE_FACE_DIR || path.join(os.homedir(), '.claude-face');
const EVENTS = path.join(DIR, 'events.jsonl');
const STATE = path.join(DIR, 'state.json');
const ROTATE_BYTES = 5 * 1024 * 1024;

let state = engine.emptyState();
let views = new Set();
let saveTimer = null, pushTimer = null, pollTimer = null;
let statusItem = null;

function load() {
  try { state = Object.assign(engine.emptyState(), JSON.parse(fs.readFileSync(STATE, 'utf8'))); } catch (e) { state = engine.emptyState(); }
}

function save() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    try { fs.mkdirSync(DIR, { recursive: true }); fs.writeFileSync(STATE + '.tmp', JSON.stringify(state)); fs.renameSync(STATE + '.tmp', STATE); } catch (e) {}
  }, 1500);
}

function push() {
  clearTimeout(pushTimer);
  pushTimer = setTimeout(() => {
    const snap = engine.snapshot(state, Date.now());
    for (const v of views) v.webview.postMessage({ type: 'snapshot', data: snap });
    updateStatusItem(snap);
  }, 120);
}

function readNew() {
  let size;
  try { size = fs.statSync(EVENTS).size; } catch (e) { return; }
  if (size < state.offset) state.offset = 0;
  if (size === state.offset) return;
  const fd = fs.openSync(EVENTS, 'r');
  try {
    const len = size - state.offset;
    const buf = Buffer.alloc(len);
    fs.readSync(fd, buf, 0, len, state.offset);
    const text = buf.toString('utf8');
    const lastNl = text.lastIndexOf('\n');
    if (lastNl < 0) return;
    for (const line of text.slice(0, lastNl).split('\n')) {
      if (!line.trim()) continue;
      try { engine.apply(state, JSON.parse(line)); } catch (e) {}
    }
    state.offset += Buffer.byteLength(text.slice(0, lastNl + 1), 'utf8');
  } finally { fs.closeSync(fd); }
  engine.prune(state, Date.now());
  if (state.offset > ROTATE_BYTES) {
    try { fs.renameSync(EVENTS, path.join(DIR, 'events-' + Date.now() + '.jsonl')); state.offset = 0; } catch (e) {}
  }
  save(); push();
}

function phaseLabel(s, now) {
  if (s.errAt && now - s.errAt < 6000) return 'unsure';
  if (s.phase === 'waiting') return now - s.phaseAt > 180000 ? 'resting' : 'your turn';
  if (s.phase === 'asking') return 'needs you';
  if (s.phase === 'working') return now - s.phaseAt > 120000 ? 'thinking' : (s.tool || 'working');
  return s.phase || 'idle';
}

function updateStatusItem(snap) {
  if (!statusItem) return;
  const now = Date.now();
  const live = snap.sessions;
  const label = live.length ? live.map(s => phaseLabel(s, now)).join(' · ') : 'resting';
  statusItem.text = '$(pulse) Claude: ' + label;
  statusItem.tooltip = 'Show Claude face (' + snap.points.length + ' things remembered)';
}

async function showFace() {
  try { await vscode.commands.executeCommand('workbench.view.extension.claudeFace'); } catch (e) {}
  try { await vscode.commands.executeCommand('claudeFace.view.focus'); } catch (e) {}
}

class FaceView {
  constructor(ctx) { this.ctx = ctx; }
  resolveWebviewView(view) {
    view.webview.options = { enableScripts: true, localResourceRoots: [vscode.Uri.file(path.join(this.ctx.extensionPath, 'media'))] };
    const js = view.webview.asWebviewUri(vscode.Uri.file(path.join(this.ctx.extensionPath, 'media', 'face.js')));
    const nonce = Math.random().toString(36).slice(2);
    view.webview.html = `<!DOCTYPE html><html><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'nonce-${nonce}' ${view.webview.cspSource};">
<style>html,body{margin:0;padding:0;height:100%;overflow:hidden;background:transparent}
canvas{display:block;width:100%;height:100%}
#tip{position:absolute;pointer-events:none;font:11px var(--vscode-font-family);color:var(--vscode-foreground);background:var(--vscode-editorHoverWidget-background);border:1px solid var(--vscode-editorHoverWidget-border);padding:2px 6px;border-radius:3px;display:none;white-space:nowrap}
#status{position:absolute;left:8px;right:8px;bottom:6px;font:11px var(--vscode-font-family);color:var(--vscode-descriptionForeground);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}</style>
</head><body><canvas id="cv"></canvas><div id="tip"></div><div id="status"></div>
<script nonce="${nonce}" src="${js}"></script></body></html>`;
    views.add(view);
    view.onDidDispose(() => views.delete(view));
    view.webview.onDidReceiveMessage(m => { if (m && m.type === 'ready') push(); });
    push();
  }
}

function activate(ctx) {
  fs.mkdirSync(DIR, { recursive: true });
  load();
  readNew();
  ctx.subscriptions.push(vscode.window.registerWebviewViewProvider('claudeFace.view', new FaceView(ctx), { webviewOptions: { retainContextWhenHidden: true } }));
  fs.watchFile(EVENTS, { interval: 400 }, () => readNew());
  pollTimer = setInterval(push, 20000);
  ctx.subscriptions.push({ dispose: () => { fs.unwatchFile(EVENTS); clearInterval(pollTimer); } });

  ctx.subscriptions.push(vscode.commands.registerCommand('claudeFace.show', showFace));
  statusItem = vscode.window.createStatusBarItem('claudeFace.status', vscode.StatusBarAlignment.Left, 100);
  statusItem.name = 'Claude face';
  statusItem.command = 'claudeFace.show';
  statusItem.text = '$(pulse) Claude';
  statusItem.tooltip = 'Show Claude face';
  statusItem.show();
  ctx.subscriptions.push(statusItem);
  push();

  ctx.subscriptions.push(vscode.commands.registerCommand('claudeFace.openDataFolder', () => vscode.env.openExternal(vscode.Uri.file(DIR))));
  ctx.subscriptions.push(vscode.commands.registerCommand('claudeFace.reset', async () => {
    const ok = await vscode.window.showWarningMessage('Reset the flock? This forgets all accumulated history in state.json. The event log is kept, so you can rebuild with "Claude face: Rebuild from log".', { modal: true }, 'Reset');
    if (ok !== 'Reset') return;
    let size = 0; try { size = fs.statSync(EVENTS).size; } catch (e) {}
    state = engine.emptyState(); state.offset = size; save(); push();
  }));
  ctx.subscriptions.push(vscode.commands.registerCommand('claudeFace.rebuild', () => {
    state = engine.emptyState(); readNew(); push();
    vscode.window.showInformationMessage('Claude face rebuilt from the event log.');
  }));
}

function deactivate() {
  clearTimeout(saveTimer);
  try { fs.writeFileSync(STATE, JSON.stringify(state)); } catch (e) {}
}

module.exports = { activate, deactivate };
