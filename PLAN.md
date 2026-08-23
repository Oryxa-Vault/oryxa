# Oryxa — Plan

**Status:** current. What is built, what isn't, and what the lines are.
For using it, start with [README.md](README.md) and
[docs/integrating.md](docs/integrating.md).

---

## 1. The job

> **AI is single-player. Oryxa makes it multiplayer.**

Every agent framework and every coding CLI assumes one caller: one session, one
prompt, one reply, one person holding the terminal. LangGraph, CrewAI and ADK
already do multi-agent well, and we don't touch that. What none of them do —
and what Claude Code and Codex do not do either — is let **several people share
one agent session**: watch it live, add input, hand off, pick up where someone
left off.

The sharpest form of it is two coding agents from rival labs in one room,
answering the same question at the same time, in front of the same people, with
neither CLI modified and neither aware the other is there.

> **To the framework, Oryxa is one user. To your team, it's a shared room.**

| Theirs | Ours |
|---|---|
| agent logic, prompts, tools | the session |
| multi-agent orchestration | the people in it |
| memory, state, model calls | the event log and what's derived from it |

---

## 2. How it works

Control is reversed: the framework doesn't own the conversation, Oryxa does.
People talk to a room; Oryxa drives the agents in it.

```
   alice   bob   carol           many people
     └──────┼──────┘
            ▼
   ┌────────────────┐
   │ Oryxa session  │  inbox · event log · live stream
   └───┬────────┬───┘
       │        │  each reads everything, answers when it is for them
       ▼        ▼
   ┌───────┐ ┌───────┐
   │ agent │ │ agent │  each keeps its own conversation, unchanged
   └───────┘ └───────┘
```

**Connecting an agent is one YAML file.** An HTTP connector describes calls —
optionally *open* a conversation, then *run a turn* — and where the answer text
sits. A local ACP connector instead names an operator-controlled executable and
absolute workspace. Nothing in the core knows any framework's name; CI enforces
that.

Full reference: [docs/integrating.md](docs/integrating.md).

---

## 3. What is built

**Connectors.** Declarative HTTP specs with variables, path selectors, `when:`
gates and declared capabilities. Trusted top-level ACP specs are also compiled
into the release binary and discovered only when their declared executable is
on `PATH`; no process runs during discovery. Operator connector files load
afterward and override built-in names. `oryxa check` probes one with a real turn
and warns about the ways a connector can pass while being quietly wrong.

**ACP coding-agent lanes.** ACP v1 over stdio is a first-class local transport.
Each room-agent lane owns one long-lived subprocess and one ACP session. The
runtime negotiates capabilities, streams text, thought and opaque activity,
sends protocol cancellation, closes the child with the room, and records the
session ID so restart rehydration can use `session/load`. The protected HTTP shim
remains the fallback for command agents without ACP.

ACP process configuration is accepted only from files loaded by the operator or
trusted definitions compiled into the operator-installed binary. Even
`--allow-private-agents` does not permit a runtime API registration to name a
command. Client filesystem and terminal capabilities are not advertised yet.
Permission requests are brokered by whoever is in the room: the room view puts
the agent's own options in front of the person and answers the waiting lane,
`oryxa approve` does the same from a script, and an unanswered request is
recorded and cancelled with the turn.

**Sessions.** Many people, one or more agents. Each agent has its own **lane** —
a cursor into what the room has said, its own task, its own conversation
handle.

Listening and speaking are different acts, and a lane keeps a cursor rather than
a queue because of it. Submitting appends one event; it does not schedule work
for anybody. When a lane is free it takes everything said since its cursor as one
turn, so messages that arrive while an agent is busy cost a round rather than a
turn each. Measured live: eight messages typed at human speed against a
400ms agent ran as two turns, one covering seven. A queue would have run eight,
serially, falling further behind with every message — which is what happens in
any room where people type faster than models answer.

The serialization requirement is per agent, not per session: an agent's
conversation is sequential, but two agents have two conversations and no reason
to wait on each other. So turns are strictly ordered within a lane and fully
parallel across lanes. Measured on five live frameworks answering one question:
15.6s of work in 4.9s wall clock, bounded by the slowest agent rather than the
sum of all five.

