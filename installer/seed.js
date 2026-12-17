// Claude face - seed the flock from past Claude Code sessions.
// Reads the transcripts Claude Code already keeps in ~/.claude/projects and
// turns past tool calls into events with their original timestamps, so the
// body starts with the real history instead of empty. No content is copied:
// only times, projects, tools, file paths and whether a prompt looked like a
// correction.
'use strict';
const fs = require('fs');
const path = require('path');
const os = require('os');

const CORRECTION = /^\s*(no\b|nope\b|wrong\b|that'?s (not|wrong|incorrect)|actually\b|not what i|undo\b|revert\b|stop\b|you (broke|missed|forgot)|why did you|that didn'?t work|still (broken|not))/i;

function gitRoot(dir) {
  let d = dir;
  for (let i = 0; i < 12 && d; i++) {
    try { if (fs.existsSync(path.join(d, '.git'))) return d; } catch (e) {}
    const up = path.dirname(d); if (up === d) break; d = up;
  }
  return null;
}

function target(tool, input, root) {
  if (!input || typeof input !== 'object') return null;
  if (tool === 'WebFetch' && input.url) { try { return 'web:' + new URL(input.url).hostname; } catch (e) { return null; } }
  if (tool === 'WebSearch') return 'web:search';
  if (tool === 'Task' || tool === 'Agent') return 'agent:' + String(input.subagent_type || 'general').slice(0, 40);
  const p = input.file_path || input.notebook_path || input.path;
  if (!p || typeof p !== 'string') return null;
  const abs = path.resolve(root || '.', p);
  if (root) { const rel = path.relative(root, abs); if (rel && !rel.startsWith('..') && !path.isAbsolute(rel)) return rel.split(path.sep).join('/'); }
  return path.basename(abs);
}

function walk(dir, out) {
  let ents; try { ents = fs.readdirSync(dir, { withFileTypes: true }); } catch (e) { return out; }
  for (const e of ents) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p, out); else if (e.name.endsWith('.jsonl')) out.push(p);
  }
  return out;
}

function seed() {
  const src = path.join(os.homedir(), '.claude', 'projects');
  const files = walk(src, []);
  const events = [];
  const rootCache = new Map();
  for (const f of files) {
    let lines; try { lines = fs.readFileSync(f, 'utf8').split('\n'); } catch (e) { continue; }
    let started = false;
    for (const line of lines) {
      if (!line.trim()) continue;
      let r; try { r = JSON.parse(line); } catch (e) { continue; }
      const t = Date.parse(r.timestamp); if (!t || !r.cwd) continue;
      if (!rootCache.has(r.cwd)) rootCache.set(r.cwd, gitRoot(r.cwd) || r.cwd);
      const root = rootCache.get(r.cwd);
      const base = { t, sid: String(r.sessionId || 'seed').slice(0, 12), project: path.basename(root) || 'root' };
      if (!started) { events.push(Object.assign({ ev: 'SessionStart' }, base)); started = true; }
      const content = r.message && r.message.content;
      if (r.type === 'user') {
        const text = typeof content === 'string' ? content : Array.isArray(content) ? content.filter(c => c && c.type === 'text').map(c => c.text).join(' ') : '';
        if (text && !r.isMeta && !/^<(command|local-command|system)/.test(text)) {
          const e = Object.assign({ ev: 'UserPromptSubmit' }, base);
          if (CORRECTION.test(text)) e.corr = 1;
          events.push(e);
        }
        if (Array.isArray(content)) for (const c of content) if (c && c.type === 'tool_result' && c.is_error) events.push(Object.assign({ ev: 'PostToolUse', err: 1 }, base));
      } else if (r.type === 'assistant' && Array.isArray(content)) {
        for (const c of content) if (c && c.type === 'tool_use') {
          const e = Object.assign({ ev: 'PreToolUse', tool: c.name }, base);
          const tg = target(c.name, c.input, root); if (tg) e.target = tg;
          events.push(e);
        }
      }
    }
    if (started && events.length) { const l = events[events.length - 1]; events.push({ ev: 'SessionEnd', t: l.t, sid: l.sid, project: l.project }); }
  }
  events.sort((a, b) => a.t - b.t);
  return { events, files: files.length };
}

module.exports = { seed };
if (require.main === module) { const r = seed(); console.log(r.files + ' transcripts, ' + r.events.length + ' events'); }
