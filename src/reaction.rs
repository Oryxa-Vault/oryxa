//! Durable, bounded reactions to typed room events.
//!
//! The event log remains the source of truth. The broadcast receiver is only a
//! low-latency nudge: startup and lag both reconcile from `Store::since`.

use std::collections::{BTreeMap, BTreeSet};

use serde::Deserialize;
use serde_json::json;

use crate::{
    api::AppState,
    events::{Event, reserved},
    session::{RouteDirective, State, names_for},
};

const MAX_HOPS: usize = 8;

#[derive(Default, Deserialize)]
struct Data {
    #[serde(default)]
    route: Option<RouteDirective>,
    #[serde(default)]
    route_error: String,
    #[serde(default)]
    inputs: Vec<String>,
    #[serde(default)]
    run: String,
    #[serde(default)]
    cause: String,
    #[serde(default)]
    hop: usize,
}

struct Request {
    turn: String,
    actor: String,
    directive: Option<RouteDirective>,
    error: String,
    run: String,
    hop: usize,
}

/// Starts one reactor for this runtime. It is deliberately outside `Manager`:
/// the manager owns neutral room mechanics; this controller owns the optional
/// agent-routing policy and pays through the same turn budget as API input.
pub(crate) fn start(state: AppState) {
    // Subscribe before backfill so an event cannot land in the read/subscribe
    // gap. A lagged receiver falls back to the same complete reconciliation.
    let mut receiver = state.events.subscribe();
    tokio::spawn(async move {
        reconcile_all(&state).await;
        loop {
            match receiver.recv().await {
                Ok(event) if event.kind == "turn.finished" && has_reaction_metadata(&event) => {
                    reconcile_session(&state, &event.session).await;
                }
                Ok(_) => {}
                Err(tokio::sync::broadcast::error::RecvError::Lagged(_)) => {
                    reconcile_all(&state).await;
                }
                Err(tokio::sync::broadcast::error::RecvError::Closed) => return,
            }
        }
    });
}

async fn reconcile_all(state: &AppState) {
    let Ok(sessions) = state.events.sessions().await else {
        return;
    };
    for session in sessions {
        if !reserved(&session) {
            reconcile_session(state, &session).await;
        }
    }
}

