//! Room coordination.

mod manager;
mod model;
mod reaction;
mod wake;

pub use manager::{Manager, SessionError};
pub use model::{Author, Input, State, Summary, Turn, TurnState, View};
pub(crate) use reaction::{RouteDirective, parse_route};
pub use wake::{WakeDecision, names_for, who_wakes};
