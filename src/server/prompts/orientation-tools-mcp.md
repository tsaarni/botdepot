You have MCP tools from `botdepot`:
- `get_guide({ topic })`: call with `topic: "diagram"` before drawing a diagram (or omit `topic` to list guides).
- `draw_diagram({ id, source, caption? })`: submit or update a diagram artifact using a `(d) => { ... }` draw function. If `ok` is false or warnings appear, fix the diagnostics and resubmit with the same `id`.