**Events.** Append-only, ordered, attributed. Sessions are a fold over the log,
which is why late join, replay and audit are one mechanism rather than three
features. `?since=` serves all of them.

**Shared context.** Append entries (conflict-free by construction) and value
entries under optimistic concurrency, both attributed and both a fold over the
same log — so they survive a restart with versions and pins intact. A stale
write is refused with what is current, and the rejection is itself an event.

Agents reach it declaratively, not through a tool they must call: `{{context}}`
renders the room into whatever a connector calls the prompt, and `context:` rules
extract part of a finished turn back into it. That choice is load-bearing — a
tool would work only on frameworks with tool calling, would need a prompt change
per agent, and would leave recording the result at the model's discretion. A
rule works everywhere and cannot be talked out of. Context is snapshotted at turn
start, so parallel lanes never rewrite each other's questions, and a failed turn
writes nothing.

**Who answers.** Reading and speaking are separate acts. A lane reads everything
and speaks only when a message is for it, decided once when the message lands by
a ladder of free string matching: `to:`, @mention, the agent's own name, a person
named (nobody answers), a declared interest, an acknowledgement (nobody), and
otherwise everyone. The decision and its reason are recorded on the input, so a
room can show why an agent spoke or stayed out, and `oryxa wake` answers the same
question offline without a server.

Two rungs carry it. A person named outranks an interest, because "arsh, what
happened with the vendor" is for Arsh rather than for whichever agent declared
"vendor". And acknowledgements wake nobody, because "ok" and "thanks" are most of
what gets typed and each was costing one model call per agent. Measured on seven
live agents over nineteen messages: 35 model calls instead of 133.

**Explicit agent handoffs.** A connector may declare `agent_routing` and teach
its agent one control line at the end of an answer: `NEXT: @agent-name`, with as
many room agents as should act next, optional `@user`, or `NEXT: none`. Only that
last line is parsed; ordinary mentions are inert. Unknown, ambiguous and self
targets reject the whole handoff, repeated names are deduped, and a hard
eight-hop ceiling plus the existing turn budgets stop loops. The raw output is
still recorded whole. The line is omitted only from the derived shared-context
write, so control syntax does not become tomorrow's finding.

This does not make the core an agent orchestrator. The connector opts in, the
agent explicitly names the participants, and Oryxa performs a typed room-routing
request without choosing goals, roles or content. A replaying reactor derives
targeted `input.submitted` and `attention.requested` events from the durable
`turn.finished` event; broadcast is only a low-latency nudge, never the truth.

**Rollup.** What falls off the render bound is summarised rather than merely
counted, by a connector named with `-summariser`. The constraint that shapes it:
a summary is a model's output, so recomputing it on replay would give a different
room after every restart. It is written once, as an event carrying its own text,
and always built from the original items rather than the previous summary —
summarising a summary loses a little each pass. It runs off the turn path, and a
failure is recorded rather than silently returning the room to forgetting.

Size is bounded where it is rendered, not where it is stored. An append entry
puts its newest 20 items in a prompt and tells the model when it left older ones
out; the store and the log keep everything. Trimming the fold would need its own
event to survive a restart, and a room whose history depended on when the server
last came up would not be a history. Every `turn.started` records the version,
size and elided count its agent was handed — the log already said what an agent
replied, and now says what it was asked from.

**Viewer.** Embedded in the binary. Live transcript, agent health, a raw view
showing every chunk exactly as the agent sent it.

**Persistence.** Postgres event log behind the same `events.Store` interface.
Restart replays sessions from it — history, agents and per-agent handles — because
a session was already a fold over its events. A turn that was *running* when the
process died is marked interrupted rather than re-run: the agent may have finished
it, and doing the work twice is worse than admitting the outcome is unknown.

**Identity.** Taken from a header set by whatever runs in front of Oryxa —
`-trust-header X-Forwarded-User` and friends. There are deliberately no accounts:
deployments already have identity, and building it here would repeat the
orchestration mistake. The body cannot override the header, and a request that
skipped the proxy is refused rather than treated as anonymous. Unset, authors are
self-declared and the banner says so.

**Where a registered agent may point.** `POST /v1/agents` takes a `base` the
server then fetches, so unbounded it is a request forgery primitive — internal
services, and on a cloud host the metadata endpoint holding its credentials.
Connectors are trusted by **origin** rather than by address: a file on disk may
point anywhere, because pointing at localhost is what every verified connector
does, while a spec that arrived over HTTP may only reach public addresses.

