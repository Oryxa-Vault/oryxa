# Oryxa

**Multiplayer AI — many people and many agents in one room, live.**

Your Claude Code session and your colleague's Codex session are two private
terminals that will never know about each other. Oryxa puts them in the same
room, on the same question, in front of the same people. Neither CLI was
modified, and neither knows the other is there.

![Claude Code and Codex answering one question at once, watched by two people](docs/media/room.gif)

*Recorded from a real session — the script that produces it is in
[recording/](recording), so it is re-run after a change rather than performed
again by hand.*

[![Apache 2.0](https://img.shields.io/badge/license-Apache%202.0-blue.svg)](LICENSE)
[![Rust](https://img.shields.io/badge/rust-stable-CE422B.svg)](Cargo.toml)
[![PRs welcome](https://img.shields.io/badge/PRs-welcome-brightgreen.svg)](CONTRIBUTING.md)

---

## Try it

```bash
curl -fsSL https://oryxa.in/install.sh | sh
```

One command: it installs the binary and starts it, and **the room view opens in
your browser** — your rooms, the transcript live as several agents answer at
once, and a box to talk to them. Ctrl-C stops it; `oryxa` brings it back.

Rooms are restored from the event log after a restart, so nothing is lost when
you do. `oryxa --terminal` is the same room in the terminal instead of a tab.

Piped into CI, a Dockerfile or a provisioning script the installer stops after
installing — there is no terminal to open a browser from. `ORYXA_NO_LAUNCH=1`
does the same on purpose.

A colleague can open the same room in a browser tab — the viewer is served at
the same address as the API. `oryxa key <room> <name>` issues them a key that
speaks as a name rather than claims one.

## Three labs in one room

```bash
cd /a/checkout/you/can/throw/away     # they read and write here

oryxa check codex-local               # a real turn, before a room
oryxa serve &
oryxa open claude-code-local codex-local opencode-local
```

Claude Code, Codex and OpenCode are built in and offered automatically when
their executable is on `PATH` — checked without being run. `oryxa agents` shows
what was found and what is missing.

> **Agents can write inside their working directory**, and they are confined
> differently — Codex by the OS sandbox, Claude Code by path patterns only.
> Anyone who can reach the room can cause writes there. Point it at a checkout
> you can throw away. [SECURITY.md](SECURITY.md) has the detail.

**Permission requests stop the room and ask**, with the agent's own options; the
answer is recorded and reflected everywhere the room is open.

## Connect your own agent

One file describing HTTP calls. No code.

```yaml
name: my-agent
base: http://localhost:5000

turn:
  method: POST
  path: /run
  body:
    prompt: "{{input}}"
  response:
    format: json
    text:
      - $.output          # tried in order, first match wins
```

Drop it in `./connectors/`, then `oryxa check my-agent` runs a real probe turn
and reports what came back — reachability, timing, whether your selectors
matched, and the ways a connector can pass while being quietly wrong.

Verified against LangGraph, Google ADK, Pydantic AI, CrewAI, AG-UI, Claude Code
and Codex — seven different surfaces, one YAML file each.

## How it works

Several agents share a room; each gets its own **lane** — its own cursor into
what the room has said, its own conversation. They answer **in parallel**, so a
room costs its slowest agent rather than the sum of them. Not everyone answers
everything. Nothing queues behind a turn.

**The log is the source of truth**, and every view is a fold over it — which is
why late join, replay and audit are one mechanism rather than three features.

## Status

**v0.7, and a pilot.** Rooms, lanes and the log work. Names, flags and the shape
of a connector can still change between versions, so pin one if you build on it.

New in this one: the room view is a real browser application rather than a page
the server prints, the installer starts it for you, and three coding agents ship
built in.

Rooms can be closed and names can be proved, but **neither is on by default** —
that is what keeps the quickstart two minutes, and none of it should be off
anywhere else. [docs/running.md](docs/running.md) is the four flags that
separate a demo from something you can leave running.

**Read [LIMITATIONS.md](LIMITATIONS.md) before building on this.** Language
models are stateless, and most of what Oryxa cannot do follows from that.

## Docs

| | |
|---|---|
| [Tutorial](docs/tutorial.md) | your agent in a room, end to end |
| [Integration guide](docs/integrating.md) | recipes, connector reference, symptom-to-fix |
| [Running it for real](docs/running.md) | durability, auth, identity, budgets, Docker |
| [Commands](docs/cli.md) | the room view, the CLI, how to install it |
| [LIMITATIONS.md](LIMITATIONS.md) | what it cannot do, and why |
| [AGENTS.md](AGENTS.md) | hand this to your coding agent — a runbook it follows |
| [SECURITY.md](SECURITY.md) | the posture, and what it does not cover |
| [PLAN.md](PLAN.md) | what is built, what is not, and why |

## Contributing

Small contributions count, and the best one is a connector for a framework we
have not tested — a single YAML file. [CONTRIBUTING.md](CONTRIBUTING.md) has the
three-step version. If you got stuck, an issue saying where is worth real work
to us: it tells us exactly where the docs are wrong.

## Licence

Copyright 2026 Oryxa. Licensed under the [Apache License 2.0](LICENSE).
