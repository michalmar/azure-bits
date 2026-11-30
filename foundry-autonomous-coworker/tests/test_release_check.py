import unittest

from release_check import SAMPLE_SIGNAL, reply_for_message


class ReleaseCheckTests(unittest.TestCase):
    def reply(self, text, **overrides):
        return reply_for_message(
            text,
            **{
                "channel_id": "msteams",
                "conversation_type": "groupChat",
                "conversation_id": "demo-group",
                "demo_chat_id": "demo-group",
                **overrides,
            },
        )

    def test_release_signal_flags_pending_sign_off(self):
        self.assertIn("still pending: Security sign-off", self.reply(SAMPLE_SIGNAL))

    def test_teams_message_reference_still_matches_the_allowed_chat(self):
        reply = self.reply(
            SAMPLE_SIGNAL, conversation_id="demo-group;messageid=42", conversation_type=None
        )
        self.assertIn("still pending: Security sign-off", reply)

    def test_no_blocker_does_not_authorize_release(self):
        reply = self.reply("Release signal: QA=done; Security=done")
        self.assertIn("Both checks reported complete", reply)
        self.assertIn("release manager still decides", reply)

    def test_unrelated_chat_and_messages_do_not_receive_replies(self):
        for overrides in (
            {"channel_id": "emulator"},
            {"conversation_type": "personal"},
            {"conversation_id": "other-group"},
            {"demo_chat_id": "", "conversation_id": ""},
        ):
            with self.subTest(overrides=overrides):
                self.assertIsNone(self.reply(SAMPLE_SIGNAL, **overrides))
        self.assertIsNone(self.reply("Any news about the release?"))

    def test_incomplete_or_extra_fields_never_clear_a_hold(self):
        for signal in (
            "Release signal: QA=done",
            "Release signal: QA=done; Security=done; Approval=yes",
        ):
            with self.subTest(signal=signal):
                self.assertTrue(self.reply(signal).startswith("Release signal not processed."))