The check sits in the dialer, not at registration. That is the only place the
destination is known — a name resolving publicly at registration can resolve to
link-local by the time it is fetched — and it covers redirects and `check` for
free. The connection goes to the address that was checked rather than to the
name, so the second lookup a rebinding attack needs never happens.

**Read scoping.** A session carries a secret, issued once at creation and
required on every request that reads or writes it. The API token says you may
talk to this server; the room secret says which rooms are yours.

A capability rather than a participant list, and that is the whole argument.
Oryxa accepts identity and does not establish it, so a name is a string the
caller picks — scoping on one would look exactly like access control and stop
nobody. A secret works the same whether identity comes from a proxy or a text box.

Only the hash is stored and only the hash reaches the log. A wrong secret and a
missing room answer identically, because any difference is an oracle for which
rooms exist. The check sits in middleware ahead of routing, so a route added
later is guarded by default rather than by remembering.

**Turn budgets.** Turns bounded per room and across the server, defaulting to 30
and 120 a minute. The unit is the turn rather than the request because that is
what costs money: one message can wake seven agents or nobody, so the bucket is
checked before a message is accepted and charged for what it actually started.
The wake ladder therefore shows up in the bill — acknowledgements never drain a
budget.

Keyed by room and by server, never by author, for the same reason scoping is a
capability: a name is a string the caller picks, and a limit keyed on one is
bypassed by picking another. What it does not do is bound concurrency; a burst
inside the budget still starts everything at once.

**Registry authz.** `-admin-token` guards the two routes that change the agent
registry, which is configuration and otherwise the one piece of it that arrives
over the network. Reads and `check` stay open. Independently of the token,
removing an agent an open room holds is refused with the rooms named — it leaves
a lane that can never run a turn and says nothing about why — with `?force=true`
for when breaking the room is the point.

**Auth.** One shared token, constant-time compared. `Authorization: Bearer` for
clients; the viewer exchanges it for an HttpOnly cookie because `EventSource`
cannot set headers and the stream needs authenticating too. Off by default, and
the server says so at startup.

**CLI.** `serve`, `check`, the room commands, and the embedded browser viewer
`oryxa` opens with no command at all. `oryxa --terminal` opens the terminal room
view. Graceful shutdown on SIGTERM, so a restart drains rather than
manufacturing turns whose outcome is unknown.
15MB scratch image.

**Command-line agents.** A coding agent with no HTTP surface —
a coding agent reading stdin and writing JSON lines — so it reaches Oryxa as an
ordinary connector. It needed no spec change, which is the same result AG-UI
gave and a stronger one: this is not another protocol, it is not a server at all.

It is a separate process for one reason. Connectors are registrable over HTTP at
`POST /v1/agents`, so a spec is something a caller supplies at runtime; a spec
that could name a command would make that endpoint remote code execution behind
one shared token. Exec lives in a file on the machine, and nothing about it is
reachable from the network. The shipped tool allowlist is read-only for the
matching reason — an allowlist cannot be prompted around, and a permission mode
can.

The design choice inside it: one process per turn, resumed by id, rather than
one long-lived process per lane. A persistent process would save a second of
startup and cost process supervision, leaked children on abandoned rooms, and a
crashed turn poisoning the lane — real complexity against a saving that is noise
next to a turn measured in minutes.

The second agent settled the config format. Claude Code accepts a session id you
name; Codex mints its own and announces it. Resuming is a flag on one and a
subcommand on the other, and Codex's `resume` rejects the sandbox flag its own
`exec` requires. So `first` and `resume` are complete command lines: a scheme
that appended flags to a shared base would have broken on the second agent, not
the third. Neither difference reaches a connector.

### Verified against real servers and a real model

| Framework | Shape |
|---|---|
| LangGraph | `langgraph dev` — per-thread URL, SSE token deltas |
| Google ADK | `adk api_server` — ids in body, reasoning filter, `when:` gate |
| Pydantic AI | FastAPI wrapper, SSE |
| CrewAI | FastAPI wrapper, non-streaming, multi-agent inside one turn |
| AG-UI | a protocol, not a framework — typed events, tool calls |
| Claude Code | a command, not a server — NDJSON on stdout, resumed by session id |
| Codex | a command too, disagreeing with Claude Code on every detail of how |

