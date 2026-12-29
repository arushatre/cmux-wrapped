"""The only door between cmux's logs and anything we keep.

It is an allowlist: a field that is not named here is dropped, so new cmux
fields can never leak by default. Prompt text, previews, tool input, command
arguments, notification text and question answers are not on the list.

Workspace titles are left out on purpose. Until someone renames a workspace, cmux
can fill `title` with the running command line, and no stat needs `custom_title`.
"""

from __future__ import annotations

ENVELOPE = ("boot_id", "id", "seq", "name", "category", "source", "occurred_at",
            "workspace_id", "window_id", "surface_id")

PAYLOAD = ("hook_event_name", "phase", "_source", "session_id", "tool_name", "cwd",
           "tab_count", "workspace_count", "previous_workspace_id",
           "message_length", "prompt_length", "_opencode_request_id")

NUMBERS = {"seq", "tab_count", "workspace_count", "message_length", "prompt_length"}  # every other field is text


def _typed(key, value):
    """The value, or None if it has the wrong type, so no reader has to check again."""
    if isinstance(value, str):
        return None if key in NUMBERS else value[:1024]
    return value if type(value) in (int, float) and (key in NUMBERS or key == "id") else None


def _pick(source, keys):
    if not isinstance(source, dict):
        return {}
    picked = ((key, _typed(key, source.get(key))) for key in keys)
    return {key: value for key, value in picked if value is not None}


def pick_decision(source, keys):
    """A plan sent back with typed feedback was turned down, whatever its mode says. The words are dropped."""
    out = _pick(source, keys)
    if out.get("mode") and source.get("feedback"):
        out["mode"] = "deny"
    return out


def clean_event(event: dict) -> dict:
    out = _pick(event, ENVELOPE)
    payload = event.get("payload")
    kept = _pick(payload, PAYLOAD)
    if isinstance(payload, dict):
        result = _pick(payload.get("result"), ("status", "item_id"))
        if isinstance(payload.get("result"), dict):
            decision = pick_decision(payload["result"].get("decision"), ("kind", "mode"))
            if decision:
                result["decision"] = decision
        if result:
            kept["result"] = result
        params = pick_decision(payload.get("params"), ("request_id", "mode"))
        if params:
            kept["params"] = params
    out["payload"] = kept
    return out