async fn reconcile_session(state: &AppState, session: &str) {
    let Ok(view) = state.manager.view(session).await else {
        return;
    };
    if view.summary.state == State::Closed {
        return;
    }
    let Ok(events) = state.events.since(session, 0).await else {
        return;
    };

    let mut inputs = BTreeMap::<String, Data>::new();
    let mut turn_inputs = BTreeMap::<String, Vec<String>>::new();
    let mut relayed = BTreeSet::<String>::new();
    let mut attended = BTreeSet::<String>::new();
    let mut terminal = BTreeSet::<String>::new();
    let mut requests = Vec::<Request>::new();

    for event in &events {
        let (event_data, decode_error) = data(event);
        match event.kind.as_str() {
            "input.submitted" => {
                if !event_data.cause.is_empty() {
                    relayed.insert(event_data.cause.clone());
                }
                inputs.insert(event.turn.clone(), event_data);
            }
            "turn.started" => {
                turn_inputs.insert(event.turn.clone(), event_data.inputs);
            }
            "turn.finished"
                if event_data.route.is_some()
                    || !event_data.route_error.is_empty()
                    || decode_error.is_some() =>
            {
                let parents = turn_inputs.get(&event.turn).cloned().unwrap_or_default();
                let mut run = String::new();
                let mut hop = 0;
                for input in parents {
                    if let Some(metadata) = inputs.get(&input) {
                        if !metadata.run.is_empty() {
                            run = metadata.run.clone();
                        }
                        hop = hop.max(metadata.hop);
                    }
                }
                if run.is_empty() {
                    run = format!("r_{}", event.turn.trim_start_matches("t_"));
                }
                requests.push(Request {
                    turn: event.turn.clone(),
                    actor: event.actor.clone(),
                    directive: event_data.route,
                    error: decode_error
                        .map(|error| format!("malformed reaction metadata: {error}"))
                        .unwrap_or(event_data.route_error),
                    run,
                    hop: hop + 1,
                });
            }
            "attention.requested" => {
                attended.insert(event.turn.clone());
            }
            "reaction.completed" | "reaction.rejected" => {
                terminal.insert(event.turn.clone());
            }
            _ => {}
        }
    }

    for request in requests {
        if terminal.contains(&request.turn) {
            continue;
        }
        if !request.error.is_empty() {
            reject(state, session, &request, &request.error).await;
            continue;
        }
        let Some(directive) = &request.directive else {
            continue;
        };
        if directive.agents.is_empty() && !directive.user {
            let _ = state
                .events
                .append(
                    session,
                    "reaction.completed",
                    &request.actor,
                    &request.turn,
                    Some(json!({"run": request.run, "hop": request.hop})),
                )
                .await;
            continue;
        }
        if request.hop > MAX_HOPS {
            reject(
                state,
                session,
                &request,
                &format!("agent conversation reached its {MAX_HOPS}-hop limit"),
            )
            .await;
            continue;
        }

        let targets = match resolve_targets(&directive.agents, &view.summary.agents, &request.actor)
        {
            Ok(targets) => targets,
            Err(error) => {
                reject(state, session, &request, &error).await;
                continue;
            }
        };

        if !targets.is_empty() && !relayed.contains(&request.turn) {
            if !state.admits_reaction(session) {
                reject(
                    state,
                    session,
                    &request,
                    "agent conversation was stopped by the room or server turn budget",
                )
                .await;
                continue;
            }
            match state
                .manager
                .relay(
                    session,
                    &request.actor,
                    &targets,
                    &request.run,
                    &request.turn,
                    request.hop,
                )
                .await
            {
                Ok(input) => {
                    state.charge(session, input.wake.len());
                }
                Err(error) => {
                    reject(state, session, &request, &error.to_string()).await;
                    continue;
                }
            }
        }

        if directive.user && !attended.contains(&request.turn) {
            let _ = state
                .events
                .append(
                    session,
                    "attention.requested",
                    &request.actor,
                    &request.turn,
                    Some(json!({
                        "run": request.run,
                        "hop": request.hop,
                        "agents": targets,
                        "reason": "an agent requested the person alongside its handoff",
                    })),
                )
                .await;
        }
    }
}

fn resolve_targets(
    requested: &[String],
    agents: &[String],
    actor: &str,
) -> Result<Vec<String>, String> {
    let mut resolved = Vec::new();
    for target in requested {
        let matches = agents
            .iter()
            .filter(|agent| names_for(agent).contains(&target.to_ascii_lowercase()))
            .cloned()
            .collect::<Vec<_>>();
        match matches.as_slice() {
            [] => return Err(format!("NEXT names unknown agent @{target}")),
            [agent] if agent == actor => {
                return Err(format!("{} cannot route its next turn to itself", actor));
            }
            [agent] => {
                if !resolved.contains(agent) {
                    resolved.push(agent.clone());
                }
            }
            _ => return Err(format!("NEXT target @{target} is ambiguous in this room")),
        }
    }
    Ok(resolved)
}

async fn reject(state: &AppState, session: &str, request: &Request, error: &str) {
    let _ = state
        .events
        .append(
            session,
            "reaction.rejected",
            &request.actor,
            &request.turn,
            Some(json!({
                "run": request.run,
                "hop": request.hop,
                "error": error,
            })),
        )
        .await;
}

fn has_reaction_metadata(event: &Event) -> bool {
    event.data.as_ref().is_some_and(|data| {
        data.as_object().is_some_and(|object| {
            object.contains_key("route") || object.contains_key("route_error")
        })
    })
}

