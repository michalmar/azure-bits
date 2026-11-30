import os

from azure.ai.agentserver.activity import ActivityAgentServerHost

from release_check import reply_for_message


def main() -> None:
    demo_chat_id = os.environ.get("DEMO_TEAMS_CHAT_ID", "").strip()
    if not demo_chat_id:
        raise RuntimeError("Set DEMO_TEAMS_CHAT_ID to the private demo group's Teams chat ID.")

    host = ActivityAgentServerHost(digital_worker=True)

    @host.agent_app.activity("message")
    async def on_message(context, _state):
        activity = context.activity
        conversation = activity.conversation
        if conversation is None:
            return
        reply = reply_for_message(
            activity.text,
            channel_id=activity.channel_id,
            conversation_type=conversation.conversation_type,
            conversation_id=conversation.id,
            demo_chat_id=demo_chat_id,
        )
        if reply is not None:
            await context.send_activity(reply)

    host.run()


if __name__ == "__main__":
    main()
