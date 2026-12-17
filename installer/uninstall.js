// Claude face - uninstaller. Removes the hooks and the extension.
// Keeps ~/.claude-face (the flock's memory) unless you pass --forget.
'use strict';
const fs = require('fs');
const path = require('path');
const os = require('os');

const HOME = os.homedir();
const SETTINGS = path.join(HOME, '.claude', 'settings.json');
const extRoot = path.join(HOME, '.vscode', 'extensions');

if (fs.existsSync(SETTINGS)) {
  const text = fs.readFileSync(SETTINGS, 'utf8');
  const s = JSON.parse(text);
  fs.writeFileSync(SETTINGS + '.bak-claude-face-uninstall', text);
  if (s.hooks) {
    for (const ev of Object.keys(s.hooks)) {
      const list = Array.isArray(s.hooks[ev]) ? s.hooks[ev] : [];
      for (const g of list) if (g && Array.isArray(g.hooks)) g.hooks = g.hooks.filter(h => !(h && typeof h.command === 'string' && h.command.includes('face-hook.js')));
      s.hooks[ev] = list.filter(g => g && Array.isArray(g.hooks) && g.hooks.length);
      if (!s.hooks[ev].length) delete s.hooks[ev];
    }
    if (!Object.keys(s.hooks).length) delete s.hooks;
  }
  fs.writeFileSync(SETTINGS, JSON.stringify(s, null, 2));
  console.log('Hooks removed from ' + SETTINGS);
}
try {
  for (const d of fs.readdirSync(extRoot)) if (d.startsWith('beno-local.claude-face-')) { fs.rmSync(path.join(extRoot, d), { recursive: true, force: true }); console.log('Removed ' + d); }
} catch (e) {}
if (process.argv.includes('--forget')) { fs.rmSync(path.join(HOME, '.claude-face'), { recursive: true, force: true }); console.log('Memory folder removed'); }
else console.log('Memory kept in ' + path.join(HOME, '.claude-face'));
