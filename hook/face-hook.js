#!/usr/bin/env node
// Claude face - Claude Code hook.
// Reads the hook payload from stdin and appends one compact event line to
// ~/.claude-face/events.jsonl. It never writes to stdout, never blocks Claude
// Code, and stores no prompt or file content - only what happened and where.
'use strict';
const fs = require('fs');
const path = require('path');
const os = require('os');

const DIR = process.env.CLAUDE_FACE_DIR || path.join(os.homedir(), '.claude-face');
const EVENTS = path.join(DIR, 'events.jsonl');

const CORRECTION = /^\s*(no\b|nope\b|wrong\b|that'?s (not|wrong|incorrect)|actually\b|not what i|undo\b|revert\b|stop\b|you (broke|missed|forgot)|why did you|that didn'?t work|still (broken|not))/i;

const killer = setTimeout(() => process.exit(0), 3000);
if (killer.unref) killer.unref();

let raw = '';
process.stdin.setEncoding('utf8');
process.stdin.on('data', d => { raw += d; });
process.stdin.on('end', () => {
  try { record(JSON.parse(raw || '{}')); } catch (e) { /* never fail Claude Code */ }
  process.exit(0);
});

function gitRoot(dir) {
  let d = dir;
  for (let i = 0; i < 12 && d; i++) {
    try { if (fs.existsSync(path.join(d, '.git'))) return d; } catch (e) {}
    const up = path.dirname(d);
    if (up === d) break;
    d = up;
  }
  return null;
}

function toolTarget(tool, input, root) {
  if (!input || typeof input !== 'object') return null;
  if (tool === 'WebFetch' && input.url) {
    try { return 'web:' + new URL(input.url).hostname; } catch (e) { return null; }
  }
  if (tool === 'WebSearch') return 'web:search';
  if (tool === 'Task' || tool === 'Agent') return 'agent:' + String(input.subagent_type || 'general').slice(0, 40);
  const p = input.file_path || input.notebook_path || input.path;
  if (!p || typeof p !== 'string') return null;
  const abs = path.resolve(root || '.', p);
  if (root) {
    const rel = path.relative(root, abs);
    if (rel && !rel.startsWith('..') && !path.isAbsolute(rel)) return rel.split(path.sep).join('/');
  }
  return path.basename(abs);
}

function isError(r) {
  if (!r) return false;
  if (typeof r === 'string') return /^(error|failed|exception)/i.test(r.trim());
  if (typeof r !== 'object') return false;
  if (r.is_error === true || r.success === false || r.interrupted === true) return true;
  if (typeof r.exitCode === 'number' && r.exitCode !== 0) return true;
  if (typeof r.error === 'string' && r.error.length) return true;
  return false;
}

function record(h) {
  const ev = h.hook_event_name;
  if (!ev) return;
  const cwd = h.cwd || process.cwd();
  const root = gitRoot(cwd) || cwd;
  const out = {
    t: Date.now(),
    sid: String(h.session_id || 'unknown').slice(0, 12),
    ev,
    project: path.basename(root) || 'root'
  };
  if (ev === 'PreToolUse' || ev === 'PostToolUse') {
    out.tool = h.tool_name;
    const target = toolTarget(h.tool_name, h.tool_input, root);
    if (target) out.target = target;
    if (ev === 'PostToolUse' && isError(h.tool_response)) out.err = 1;
  }
  if (ev === 'UserPromptSubmit' && typeof h.prompt === 'string' && CORRECTION.test(h.prompt)) out.corr = 1;
  fs.mkdirSync(DIR, { recursive: true });
  fs.appendFileSync(EVENTS, JSON.stringify(out) + '\n');
}
