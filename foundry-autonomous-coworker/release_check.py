import argparse
import re


SAMPLE_SIGNAL = "Release signal: QA=done; Security=pending"
SIGNAL_FORMAT = re.compile(
    r"release signal:[ \t]*qa=(done|pending);[ \t]*security=(done|pending)",
    re.IGNORECASE,
)


def reply_for_message(
    text: str | None,
    *,
    channel_id: str | None,
    conversation_type: str | None,
    conversation_id: str | None,
    demo_chat_id: str,
) -> str | None:
    if (
        channel_id != "msteams"
        or (conversation_type and conversation_type.casefold() != "groupchat")
        or not demo_chat_id
        or not conversation_id
        or conversation_id.partition(";messageid=")[0] != demo_chat_id
        or not text
    ):
        return None

    text = text.strip()
    if not text.casefold().startswith("release signal:"):
        return None

    match = SIGNAL_FORMAT.fullmatch(text)
    if match is None:
        return f"Release signal not processed. Expected format: {SAMPLE_SIGNAL}"

    pending = [
        check
        for check, status in zip(("QA", "Security sign-off"), match.groups())
        if status.lower() == "pending"
    ]
    if pending:
        return (
            f"Release hold: still pending: {', '.join(pending)}. "
            "The release manager decides whether to proceed."
        )
    return "Both checks reported complete. The release manager still decides whether to proceed."


def main() -> None:
    parser = argparse.ArgumentParser(description="Preview the release check without Teams or Azure.")
    parser.add_argument("message", nargs="?", default=SAMPLE_SIGNAL)
    args = parser.parse_args()
    chat_id = "19:offline-demo@thread.v2"
    reply = reply_for_message(
        args.message,
        channel_id="msteams",
        conversation_type="groupChat",
        conversation_id=chat_id,
        demo_chat_id=chat_id,
    )
    print(f"OFFLINE SAMPLE - no Teams message sent\nInput: {args.message}")
    print(f"Simulated result: {reply}" if reply is not None else "Simulated result: (no reply)")


if __name__ == "__main__":
    main()
