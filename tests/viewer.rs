#[test]
fn generated_viewer_is_self_contained_and_keeps_the_room_protocol() {
    let viewer = include_str!("../web/dist/index.html");

    assert!(viewer.contains("<div id=\"root\"></div>"));
    assert!(viewer.contains("/v1/sessions/"));
    assert!(viewer.contains("EventSource"));
    assert!(viewer.contains("toolRowSweep"));
    assert!(viewer.contains("composerCard"));
    assert!(viewer.contains("oryxa.session"));
    assert!(!viewer.contains("src=\"/src/main.tsx\""));
    assert!(!viewer.contains("<script type=\"module\""));
}
