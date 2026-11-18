ROUTES = {
    "billing": "Charges, invoices, refunds, and subscription payments.",
    "technical": "Product errors, outages, and integration failures.",
    "account": "Sign-in, passwords, permissions, and account access.",
    "general": "How-to or other requests not covered by the specialist queues.",
}
QUESTION_NAME = "queue"
QUESTION = "Which support queue should handle the primary issue described in this ticket?"

EXAMPLES = {
    "billing": {
        "label": "Duplicate charge",
        "text": "My card was charged $49 twice for the same renewal. Could you refund the duplicate charge?",
        "expected": "billing",
    },
    "technical": {
        "label": "Report export fails",
        "text": "I can open my reports, but clicking Export crashes the app. It happens with every report.",
        "expected": "technical",
    },
    "account": {
        "label": "Locked out",
        "text": "My password reset worked, but I no longer have the phone that receives my sign-in code.",
        "expected": "account",
    },
    "general": {
        "label": "Finding a guide",
        "text": "Where can I find the beginner's guide to creating my first dashboard?",
        "expected": "general",
    },
    "invoice_address": {
        "label": "Incorrect invoice address",
        "text": "The company address is wrong on invoice INV-108. Can you correct the address and reissue the invoice?",
        "expected": "billing",
    },
    "webhook_failure": {
        "label": "Webhooks return errors",
        "text": "Webhook delivery started failing with HTTP 500 for every event. Can you check why delivery fails?",
        "expected": "technical",
    },
    "workspace_permissions": {
        "label": "Request editor access",
        "text": "I can sign in and view our workspace, but I need editor permissions to update it. Can you grant me access?",
        "expected": "account",
    },
    "dashboard_filters": {
        "label": "How to save filters",
        "text": "How do I save a set of dashboard filters so I can reuse it later?",
        "expected": "general",
    },
    "canceled_renewal": {
        "label": "Charged after cancellation",
        "text": "I canceled my renewal last month, but this month's subscription payment was still taken. Please refund it.",
        "expected": "billing",
    },
    "sync_failure": {
        "label": "Data sync hangs",
        "text": "The weekly data sync has been stuck at 20% for three hours. Restarting it leaves it stuck at the same point.",
        "expected": "technical",
    },
}

# Hand-authored distributions illustrating the UI, never measurements.
PREVIEW = {
    "billing": ((.97, .01, .01, .01), (.94, .02, .02, .02)),
    "technical": ((.01, .96, .01, .02), (.01, .95, .02, .02)),
    "account": ((.01, .02, .96, .01), (.01, .06, .91, .02)),
    "general": ((.01, .06, .02, .91), (.01, .04, .02, .93)),
    "invoice_address": ((.97, .01, .01, .01), (.93, .01, .02, .04)),
    "webhook_failure": ((.01, .97, .01, .01), (.01, .98, .005, .005)),
    "workspace_permissions": ((.01, .01, .97, .01), (.01, .03, .94, .02)),
    "dashboard_filters": ((.01, .03, .01, .95), (.01, .05, .02, .92)),
    "canceled_renewal": ((.98, .005, .005, .01), (.96, .01, .02, .01)),
    "sync_failure": ((.01, .97, .01, .01), (.01, .95, .02, .02)),
}


def preview_results(example_id: str) -> dict:
    results = {}
    for model, values in zip(("decision", "luna"), PREVIEW[example_id]):
        probabilities = dict(zip(ROUTES, values))
        results[model] = {
            "choice": max(probabilities, key=probabilities.__getitem__),
            "probabilities": probabilities,
            "latency_ms": None,
            "usage": None,
        }
    return results
