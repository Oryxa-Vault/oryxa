use serde::{Deserialize, Serialize};

/// A machine-readable handoff requested by an agent in the last line of its
/// answer. Agent names do not resolve here: resolution needs the room roster
/// and happens in the reaction controller.
#[derive(Clone, Debug, Default, Deserialize, Eq, PartialEq, Serialize)]
pub(crate) struct RouteDirective {
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub agents: Vec<String>,
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub user: bool,
}

#[derive(Clone, Debug, Eq, PartialEq)]
pub(crate) struct RouteParse {
    pub directive: Option<RouteDirective>,
    pub error: Option<String>,
    /// The answer without its control line. The append-only output remains
    /// untouched; this form is only for shared-context extraction.
    pub content: String,
}

pub(crate) fn parse_route(output: &str) -> RouteParse {
    let trimmed = output.trim_end();
    let line_start = trimmed.rfind('\n').map_or(0, |index| index + 1);
    let line = trimmed[line_start..].trim();
    let Some((prefix, value)) = line.split_once(':') else {
        return RouteParse {
            directive: None,
            error: None,
            content: output.to_owned(),
        };
    };
    if !prefix.trim().eq_ignore_ascii_case("next") {
        return RouteParse {
            directive: None,
            error: None,
            content: output.to_owned(),
        };
    }

    let content = trimmed[..line_start].trim_end().to_owned();
    let value = value.trim();
    if value.eq_ignore_ascii_case("none") {
        return RouteParse {
            directive: Some(RouteDirective::default()),
            error: None,
            content,
        };
    }
    if value.is_empty() {
        return RouteParse {
            directive: None,
            error: Some("NEXT requires @agent-name, @user, or none".into()),
            content,
        };
    }

    let mut directive = RouteDirective::default();
    for token in value.split_whitespace() {
        let Some(target) = token.strip_prefix('@') else {
            return RouteParse {
                directive: None,
                error: Some(format!(
                    "invalid NEXT target {token:?}; targets start with @"
                )),
                content,
            };
        };
        if target.is_empty() {
            return RouteParse {
                directive: None,
                error: Some("invalid empty NEXT target".into()),
                content,
            };
        }
        if target.eq_ignore_ascii_case("user") {
            directive.user = true;
            continue;
        }
        if target.eq_ignore_ascii_case("none") {
            return RouteParse {
                directive: None,
                error: Some("NEXT: none cannot be combined with other targets".into()),
                content,
            };
        }
        let target = target.to_ascii_lowercase();
        if !directive.agents.contains(&target) {
            directive.agents.push(target);
        }
    }
    RouteParse {
        directive: Some(directive),
        error: None,
        content,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_the_last_next_line_routes() {
        let parsed = parse_route("mention NEXT: @wrong in prose\n\nNEXT: @code @review @user\n");
        assert_eq!(
            parsed.directive,
            Some(RouteDirective {
                agents: vec!["code".into(), "review".into()],
                user: true,
            })
        );
        assert_eq!(parsed.content, "mention NEXT: @wrong in prose");
    }

    #[test]
    fn ordinary_mentions_do_not_route() {
        let parsed = parse_route("I agree with @code.");
        assert_eq!(parsed.directive, None);
        assert_eq!(parsed.error, None);
        assert_eq!(parsed.content, "I agree with @code.");
    }

    #[test]
    fn none_is_an_explicit_stop() {
        assert_eq!(
            parse_route("done\nNEXT: none").directive,
            Some(RouteDirective::default())
        );
    }

    #[test]
    fn malformed_routes_are_not_partially_accepted() {
        let parsed = parse_route("answer\nNEXT: @code reviewer");
        assert!(parsed.directive.is_none());
        assert!(parsed.error.unwrap().contains("reviewer"));
        assert_eq!(parsed.content, "answer");
    }
}
