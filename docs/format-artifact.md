# Artifact JSON

What an agent submits to show in replies, a figure or a copy of a file, is an artifact. Each one is stored in the session's directory (see [Timeline JSONL](format-timeline.md#storage-layout-and-framing)):

```text
artifacts/<id>.json    The artifact, as one JSON object
artifacts/<id>.data    The stored copy of a submitted file
```

The types are `ArtifactEntry` and `FigureAnimation` in `src/protocol/ws-ui.ts`; `src/server/base/session-files.ts` reads and writes the files. The browser gets the same object in `session.data` and `artifact.upsert`.

Submitting an `id` again replaces its file, so only the last good revision is kept. An `id` stays a figure or a file.

## All artifacts

| Field | Type | Meaning |
|---|---|---|
| `kind` | string | `diagram` for a figure, animations included. For a file, by its content: `image`, `video`, `audio`, `pdf`, `html`, or `file`. |
| `id` | string | The agent's name for it, unique in the session. |
| `rev` | number | The revision stored, from 1. Failed revisions count too. |
| `diagnostics` | array | Problems found in this revision: `severity` (`error` or `warning`), `code`, `message`. |
| `error` | object | Only when a later revision failed: its `rev` and `diagnostics`. The other fields still describe the last good revision. If none was good, `compiled` and `animation` are missing. |
| `updatedAt` | number | Time of the last submit, failed or not, in epoch milliseconds. |

## Figures

The agent submits Markdown code blocks. The server takes them apart and stores their text, not the Markdown.

| Field | Type | Meaning |
|---|---|---|
| `source` | string | Text of the `json` block. Missing for an animation without one. Pictures are compiled from it again in the theme asked for. |
| `compiled` | object | The drawing made from `source`: `SvgDiagram` in `src/diagram-next/svg-diagram.ts`, with `format: "svg"`, `svg`, `width`, `height`, `labels`, `steps`, and more. |
| `animation` | object | Makes the figure an animation. |
| `animation.script` | string | Text of the `js` block. The server runs it in a sandbox, and no browser does. |
| `animation.playable` | object | What the browser plays: `Playable` in `src/figure/recording.ts`. |
| `animation.playable.recording` | object | What the script did, as words and numbers: the choices, a run for each combination of them, and the items and timed changes of each step. |
| `animation.playable.stage` | string | The SVG the server drew: the diagram and every item of every step, hidden until a step shows it. |
| `animation.playable.texts` | object | The text of each step as a Markdown tree, by the step's key in the recording. |

At least one of `source` and `animation` is there once a revision compiled.

`compiled` and `playable` are a snapshot, not a cache: compiling `source` again can give another result, since a chart's data can change and BotDepot's compiler and icons do. The one exception: when the server loads an animation whose `playable` is missing or fails its check, it makes it again from `script` and `source` and stores it. If the script no longer runs, the figure shows its diagram and a note.

An animation, with its drawings, texts, and recording shortened:

```json
{
  "kind": "diagram",
  "id": "stale-read",
  "rev": 1,
  "source": "{\"nodes\": {\"api\": \"API\", \"cache\": \"Cache: 5\"}, \"edges\": [\"api -> cache\"]}",
  "compiled": { "format": "svg", "svg": "<svg…>", "width": 420, "height": 64 },
  "animation": {
    "script": "step(\"Locked.\", () => icon(\"lock\", { below: \"cache\" }));",
    "playable": {
      "recording": {
        "left": 0, "top": 36, "width": 640, "height": 120, "offset": [110, 36], "drawn": {}, "edges": {}, "options": [],
        "runs": [{ "choices": [], "start": "1f0c…", "steps": ["9b3e…"] }],
        "steps": { "9b3e…": { "text": "Locked.", "duration": 0.3, "items": [{ "kind": "icon", "id": "icon-1", "icon": "lock", "…": "…" }], "changes": [{ "ids": ["icon-1"], "at": 0, "for": 0.3, "opacity": 1 }] }, "1f0c…": {} }
      },
      "stage": "<svg…>",
      "texts": { "9b3e…": { "type": "root", "children": [] } }
    }
  },
  "diagnostics": [],
  "updatedAt": 1798000000000
}
```

## Files

| Field | Type | Meaning |
|---|---|---|
| `file.name` | string | File name of the submitted path. |
| `file.path` | string, optional | Absolute path the file was submitted from, on the session's host. Quotes give it to the agent. Missing on files submitted before it was recorded. |
| `file.mimeType` | string | Detected from the content. |
| `file.size` | number | Bytes in `artifacts/<id>.data`. |

```json
{
  "kind": "image",
  "id": "home-page",
  "rev": 1,
  "file": { "name": "home.png", "path": "/repo/home.png", "mimeType": "image/png", "size": 48213 },
  "diagnostics": [],
  "updatedAt": 1798000000000
}
```
