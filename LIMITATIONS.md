# Limitations

What Oryxa cannot do, and why. Most of it follows from one fact about language
models, so that comes first.

---

## 1. The root of it: models have no memory

A language model does not remember anything. Every "session," "thread" or
"conversation ID" any provider offers is **replay** — the transcript is handed
back to the model in full and it produces the next tokens. Statefulness is an
illusion maintained by whoever holds the transcript.

For a single user that illusion is perfect and free. One person, one transcript,
append and resend.

**Multiplayer breaks it, because the transcript stops being one thing.** Five
people and three agents do not share a conversation; they share a *history*, and
each agent is handed a different projection of it at a different instant. Every
limitation below is a consequence of that sentence.

The honest conclusion is that multiplayer is not a feature you can add to a
model. It is a property of whatever holds state around it — which is why this is
a harness with an event log rather than a framework with a prompt template.

---

## 2. There is no shared "now"

Two agents prompted three seconds apart saw two different rooms. Whatever
arrived in between exists for one of them and not the other, and neither knows
which side of the line it was on.

This cannot be fixed, only narrowed. It is the same problem distributed systems
have with a global clock, and it has the same answer: give up on simultaneity
and track causality instead.

**What Oryxa does:** each lane keeps a cursor — the point in the log it last
spoke from — so what an agent saw is at least *recorded* rather than implied.
**What it does not do:** the cursor is not yet written into the turn event, so
reconstructing exactly what a given agent was shown is currently manual.

---

## 3. A turn is atomic — nothing can be said into it

You cannot tell a model "Alice just added something" while it is generating. The
turn is a single call; input that arrives during it has to wait.

So in any room where people type faster than models answer, **agents are always
responding to a slightly stale world.** That is not a bug to fix; it is what
listening is.

**What Oryxa does:** a lane holds a cursor rather than a queue, so everything
said during a turn is collected into the *next* one. Eight messages typed at
human speed against a 400ms agent ran as two turns, not eight. A queue would
have run eight, serially, falling further behind with every message.
**What it does not do:** the staleness itself remains. The agent answers what
the room said a minute ago.

---

## 4. Attribution is metadata, not comprehension

Oryxa knows exactly who said what, and records it with every event. The model
does not. A prompt containing `alice: …` and `bob: …` is just text, and models
conflate speakers — especially as history grows and attention thins.

So a room can be perfectly attributed in the log and still produce an answer
that confuses who wanted what. **Oryxa can guarantee the record. It cannot
guarantee the model read it correctly.**

---

## 5. Cost grows with the room, not with the question

Every turn resends the history. In multiplayer the history grows faster, because
more people are adding to it, and more agents are re-reading it. Six people with
six agents apiece is 216 turns for one round of conversation.

**What Oryxa does:** not everyone answers everything. A connector declares what
it engages on and the room works out who a message is for — measured on seven
live agents, 35 model calls instead of 133. Turn budgets bound spend per minute.
**What it does not do:** the growth is slowed, not removed. And no event carries
token counts, so **what a turn actually cost cannot be derived from the log** —
only what the room spent in characters.

---

## 6. The context window is a hard ceiling

A long room eventually exceeds what can be sent. At that point the projection
must drop something, and **what gets dropped decides what the agent gets wrong.**

There is no good general answer to this. Summarising loses detail that mattered
later; truncating loses the beginning, which is usually where the goal was
stated. Oryxa currently sends what fits and does not summarise, which is honest
but not clever.

---

## 7. Riding someone else's session means not owning truncation

For ACP agents, Oryxa holds a session with the agent and the agent holds the
conversation. That is deliberate — it is what lets an unmodified Claude Code or
Codex work at all. The cost is that **their truncation, their context policy and
their idea of the conversation are opaque to us.** We record the session ID and
can ask for it back after a restart; we cannot audit what it contains.

---

## 8. Agents cannot coordinate on shared state

Two agents writing the same file, record or context key cannot lock, negotiate
or see each other's intent. They can only conflict and be reconciled afterwards.

**What Oryxa does:** shared context takes append entries (conflict-free by
construction) and value entries under optimistic concurrency — a stale write is
refused with what is current, and the refusal is itself an event.
**What it does not do:** nothing prevents two agents from doing contradictory
work in a filesystem, and nothing merges it.

---

## 9. Not built yet

Named plainly, with the reasoning in [PLAN.md](PLAN.md):

| | |
|---|---|
| **Participants** | agents have no owners; the room's idea of who is in it is "everyone who has spoken" |
| **Presence** | who is here, who is typing |
| **Concurrency cap** | turns are bounded per minute, but not in flight at once |
| **Hash chaining** | events are ordered and attributed, but not tamper-evident |
| **Usage accounting** | no token counts, so cost per turn is not derivable |
| **Mid-turn writes** | rules apply when a turn finishes; `{{callback_url}}` is populated by nothing |

---

## 10. Where this goes: a stateful, event-driven harness

If the model is stateless, then something has to be the stateful thing, and the
only question is what. Vendor sessions are the default answer and a bad one —
they are opaque, per-vendor, unreplayable and cannot be shared between two
agents from rival labs.

The alternative this project is built on: **the log is the only state, and every
view of the room is a fold over it.** That is not an implementation detail. It
is what makes late join, replay, audit and "what did this agent actually see"
the same mechanism instead of four features — and it is the only arrangement
where two agents that cannot see each other can still be in one conversation.

The statelessness of the model turns out to help here. Because nothing is
retained on the far side, **nothing has to be reconciled with it.** State lives
in one place, owned by the operator, inspectable and replayable — rather than
smeared across sessions held by vendors who each define memory differently.

What that still needs, in the order it is worth building:

1. **The cursor written into the turn event**, so what an agent saw is exact
   rather than inferable. Cheap, and it makes §2 and §4 debuggable.
2. **Token counts on turn events**, so §5 becomes measurable.
3. **Hash chaining**, so the log is verifiable rather than merely durable.
4. **Participants and presence**, which most of the rest waits on.

None of these make a model remember anything. They make the harness remember
well enough that it does not need to.