Also verified: token-level streaming, multi-turn continuity across several
people, a tool-using agent (six tool calls in one turn, none leaking into the
answer), and one agent failing without taking the room down.

---

## 4. What is not built

| | |
|---|---|
| **Participants** | agents have no owners, and the room's idea of who is in it is still "everyone who has spoken". Owner-waking and directed output wait on this — see §7.2. Read scoping no longer does; it went the other way, on a capability. |
| **Concurrency cap** | turns are bounded per minute but not in flight at once. A burst inside the budget can still start more agents simultaneously than a machine wants to run, which is a load question rather than a spend one. |
| **Mid-turn writes** | rules apply when a turn finishes. An agent that wants to publish a finding *while* still working would need a callback — `{{callback_url}}` exists in the template context but nothing populates it yet. |
| **Presence** | who is here, who is typing. Now load-bearing rather than cosmetic: owner precedence in §7.4 is built on it. |
| **Hash chaining** | events are ordered and attributed but not tamper-evident. Chaining each event to its predecessor's hash would make the log verifiable rather than merely durable — worth having before anyone treats it as an audit record. |
| **Usage accounting** | `turn.started` records what the *room* cost a prompt in characters, which is a different thing from what the *model* charged. No event carries token counts, so cost per turn cannot be derived from the log. |

Identity came off this list the same way read scoping did, and by the same move.
A room key is bound to a name when it is issued, so presenting it *is* being that
person and the server stops reading the name from the request. Oryxa still does
not establish who anyone is — whoever holds the room decides that this key is
Priya, exactly as they decide who gets in at all. What was left was to say how
much a name is worth, and every message now records it: `trusted`, `key` or
`claimed`.

Twice now the answer to "we need identity before we can do X" has been a
capability rather than an identity. Worth noticing as a pattern before reaching
for accounts a third time: the thing that was actually wanted was an unforgeable
handle, and a name only ever looked like one.

Participants is still the one the most other things wait on, see §7 — but it is
owner-waking and directed output waiting now, not access control.

Read scoping came off this list by going around it. §7's order had participants
first *because* scoping waited on them; it turned out scoping did not want them.
A capability is unforgeable and a name is not, and Oryxa deliberately never
establishes identity — so scoping on names would have been scoping on a string
the caller picks. Participants stay worth building for owner-waking and directed
output, which do need to know who owns what.

One hole worth naming in what did ship: the room learns a name belongs to a
person by hearing that person speak, so someone addressed before they have said
anything is not recognised and the message reaches every agent instead. Harmless
and self-correcting, and participants closes it properly.

Cancel is no longer unexercised: `TestCancelledTurnWritesNothing` drives it end
to end. What remains untested is the capability path, where the agent is told to
stop rather than the request being abandoned — no connector declares `cancel`.

---

## 5. The lines

Not style preferences — these are what make "works with any framework" true
rather than aspirational.

1. **Multi-user, not multi-agent.** Their orchestration stays theirs.
2. **We never look inside the agent.** Text is text; everything else is recorded
   whole as opaque activity and never interpreted.
3. **We never touch prompts.**
4. **Events are the truth.** Anything derived is derived; if a feature wants to
   write to a projection, the answer is an event.
5. **The log is append-only.** Never coalesce, never dedupe.
6. **Capabilities are declared, never assumed.** No fake streaming, no dead stop
   button.

---

## 6. Settled by testing

Questions this project actually answered, rather than guessed:

- **Queue or interrupt when someone sends mid-turn?** Queue — the agent's own
  conversation is serial, so interrupting isn't available to offer.
- **How much of a room must serialize?** One agent, not the room. Serializing the
  whole session was an invented constraint that cost a 3.2x slowdown on five
  agents; lanes removed it without weakening the guarantee that matters.
- **Does riding the framework's session model work?** Yes. Three people's turns
  accumulate into one coherent conversation the framework holds itself.
- **Do tool calls need special handling?** No. Treating everything that isn't
  text as opaque was already right; six real tool calls needed zero spec change.
- **Does a session survive its agent restarting?** In both frameworks tested,
  yes — they persist. The re-open path is unimplemented and so far untriggered.
