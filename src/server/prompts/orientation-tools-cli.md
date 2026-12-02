Run these `botdepot` commands with your shell tool:
- `botdepot guide diagram`: read before drawing a diagram (`botdepot guide` lists guides).
- `botdepot submit diagram <id> [--caption "..."] <<'EOF'`, then the `(d) => { ... }` draw function, then `EOF`: submit or update a diagram artifact. If it exits with 1 or prints warnings, fix the diagnostics and resubmit with the same `<id>`.
