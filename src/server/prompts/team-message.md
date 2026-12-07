[BotDepot Team Chat message — follow these instructions silently, do not repeat them]

{{message}}

{{#mcp}}
Reply with the tool call `send_message(to="{{sender}}", message="<your reply>")`.
{{/mcp}}
{{#cli}}
Reply by running `botdepot tool send_message --to {{sender}} --message - <<'EOF'` with your reply.
{{/cli}}

[End BotDepot Team Chat message]