- **Does CrewAI bypass its configured LLM object?** Only with `planning=True`.
  The broad claim was wrong; `planning_llm` fixes it.
- **Should Oryxa own user identity?** No. It accepts identity, it does not
  establish it — the same line already drawn around orchestration and prompts.
- **Does an agent with no HTTP surface need a spec change?** No. A shim that
  serves the process and passes its own JSON through untouched was enough, and
  the untouched part is what made it enough — rewriting an agent's events on the
  way past is looking inside from a different direction.
- **Should the shim hold a process open per lane, or run one per turn?** One per
  turn. The saving is a second of startup against a turn measured in minutes;
  the cost is process supervision, children leaked by abandoned rooms, and a
  crash that poisons a lane rather than a turn.

---

## 7. Next: rooms with more than four people in them

Everything below follows from one observation, which is that Oryxa currently
conflates two different acts.

**Listening and speaking are not the same thing.** Today a turn is both: an agent
cannot be in a room without answering, so every input fans out to every agent.
That is survivable at four and absurd at thirty-six — six people with six agents
apiece produce 216 turns for one round of chat, each lane runs them serially, and
because people type faster than models answer, the backlog grows without bound.

The instinct to fix this by making agents faster or queues smarter is wrong. In
any conversation the listener is behind the speaker; that is not a defect, it is
what listening is. Nobody in a group chat is "behind" — they are reading. The
defect is that Oryxa gives no way to read.

### 7.1 Cursors instead of fan-out — **built**

Reception is free and universal; production is a decision.

Each participant keeps a **cursor** — where they last spoke from — instead of a
queue. `Submit` appends one event rather than building N turns. A participant
that does not speak does nothing at all, and carries no pending work. When it
does speak, its turn covers everything since its cursor.

| | today | with cursors |
|---|---|---|
| on submit | N turns into N lanes | one event |
| a silent agent | a queued turn it will run later | nothing |
| when it speaks | replays its backlog turn by turn | one turn, everything since its cursor |
| cost | messages × agents | wake decisions |

A backlog cannot accumulate because there is no per-agent work queue to hold one.
This also removed the need for a separate transcript binding: what a turn is
built *from* is everything since the cursor, rendered with authors when there is
more than one message in it.

§7.3's ladder shipped alongside this, so a lane now reads everything and speaks
only when a message is for it. What remains of §7 is participants — and with them
owner precedence, and the semantic and router rungs if the free ones prove
insufficient, which should be measured rather than assumed.

### 7.2 Participants

Agents belong to people. Missing entirely today — identity is a per-message
author string and nothing else.

This is one idea that three separate things are waiting on: read scoping (the
largest gap in §4), waking an agent because its *owner* was addressed, and
directed output below. Worth building once, deliberately, rather than three
times in three shapes.

### 7.3 The wake ladder — **built**

With reception free, one question remains, and it is the only judgment the
framework makes on its own behalf: **when this lands, who speaks?**

Cheapest rung first, because most cases never need the expensive one:

1. **Explicit** — `@legal-head`, or `to:` on the input
2. **Named** — the agent's name, or its owner's name, appears
3. **Declared interest** — the connector says what it engages on
4. **Semantic** — embed the message once, compare against precomputed agent
   descriptions; one call per round regardless of roster size
5. **Router** — a model chooses within the shortlist

Interests inherit, because org structure is the normal case:

```yaml
name: legal
kind: group
interests: [contract, liability, nda, compliance]

name: legal-head
owner: priya
groups: [legal]
rank: head
interests: [exposure, litigation]   # additive to the group's
```

Keywords answer **which group**. They cannot answer **who within it**, and the
head/intern pair is the proof: both match `contract` correctly and only one
should speak. That distinction is about the stakes of the question rather than
its vocabulary, which is exactly the shape a model is good at and a keyword is
not. So rung 5 runs on a shortlist of two or three, never the whole roster.

`rank` stays a declared string, not an ordered hierarchy. Ordering it invites
automatic escalation — "the intern answered badly, so the head speaks now" — and
that is a different feature with its own failure modes.

