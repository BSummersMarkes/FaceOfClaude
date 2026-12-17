// Claude face - memory engine.
// Turns the event log into the flock's persistent body: points for projects and
// files, weights that grow with real work and halve every HALF_LIFE of neglect,
// and knots where a prompt looked like a correction.
'use strict';

const HALF_LIFE = 14 * 24 * 3600 * 1000;
const MAX_POINTS = 90;
const INC = { Edit: 1, MultiEdit: 1, Write: 1, NotebookEdit: 1, Read: 0.3, Grep: 0.15, Glob: 0.15, LS: 0.1 };

function emptyState() { return { version: 1, offset: 0, points: {}, sessions: {}, totals: { events: 0, corrections: 0, errors: 0 } }; }

function decayed(p, at) {
  const dt = at - p.last;
  return dt > 0 ? p.w * Math.pow(0.5, dt / HALF_LIFE) : p.w;
}

function touch(state, id, label, kind, project, inc, t) {
  let p = state.points[id];
  if (!p) p = state.points[id] = { id, label, kind, project, w: 0, last: t, knots: 0, first: t };
  if (t >= p.last) { p.w = decayed(p, t) + inc; p.last = t; }
  else p.w += inc * Math.pow(0.5, (p.last - t) / HALF_LIFE);
  return p;
}

function apply(state, e) {
  if (!e || !e.ev || !e.t) return;
  const t = e.t;
  const projId = 'p:' + e.project;
  state.totals.events++;
  touch(state, projId, e.project, 'project', e.project, 0.05, t);

  const s = state.sessions[e.sid] || (state.sessions[e.sid] = { sid: e.sid, start: t });
  s.last = Math.max(s.last || 0, t);
  s.project = e.project;

  switch (e.ev) {
    case 'SessionStart': s.phase = 'idle'; s.phaseAt = t; delete s.ended; break;
    case 'UserPromptSubmit':
      s.phase = 'thinking'; s.phaseAt = t;
      if (e.corr) {
        const k = state.points[s.lastTarget] || state.points[projId];
        if (k) k.knots = (k.knots || 0) + 1;
        s.corrAt = t; state.totals.corrections++;
      }
      break;
    case 'PreToolUse': {
      let id = projId;
      if (e.target) {
        const isFile = !/^(web|agent):/.test(e.target);
        id = (isFile ? 'f:' : 'x:') + e.project + '/' + e.target;
        const label = isFile ? e.target.split('/').pop() : e.target;
        touch(state, id, label, isFile ? 'file' : 'external', e.project, INC[e.tool] || 0.3, t);
      } else {
        touch(state, projId, e.project, 'project', e.project, 0.15, t);
      }
      s.phase = 'working'; s.phaseAt = t; s.target = id; s.lastTarget = id; s.tool = e.tool;
      break;
    }
    case 'PostToolUse':
      if (e.err) { s.errAt = t; state.totals.errors++; }
      break;
    case 'Stop': s.phase = 'waiting'; s.phaseAt = t; break;
    case 'Notification': s.phase = 'asking'; s.phaseAt = t; break;
    case 'SubagentStop': s.subAt = t; break;
    case 'SessionEnd': s.ended = t; s.phase = 'ended'; break;
  }
}

function prune(state, now) {
  const pts = Object.values(state.points);
  if (pts.length > MAX_POINTS) {
    pts.sort((a, b) => decayed(b, now) - decayed(a, now));
    for (const p of pts.slice(MAX_POINTS)) if (p.kind !== 'project' || decayed(p, now) < 0.01) delete state.points[p.id];
  }
  for (const s of Object.values(state.sessions)) if (now - s.last > 24 * 3600 * 1000) delete state.sessions[s.sid];
}

function snapshot(state, now) {
  return {
    now,
    totals: state.totals,
    points: Object.values(state.points).map(p => ({ id: p.id, label: p.label, kind: p.kind, project: p.project, w: decayed(p, now), last: p.last, knots: p.knots || 0 })),
    sessions: Object.values(state.sessions).filter(s => !s.ended && now - s.last < 15 * 60 * 1000)
  };
}

module.exports = { emptyState, apply, prune, snapshot, decayed, HALF_LIFE };
