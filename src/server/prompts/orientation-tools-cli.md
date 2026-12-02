Run these `botdepot` commands with your shell tool:
- `botdepot guide diagram`: read before drawing a diagram (`botdepot guide` lists guides).
- `botdepot submit <id> --kind diagram [--caption "..."] <<'EOF'`, then the `(d) => { ... }` draw function, then `EOF`: submit or update a diagram. If it exits with 1 or prints warnings, fix the diagnostics and resubmit with the same `<id>`.
- `botdepot submit <id> <path> [--caption "..."]`: submit or update a file from the workspace, such as a screenshot, video, audio, PDF, or single-file HTML mockup. The server keeps a copy and detects its kind.