**The router is a connector.** Same spec, same executor, same templating; `base`
points at whatever model endpoint you like. Oryxa gains a router *slot*, not an
LLM dependency, so it still runs with no API key: unconfigured, rung 5 degrades
to waking the whole shortlist, which is strictly better than today because rungs
1–4 already narrowed it. Its decisions are emitted as `routing.decided` events
carrying candidates, scores and reason — a model choosing who speaks is otherwise
the most opaque thing in the system, and as an event it becomes the most
inspectable.

The router call costs no wall-clock. Agents are a turn behind by design, so it
runs inside a window we already accepted.

### 7.4 Owner precedence

A wake targets Arsh's legal agent. Arsh is in the room, and starts typing.

The agent must not race him. Two answers to one question, one of them from
software wearing his name, is the failure that makes a room feel hostile rather
than staffed.

```yaml
name: legal-associate
owner: arsh
groups: [legal]

owner_present:
  defer_when: typing      # typing | present | never
  then: assist            # yield | assist | wait
  hold: 30s
```

- **yield** — stay silent; the room is the owner's
- **assist** — draft privately to the owner, who sends, edits or ignores it
- **wait** — hold, then answer the room only if the owner does not

Presence should also hold the *room*, not just the owner's own agent: if the
person being indicated at is typing, other agents pause a beat too. That is
ordinary turn-taking, and a room without it talks over people.

Two notes on what this costs:

**`assist` needs a primitive we do not have.** Output today is always a room
event. A draft is output addressed to one person, which cannot ship before read
scoping — a private draft everyone can read is not a draft, it is a lie with
extra steps. `yield` and `wait` need only presence.

**The race is already solvable.** Arsh types at t=0, his agent was woken at t=0
and takes 8s, Arsh sends at t=6. `Cancel` exists and is exercised end to end;
an owner sending cancels their own agent's deferred turn.

### 7.5 What the log is worth

Routing on message text is commodity — anyone can call a model. What no one else
has is the log: who was asked, who answered, whether it was escalated, whether a
human corrected it, whether the critic's objection held.

Separating listening from speaking is what makes that data exist at all. If every
agent answers everything there is no signal in participation; once silence is a
choice, the log records who chose to listen and was right to, and who stayed
quiet on something they should have taken. Feeding that back into rung 5 is the
second iteration, not the first — the history has to accumulate before it is
worth reading.

### Order

Participants first, since read scoping, owner-waking and directed output all wait
on it. Then cursors, which is the change that makes the rest affordable. Then the
free rungs of the ladder, measured before anything semantic is added. Presence
and owner precedence after that, with `assist` last because it needs read scoping
to be honest.

**Not next: NATS.** It would fan events across processes, but sessions are
stateful — one goroutine per session *is* the serialization point, so two
instances subscribed to the same subject would both try to run the same turn.
NATS is a transport; it does not decide who owns a session. The order is session
ownership first, then NATS for scale-out and external consumers. The fan-out is
already isolated behind one type, so it drops in without rework when there is a
problem for it to solve.

---

## 8. Building on Oryxa

Three tiers, and it is worth being honest that only two of them are open.

**Tier 1 — add an agent.** One connector, no Go. Five frameworks and a protocol
cost three backward-compatible additions to core, so this tier is proven rather
than hoped for.

**Tier 2 — build a product on the API.** Twenty endpoints and an SSE stream with
`?since=` replay, described in [openapi.yaml](openapi.yaml) and kept honest by a
test that diffs it against the registered routes. The viewer is the existence
proof: it is an API client that happens to ship in the binary, and it can be
replaced entirely. A Go client lives in `client/`.

**Tier 3 — extend the runtime.** Closed. Every package is `internal/`, which in
Go is enforced rather than advisory, so nothing here can be imported. That is
currently the right call — `events.Store` gained a method this week, which would
have been a breaking change to a published interface — but it should be a stated
decision rather than something people discover. `events.Store` is the first
thing worth exporting, when someone names a second implementation.

### The rewrite is finished

There is no Go left. The server, the room view, the editor seat, the scripting
surface and the mock agent are one Rust binary, and `RUST_REWRITE.md` — which
existed to say where the boundary ran — went with the boundary.

What went with it was not only a language. `oryxa-shim` put an HTTP server in
front of agents that speak stdin and stdout, and it is gone because ACP took the
job: a coding agent is now a supervised subprocess on a pipe with permission
requests the room answers, rather than a second service on a port with a shared
token in front of it. The Go client package is gone too. `/v1` and
`openapi.yaml` were always the contract, and now they are the only one.

