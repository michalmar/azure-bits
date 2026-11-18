import os
import re
from dataclasses import dataclass
from urllib.parse import urlsplit


AZURE_HOST = re.compile(r"[a-z0-9][a-z0-9-]*\.(?:services\.ai|openai|cognitiveservices)\.azure\.com")


def resource_root(url: str, setting: str, *, project: bool = False) -> str:
    parsed = urlsplit(url.strip())
    valid_path = (
        re.fullmatch(r"/api/projects/[^/]+/?", parsed.path)
        if project
        else parsed.path in ("", "/")
    )
    if (
        parsed.scheme != "https"
        or not AZURE_HOST.fullmatch(parsed.netloc)
        or parsed.query
        or parsed.fragment
        or not valid_path
    ):
        expected = "a Foundry project URL" if project else "an Azure resource root (no API path)"
        raise ValueError(f"{setting} must be {expected} using HTTPS.")
    return f"https://{parsed.netloc}"


@dataclass(frozen=True)
class Settings:
    mode: str = "preview"
    decision_endpoint: str = ""
    luna_endpoint: str = ""
    decision_deployment: str = "Decision-1.1"
    luna_deployment: str = "gpt-6-luna"
    identity_client_id: str | None = None

    @classmethod
    def from_env(cls) -> "Settings":
        mode = os.getenv("DECISION_DEMO_MODE", "preview").strip().lower()
        if mode == "preview":
            return cls()
        if mode != "live":
            raise ValueError("DECISION_DEMO_MODE must be preview or live.")

        project = os.getenv("FOUNDRY_PROJECT_URL", "").strip()
        decision = os.getenv("DECISION_ENDPOINT", "").strip()
        luna = os.getenv("LUNA_ENDPOINT", "").strip()
        default = ""
        if not (decision and luna):
            if not project:
                raise ValueError("Set FOUNDRY_PROJECT_URL or both DECISION_ENDPOINT and LUNA_ENDPOINT.")
            root = resource_root(project, "FOUNDRY_PROJECT_URL", project=True)
            default = urlsplit(root).netloc.split(".", 1)[0]
        return cls(
            mode=mode,
            decision_endpoint=resource_root(
                decision or f"https://{default}.services.ai.azure.com", "DECISION_ENDPOINT"
            ),
            luna_endpoint=resource_root(
                luna or f"https://{default}.openai.azure.com", "LUNA_ENDPOINT"
            ),
            decision_deployment=os.getenv("DECISION_DEPLOYMENT", "").strip() or cls.decision_deployment,
            luna_deployment=os.getenv("LUNA_DEPLOYMENT", "").strip() or cls.luna_deployment,
            identity_client_id=os.getenv("AZURE_CLIENT_ID") or None,
        )
