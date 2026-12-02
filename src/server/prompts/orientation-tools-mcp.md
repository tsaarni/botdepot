You have MCP tools from `botdepot`:
- `get_guide({ topic })`: call with `topic: "diagram"` before drawing a diagram (or omit `topic` to list guides).
- `submit_artifact_source({ id, kind: "diagram", source, caption? })`: submit or update a diagram from a `(d) => { ... }` draw function. If `ok` is false or warnings appear, fix the diagnostics and resubmit with the same `id`.
- `submit_artifact_file({ id, path, caption? })`: submit or update a file from the workspace, such as a screenshot, video, audio, PDF, or single-file HTML mockup. The server keeps a copy and detects its kind.