### The local viewer path

The first product on the API is the embedded viewer: `oryxa` with no command
starts or joins the runtime and opens it in the browser; `oryxa --terminal`
opens the terminal surface. Both are in the same binary as the server and the
same one a script calls, which is what makes a single installer honest — there
is nothing else to fetch.

It was going to be a native macOS application. That was the wrong first product
for this API, for reasons worth writing down rather than rediscovering:

- **The users are already in a terminal.** The room exists to put Claude Code
  and Codex on one question. Both are terminal programs, run by people whose
  editor and shell are the tools they work in. A window beside the terminal is a
  context switch in the middle of a coding turn.
- **One binary or four artefacts.** A signed, notarized app is a distribution
  project of its own — certificates, entitlements, an update channel — and it is
  a Mac. The room view is a `curl` on every machine anyone runs an agent on,
  including the Linux box the agents are actually running on.
- **Two clients drift.** The app was a second implementation of the room: its
  own projection of the event stream, its own idea of a lane, its own approval
  flow. Every feature was going to be built twice, and the second one was always
  going to be behind.

What the app was going to own that a terminal must still own, and now does:
supervising a local runtime so there is nothing to install alongside it,
persisting rooms across restarts, brokering ACP permission requests with the
agent's exact options, and discovering shipped ACP connectors by checking their
declared executable without launching it. Operator files still extend or
override that catalog. What remains deliberately unbuilt is editor handoff and
Keychain. Room secrets are a 0600 file in the user's config directory.

The interface direction that survives is the boundary language: every failure
names the boundary it came from — runtime, connector, shim, tool, network — and
no operation that spends money or changes a workspace is disguised as a health
check.

### The UI-builder path

A platform whose users build agents in a UI, not a text editor. It matters
because it is a different consumer from everything else here, and most of what
it needs already exists.

**YAML is not the interface.** A connector is a `Spec`; YAML is how a human
writes one on disk, JSON is what `POST /v1/agents` takes, and a form is a third
rendering of the same structure. A UI builder never sees YAML, and registration
needs no restart and no filesystem access.

`POST /v1/agents/{name}/check` runs a real turn and returns structured
diagnostics already written for humans — that is a Test Connection button, and
its warnings are the copy such a button should show.

Two things are still missing before that path is real:

| | |
|---|---|
| **Spec schema** | [openapi.yaml](openapi.yaml) now carries a `Connector` schema, so a UI can generate its form and validate shape before posting. What it still cannot check locally is the rules `Validate()` enforces beyond shape — a duplicate context key, a `from` that is neither `$text` nor a selector — so those are still learned from a 400. |
| **Secrets** | `GET /v1/agents` returns a spec verbatim, headers included. A connector written by hand keeps its credential out of the file with `{{env.X}}`; a UI-registered one cannot set server-side environment, so the key goes in literally and is then readable by anyone who can list agents. Needed: `{{secret.name}}`, resolved at call time, write-only over the API, never returned. Composes with read scoping rather than fighting it. |

And one that is now fixed: **registrations are durable.** They were held in memory
only, so a restart lost every API-registered agent while sessions replayed
intact — leaving rooms that failed every turn with *agent no longer registered*,
beside a transcript that had come back fine. A registration is now an event on a
reserved system stream, folded at startup after `LoadDir`, which also buys
attribution and an edit history for each connector. The API wins a name collision
with a file, and the startup banner says when it did.

### Stability

`/v1` is stable. The connector spec is stable and additive — new fields, never
changed meanings. Go packages are internal until 1.0.

---

## 9. Docs

| | |
|---|---|
| [README.md](README.md) | what it is, quickstart |
| [docs/integrating.md](docs/integrating.md) | connecting an agent — recipes, reference, troubleshooting |
| [CONTRIBUTING.md](CONTRIBUTING.md) | how to help; connectors are the best contribution |
| [research/01-landscape.md](research/01-landscape.md) | why this layer is open — the evidence base |
| [design/](design/) | current design: domains, sessions & context, connectors, API |
| [design/archive/](design/archive/) | superseded, kept with the reasoning that killed each one |
