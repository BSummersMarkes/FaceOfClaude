# Claude face

A murmuration in a VS Code side panel that shows what Claude Code is doing, and whose shape is the history of the work you've done together.

## Install

Double-click `install.cmd` (or run `node installer\install.js`), then reload VS Code and click the dotted Claude icon in the activity bar. Drag the view into the secondary side bar if you want it beside the editor.

The installer:

- copies `hook\face-hook.js` to `%USERPROFILE%\.claude-face\`
- copies the extension to `%USERPROFILE%\.vscode\extensions\`
- adds hooks to `%USERPROFILE%\.claude\settings.json` (backup saved next to it; running again never duplicates them)
- seeds the flock from your past Claude Code transcripts, with their real dates (`--no-seed` to skip)

Remove with `node installer\uninstall.js` (add `--forget` to delete the memory too).

## What drives it

Nothing is scripted. Every movement traces back to a Claude Code hook event.

| What you see | What caused it |
|---|---|
| Body of the flock | One cluster per project and file Claude has touched. Edits count most, reads less, searches least. |
| Bright, close clusters | Recent, heavy work. Weight halves every 14 days of neglect, so old work drifts outward, fades and greys after 60 days. |
| Core flock | A live Claude Code session. Parallel sessions get their own cores. |
| Core swirls inward | Thinking: a prompt was submitted. |
| Core streams to a cluster, which rises toward the centre | A tool call on that file or project. |
| Core settles low | Stopped, your turn. Goes dim after 3 minutes. |
| Core pulses low | A notification: Claude needs you. |
| Core scatters and flickers | A tool call failed. Fades after 6 seconds. |
| Amber knots | A prompt that looked like a correction ("no", "that's wrong", "revert"...) lands on whatever Claude last touched. Heuristic, and permanent. |

Hover a cluster to see what it is, when it was last touched and its corrections.

## Privacy

The log stores times, project names, tool names, relative file paths, error flags and correction flags. It never stores prompt text, file contents or command text. Everything stays in `%USERPROFILE%\.claude-face`.

## Files

- `events.jsonl` - the append-only log the hook writes. Rotated at 5 MB.
- `state.json` - the flock's memory, rebuilt from the log with "Claude face: Rebuild from log".