fn data(event: &Event) -> (Data, Option<serde_json::Error>) {
    match event.data.clone().map(serde_json::from_value) {
        None => (Data::default(), None),
        Some(Ok(data)) => (data, None),
        Some(Err(error)) => (Data::default(), Some(error)),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::{sync::Arc, time::Duration};

    use axum::{Json, Router, routing::post};
    use serde_json::Value;
    use tokio::{net::TcpListener, time::sleep};

    use crate::{
        connector::{Executor, Origin, Registry, ResponseSpec, Spec, Step},
        events::{MemoryStore, Store},
        session::{Author, Manager},
    };

    #[test]
    fn resolves_multiple_short_or_full_names_once() {
        let agents = vec!["codex-local".into(), "claude-code-local".into()];
        assert_eq!(
            resolve_targets(
                &["codex".into(), "claude-code-local".into(), "codex".into()],
                &agents,
                "router",
            )
            .unwrap(),
            agents
        );
    }

    #[test]
    fn one_bad_target_rejects_the_entire_set() {
        let error = resolve_targets(
            &["codex".into(), "missing".into()],
            &["codex-local".into()],
            "router",
        )
        .unwrap_err();
        assert!(error.contains("@missing"));
    }

    async fn routed_registry() -> Registry {
        async fn answer(Json(body): Json<Value>) -> Json<Value> {
            let agent = body["agent"].as_str().unwrap_or_default();
            let prompt = body["prompt"].as_str().unwrap_or_default();
            let output = if prompt == "route-only" {
                "NEXT: @b"
            } else if prompt == "self-route" {
                "invalid\nNEXT: @a"
            } else if prompt == "unknown-route" {
                "invalid\nNEXT: @missing"
            } else if agent == "a" {
                "handoff\nNEXT: @b @c @user"
            } else {
                "done\nNEXT: none"
            };
            Json(json!({"output": output}))
        }

        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let address = listener.local_addr().unwrap();
        tokio::spawn(async move {
            axum::serve(listener, Router::new().route("/run", post(answer)))
                .await
                .unwrap();
        });

        let registry = Registry::new();
        for name in ["a", "b", "c"] {
            registry
                .put(Spec {
                    name: name.into(),
                    base: format!("http://{address}"),
                    acp: None,
                    headers: BTreeMap::new(),
                    vars: BTreeMap::new(),
                    capabilities: vec!["agent_routing".into()],
                    interests: Vec::new(),
                    timeout: "2s".into(),
                    open: None,
                    turn: Step {
                        path: "/run".into(),
                        body: Some(json!({"prompt": "{{input}}", "agent": "{{agent}}"})),
                        response: Some(ResponseSpec {
                            format: "json".into(),
                            text: vec!["$.output".into()],
                            ..Default::default()
                        }),
                        ..Default::default()
                    },
                    context: Vec::new(),
                    origin: Origin::File,
                })
                .unwrap();
        }
        registry
    }

    async fn wait_history(manager: &Manager, room: &str, count: usize) {
        for _ in 0..500 {
            if manager.view(room).await.unwrap().history.len() >= count {
                return;
            }
            sleep(Duration::from_millis(10)).await;
        }
        panic!("room did not reach {count} turns");
    }

    async fn wait_for_event(events: &MemoryStore, room: &str, kind: &str) -> Event {
        for _ in 0..500 {
            if let Some(event) = events
                .since(room, 0)
                .await
                .unwrap()
                .into_iter()
                .find(|event| event.kind == kind)
            {
                return event;
            }
            sleep(Duration::from_millis(10)).await;
        }
        panic!("room did not record {kind}");
    }

    #[tokio::test]
    async fn restart_replays_one_multi_agent_handoff_without_duplicates() {
        let registry = routed_registry().await;
        let events = Arc::new(MemoryStore::new());
        let original = Manager::new(registry.clone(), Executor::new(), events.clone());
        let (room, _) = original
            .create(&["a".into(), "b".into(), "c".into()])
            .await
            .unwrap();
        original
            .submit(&room.id, Author::claimed("alice"), "start", &["a".into()])
            .await
            .unwrap();
        wait_history(&original, &room.id, 1).await;

        // There was no reactor before the simulated restart. The restored
        // runtime must discover the durable route and dispatch it once.
        let restored = Manager::new(registry.clone(), Executor::new(), events.clone());
        restored.rehydrate().await.unwrap();
        let state = AppState::new(registry, Executor::new(), restored.clone(), events.clone())
            .with_turn_limits(0, 0);
        start(state.clone());
        wait_history(&restored, &room.id, 3).await;

        // Reconciliation is intentionally safe to repeat after subscriber lag.
        reconcile_session(&state, &room.id).await;
        let recorded = events.since(&room.id, 0).await.unwrap();
        let initial_turn = recorded
            .iter()
            .find(|event| event.kind == "turn.finished" && event.actor == "a")
            .unwrap()
            .turn
            .clone();
        let relays = recorded
            .iter()
            .filter(|event| {
                event.kind == "input.submitted"
                    && event.data.as_ref().and_then(|data| data["cause"].as_str())
                        == Some(initial_turn.as_str())
            })
            .collect::<Vec<_>>();
        assert_eq!(relays.len(), 1);
        assert_eq!(relays[0].data.as_ref().unwrap()["wake"], json!(["b", "c"]));
        let expected_run = format!("r_{}", initial_turn.trim_start_matches("t_"));
        assert_eq!(
            relays[0].data.as_ref().unwrap()["run"].as_str(),
            Some(expected_run.as_str())
        );
        assert_eq!(relays[0].data.as_ref().unwrap()["hop"], 1);
        assert_eq!(
            recorded
                .iter()
                .filter(|event| event.kind == "attention.requested" && event.turn == initial_turn)
                .count(),
            1
        );
        let view = restored.view(&room.id).await.unwrap();
        let answering = view
            .history
            .iter()
            .map(|turn| turn.agent.as_str())
            .collect::<BTreeSet<_>>();
        assert_eq!(answering, BTreeSet::from(["a", "b", "c"]));

        let completions = recorded
            .iter()
            .filter(|event| event.kind == "reaction.completed" && event.actor != "a")
            .collect::<Vec<_>>();
        assert_eq!(completions.len(), 2);
        assert!(completions.iter().all(|event| {
            event.data.as_ref().unwrap()["run"].as_str() == Some(expected_run.as_str())
                && event.data.as_ref().unwrap()["hop"] == 2
        }));
    }

    #[tokio::test]
    async fn invalid_routes_are_rejected_end_to_end() {
        let registry = routed_registry().await;
        let events = Arc::new(MemoryStore::new());
        let manager = Manager::new(registry.clone(), Executor::new(), events.clone());
        let state = AppState::new(registry, Executor::new(), manager.clone(), events.clone())
            .with_turn_limits(0, 0);
        start(state);

        for (prompt, expected) in [
            ("self-route", "cannot route its next turn to itself"),
            ("unknown-route", "unknown agent @missing"),
        ] {
            let (room, _) = manager
                .create(&["a".into(), "b".into(), "c".into()])
                .await
                .unwrap();
            manager
                .submit(&room.id, Author::claimed("alice"), prompt, &["a".into()])
                .await
                .unwrap();
            let rejected = wait_for_event(events.as_ref(), &room.id, "reaction.rejected").await;
            assert!(
                rejected.data.as_ref().unwrap()["error"]
                    .as_str()
                    .unwrap()
                    .contains(expected)
            );
            assert!(
                events
                    .since(&room.id, 0)
                    .await
                    .unwrap()
                    .iter()
                    .all(|event| { event.kind != "input.submitted" || event.actor != "oryxa" })
            );
        }
    }

    #[tokio::test]
    async fn malformed_route_metadata_is_rejected_once() {
        let registry = routed_registry().await;
        let events = Arc::new(MemoryStore::new());
        let manager = Manager::new(registry.clone(), Executor::new(), events.clone());
        let (room, _) = manager
            .create(&["a".into(), "b".into(), "c".into()])
            .await
            .unwrap();
        let state = AppState::new(registry, Executor::new(), manager, events.clone())
            .with_turn_limits(0, 0);

        events
            .append(
                &room.id,
                "turn.finished",
                "a",
                "t_malformed",
                Some(json!({"route": "not-an-object"})),
            )
            .await
            .unwrap();
        reconcile_session(&state, &room.id).await;
        reconcile_session(&state, &room.id).await;

        let rejected = events
            .since(&room.id, 0)
            .await
            .unwrap()
            .into_iter()
            .filter(|event| event.kind == "reaction.rejected")
            .collect::<Vec<_>>();
        assert_eq!(rejected.len(), 1);
        assert!(
            rejected[0].data.as_ref().unwrap()["error"]
                .as_str()
                .unwrap()
                .contains("malformed reaction metadata")
        );
    }

    #[tokio::test]
    async fn exhausted_budget_rejects_a_replayed_handoff_without_resurrection() {
        let registry = routed_registry().await;
        let events = Arc::new(MemoryStore::new());
        let manager = Manager::new(registry.clone(), Executor::new(), events.clone());
        let (room, _) = manager
            .create(&["a".into(), "b".into(), "c".into()])
            .await
            .unwrap();
        manager
            .submit(&room.id, Author::claimed("alice"), "start", &["a".into()])
            .await
            .unwrap();
        wait_history(&manager, &room.id, 1).await;

        let state = AppState::new(registry, Executor::new(), manager, events.clone())
            .with_turn_limits(1, 1);
        state.charge(&room.id, 1);
        reconcile_session(&state, &room.id).await;
        reconcile_session(&state, &room.id).await;

        let recorded = events.since(&room.id, 0).await.unwrap();
        assert_eq!(
            recorded
                .iter()
                .filter(|event| event.kind == "reaction.rejected")
                .count(),
            1
        );
        assert!(recorded.iter().any(|event| {
            event.kind == "reaction.rejected"
                && event.data.as_ref().unwrap()["error"]
                    .as_str()
                    .unwrap()
                    .contains("turn budget")
        }));
        assert!(
            recorded
                .iter()
                .all(|event| { event.kind != "input.submitted" || event.actor != "oryxa" })
        );
    }

    #[tokio::test]
    async fn a_route_only_answer_is_not_reported_as_empty() {
        let registry = routed_registry().await;
        let events = Arc::new(MemoryStore::new());
        let manager = Manager::new(registry.clone(), Executor::new(), events.clone());
        let (room, _) = manager
            .create(&["a".into(), "b".into(), "c".into()])
            .await
            .unwrap();
        let state = AppState::new(registry, Executor::new(), manager.clone(), events.clone())
            .with_turn_limits(0, 0);
        start(state);

        manager
            .submit(
                &room.id,
                Author::claimed("alice"),
                "route-only",
                &["a".into()],
            )
            .await
            .unwrap();
        wait_history(&manager, &room.id, 2).await;

        let recorded = events.since(&room.id, 0).await.unwrap();
        assert!(
            recorded
                .iter()
                .all(|event| { event.kind != "turn.empty" || event.actor != "a" })
        );
        assert!(recorded.iter().any(|event| {
            event.kind == "turn.finished"
                && event.actor == "a"
                && event.data.as_ref().unwrap()["route"]["agents"] == json!(["b"])
        }));
    }

    #[tokio::test]
    async fn automatic_conversation_stops_at_the_hop_limit() {
        let registry = routed_registry().await;
        let events = Arc::new(MemoryStore::new());
        let manager = Manager::new(registry.clone(), Executor::new(), events.clone());
        let (room, _) = manager
            .create(&["a".into(), "b".into(), "c".into()])
            .await
            .unwrap();
        let state = AppState::new(registry, Executor::new(), manager.clone(), events.clone())
            .with_turn_limits(0, 0);
        start(state);

        manager
            .relay(
                &room.id,
                "seed",
                &["a".into()],
                "r_limit",
                "t_seed",
                MAX_HOPS,
            )
            .await
            .unwrap();
        wait_history(&manager, &room.id, 1).await;

        for _ in 0..500 {
            let recorded = events.since(&room.id, 0).await.unwrap();
            if let Some(rejected) = recorded
                .iter()
                .find(|event| event.kind == "reaction.rejected")
            {
                assert!(
                    rejected.data.as_ref().unwrap()["error"]
                        .as_str()
                        .unwrap()
                        .contains("8-hop limit")
                );
                assert_eq!(manager.view(&room.id).await.unwrap().history.len(), 1);
                return;
            }
            sleep(Duration::from_millis(10)).await;
        }
        panic!("hop limit was not recorded");
    }
}
