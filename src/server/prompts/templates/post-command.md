{{#mcp}}
call send_message(to="{{to}}", message="…"{{session}}).
{{/mcp}}
{{#cli}}
run:

```sh
botdepot tool send_message --to {{to}}{{session}} --message - <<'TEAM_POST_END'
…
TEAM_POST_END
```
{{/cli}}
