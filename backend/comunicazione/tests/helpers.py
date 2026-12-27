import hashlib
import hmac
import json
from unittest import mock

from django.core.cache import cache

from biglietteria.tests.helpers import BASE_SETTINGS, ELEFIX_TOKEN

ELEFIX = "http://web:8000"
SLUG = "bh"

# Nessun add-on: come un'istanza appena creata.
SPENTO = dict(
    BASE_SETTINGS,
    ELEFIX_BASE_URL=ELEFIX, ELEFIX_PUBLIC_BASE_URL="https://elefix.example.test",
    ELEFIX_INSTANCE_SLUG=SLUG, ELEFIX_INSTANCE_AUTH_TOKEN=ELEFIX_TOKEN,
    WHATSAPP_ENABLED=False, WHATSAPP_STATUS="locked", WHATSAPP_FROM_NUMBER="",
    WHATSAPP_SUBSCRIBE_URL="https://elefix.example.test/client/billing",
    ELEFIX_PUSH_ENABLED=False, ELEFIX_PUSH_STATUS="locked", ELEFIX_PUSH_SEND_URL="",
    ELEFIX_PUSH_REGISTER_URL="", ANDROID_APP_ID="", ANDROID_APP_APK_URL="", ANDROID_APP_APK_VERSION="",
    ELEFIX_DESKTOP_ENABLED=False, ELEFIX_DESKTOP_STATUS="locked", DESKTOP_APP_ID="",
    EMAIL_NOTIFICATIONS_ENABLED=False,
    SOCIAL_LOGIN_ENABLED=False, SOCIAL_LOGIN_BASE_URL="",
    STAGING_EMAIL_ALLOWLIST=[],
)
WHATSAPP_ON = dict(WHATSAPP_ENABLED=True, WHATSAPP_STATUS="active", WHATSAPP_FROM_NUMBER="+390211234567")
PUSH_ON = dict(ELEFIX_PUSH_ENABLED=True, ELEFIX_PUSH_STATUS="active",
               ELEFIX_PUSH_SEND_URL=f"{ELEFIX}/api/v1/push/instances/{SLUG}/send/",
               ELEFIX_PUSH_REGISTER_URL=f"https://elefix.example.test/api/v1/push/instances/{SLUG}/devices/",
               ANDROID_APP_ID="it.elefix.getinvolved.bh")


def risposta(status, body=None):
    r = mock.Mock(status_code=status, content=b"x")
    r.json.return_value = body if body is not None else {}
    return r


def firma(body, token=ELEFIX_TOKEN):
    return "sha256=" + hmac.new(token.encode(), body, hashlib.sha256).hexdigest()


def inbound(client, payload, token=ELEFIX_TOKEN, signature=None):
    raw = json.dumps(payload).encode()
    return client.post("/api/v1/chat/whatsapp/inbound/", raw, content_type="application/json",
                       HTTP_X_ELEFIX_AUTH_TOKEN=token, HTTP_X_ELEFIX_SIGNATURE=signature or firma(raw, token))


def pulisci_cache():
    cache.clear()
