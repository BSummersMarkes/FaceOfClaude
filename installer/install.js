// Claude face - installer.
//   node install.js            install extension + hooks, seed from past sessions
//   node install.js --no-seed  install without seeding history
// Safe to run again: it updates files and never adds the hooks twice.
'use strict';
const fs = require('fs');
const path = require('path');
const os = require('os');
const { seed } = require('./seed');

const HOME = os.homedir();
const ROOT = path.resolve(__dirname, '..');
const DATA = path.join(HOME, '.claude-face');
const HOOK = path.join(DATA, 'face-hook.js');
const EVENTS = path.join(DATA, 'events.jsonl');
const SETTINGS = path.join(HOME, '.claude', 'settings.json');
const pkg = require(path.join(ROOT, 'extension', 'package.json'));
const EXT_DIR = path.join(HOME, '.vscode', 'extensions', pkg.publisher + '.' + pkg.name + '-' + pkg.version);
const HOOK_EVENTS = ['SessionStart', 'SessionEnd', 'UserPromptSubmit', 'PreToolUse', 'PostToolUse', 'Stop', 'SubagentStop', 'Notification'];
const TOOL_EVENTS = new Set(['PreToolUse', 'PostToolUse']);

function step(msg) { console.log('  ' + msg); }

console.log('\nClaude face installer\n');

// 1. Hook script
fs.mkdirSync(DATA, { recursive: true });
fs.copyFileSync(path.join(ROOT, 'hook', 'face-hook.js'), HOOK);
step('Hook script  -> ' + HOOK);

// 2. VS Code extension (replace older copies of this extension)
const extRoot = path.dirname(EXT_DIR);
fs.mkdirSync(extRoot, { recursive: true });
for (const d of fs.readdirSync(extRoot)) {
  if (d.startsWith(pkg.publisher + '.' + pkg.name + '-') && path.join(extRoot, d) !== EXT_DIR) {
    try { fs.rmSync(path.join(extRoot, d), { recursive: true, force: true }); step('Removed old  ' + d); } catch (e) {}
  }
}
fs.cpSync(path.join(ROOT, 'extension'), EXT_DIR, { recursive: true, force: true });
step('Extension    -> ' + EXT_DIR);

// 3. Claude Code hooks in ~/.claude/settings.json
let settings = {};
if (fs.existsSync(SETTINGS)) {
  const text = fs.readFileSync(SETTINGS, 'utf8');
  try { settings = JSON.parse(text); }
  catch (e) { console.error('\n  Could not parse ' + SETTINGS + ' - left untouched. Fix the JSON and run again.\n'); process.exit(1); }
  const bak = SETTINGS + '.bak-claude-face-' + new Date().toISOString().replace(/[:.]/g, '-');
  fs.writeFileSync(bak, text);
  step('Backup       -> ' + bak);
} else fs.mkdirSync(path.dirname(SETTINGS), { recursive: true });

const fwd = p => p.split(path.sep).join('/');
const command = '"' + fwd(process.execPath) + '" "' + fwd(HOOK) + '"';
settings.hooks = settings.hooks || {};
let added = 0;
for (const ev of HOOK_EVENTS) {
  const list = settings.hooks[ev] = Array.isArray(settings.hooks[ev]) ? settings.hooks[ev] : [];
  for (const g of list) if (g && Array.isArray(g.hooks)) g.hooks = g.hooks.filter(h => !(h && typeof h.command === 'string' && h.command.includes('face-hook.js')));
  for (let i = list.length - 1; i >= 0; i--) if (list[i] && Array.isArray(list[i].hooks) && !list[i].hooks.length) list.splice(i, 1);
  const group = { hooks: [{ type: 'command', command, timeout: 5 }] };
  if (TOOL_EVENTS.has(ev)) group.matcher = '*';
  list.push(group); added++;
}
fs.writeFileSync(SETTINGS, JSON.stringify(settings, null, 2));
step('Hooks        -> ' + added + ' events in ' + SETTINGS);

// 4. Seed from past Claude Code sessions (only into an empty log)
if (!process.argv.includes('--no-seed')) {
  const hasLog = fs.existsSync(EVENTS) && fs.statSync(EVENTS).size > 0;
  if (hasLog) step('History      -> event log already exists, not reseeding');
  else {
    const r = seed();
    if (r.events.length) {
      fs.writeFileSync(EVENTS, r.events.map(e => JSON.stringify(e)).join('\n') + '\n');
      try { fs.unlinkSync(path.join(DATA, 'state.json')); } catch (e) {}
    }
    step('History      -> ' + r.events.length + ' events from ' + r.files + ' past sessions');
  }
}

console.log('\nDone. Restart VS Code (or run "Developer: Reload Window"), then click the');
console.log('dotted Claude icon in the activity bar. New Claude Code sessions will feed it.\n');
