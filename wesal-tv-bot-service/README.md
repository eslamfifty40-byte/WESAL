# WESAL TV — Telegram codes bot (service code)

Owner-only Telegram bot that issues WESAL TV subscription codes
(WTV-XXXXXX + Xtream username/password), publishes customer files and
the registry used by the Supabase `xtream` gateway, and syncs the panel.

Code only. Runtime data (codes.json, owner.json, state.json, logs) lives
on the host and is never committed — it contains customer credentials.
The Telegram token is supplied by the connector at runtime, never in code.
