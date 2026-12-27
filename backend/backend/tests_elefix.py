"""Test dell'integrazione ELEFIX: healthcheck, SPA, anteprime social, email, job."""
import datetime
import json
import shutil
import tempfile
from pathlib import Path
from unittest import mock

from django.core import mail
from django.core.management import call_command
from django.test import RequestFactory, TestCase, override_settings

from api.models import Event, User
from backend import spa
from backend.middleware import ForwardedProtoMiddleware

CLIENT_INDEX = """<!doctype html>
<html lang="it">
<head>
  <meta charset="UTF-8" />
  <meta name="description" content="vecchia" />
  <title>GetInvolved</title>
  <script type="module" crossorigin src="/assets/index-AbCdEf12.js"></script>
</head>
<body><div id="root"></div></body>
</html>"""

ADMIN_INDEX = CLIENT_INDEX.replace("/assets/", "/gestione/assets/")


class SpaTestBase(TestCase):
    @classmethod
    def setUpClass(cls):
        super().setUpClass()
        cls.dist = Path(tempfile.mkdtemp())
        (cls.dist / "gestione").mkdir()
        (cls.dist / "index.html").write_text(CLIENT_INDEX, encoding="utf-8")
        (cls.dist / "gestione" / "index.html").write_text(ADMIN_INDEX, encoding="utf-8")
        cls._override = override_settings(
            FRONTEND_DIST_DIR=cls.dist,
            SITE_URL="https://busthorror.com",
            SITE_NAME="Bus Thorror",
            SITE_DESCRIPTION="La festa di Halloween.",
            SITE_OG_IMAGE="/media/og.jpg",
            WIDGET_SRC="",
            WIDGET_TOKEN="",
        )
        cls._override.enable()

    @classmethod
    def tearDownClass(cls):
        cls._override.disable()
        shutil.rmtree(cls.dist, ignore_errors=True)
        super().tearDownClass()

    def make_event(self, **kwargs):
        organizer = User.objects.create_user(
            username=f"org{User.objects.count()}", email=f"org{User.objects.count()}@example.com",
            password="x",
        )
        defaults = dict(
            title="Halloween 2027", description="<p>Due notti   di festa</p>",
            location="Bologna", date=datetime.date(2027, 10, 30), status="PUBLISHED",
            organizer=organizer,
        )
        defaults.update(kwargs)
        return Event.objects.create(**defaults)


class HealthTests(SpaTestBase):
    def test_health_ok(self):
        for url in ("/api/health", "/api/health/"):
            response = self.client.get(url)
            self.assertEqual(response.status_code, 200)
            self.assertEqual(response.json()["status"], "ok")

    def test_health_fails_in_production_without_build(self):
        with override_settings(IS_PRODUCTION=True, FRONTEND_DIST_DIR=Path(tempfile.gettempdir()) / "niente"):
            self.assertEqual(self.client.get("/api/health").status_code, 503)

    def test_robots(self):
        body = self.client.get("/robots.txt").content.decode()
        self.assertIn("Disallow: /gestione/", body)


class ClientSpaTests(SpaTestBase):
    def test_home_meta(self):
        response = self.client.get("/")
        html = response.content.decode()
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response["Cache-Control"], "no-cache")
        self.assertIn("<title>Bus Thorror</title>", html)
        self.assertIn('content="La festa di Halloween."', html)
        self.assertNotIn("vecchia", html)
        self.assertIn('<meta property="og:url" content="https://busthorror.com/" />', html)
        self.assertIn('<meta property="og:image" content="https://busthorror.com/media/og.jpg" />', html)
        self.assertIn('<link rel="canonical" href="https://busthorror.com/" />', html)
        self.assertEqual(html.count("<title>"), 1)
        self.assertNotIn("data-elefix-token", html)

    def test_any_route_falls_back_to_index(self):
        for url in ("/login", "/profile", "/qualcosa/di/nuovo"):
            response = self.client.get(url)
            self.assertEqual(response.status_code, 200, url)
            self.assertIn('id="root"', response.content.decode())
        self.assertIn('name="robots" content="noindex"', self.client.get("/login").content.decode())

    def test_event_meta(self):
        event = self.make_event(hero_image="events/heroes/hero.jpg")
        html = self.client.get(f"/event/{event.pk}").content.decode()
        self.assertIn("<title>Halloween 2027 · Bus Thorror</title>", html)
        self.assertIn("30 ottobre 2027 · Bologna. Due notti di festa", html)
        self.assertIn("https://busthorror.com/media/events/heroes/hero.jpg", html)
        self.assertIn('content="summary_large_image"', html)

    def test_event_meta_is_escaped(self):
        event = self.make_event(title='<script>alert("x")</script>')
        html = self.client.get(f"/event/{event.pk}").content.decode()
        self.assertNotIn('<script>alert("x")</script>', html)
        self.assertIn("&lt;script&gt;", html)

    def test_draft_event_uses_defaults(self):
        event = self.make_event(status="DRAFT", title="Segreto")
        html = self.client.get(f"/event/{event.pk}").content.decode()
        self.assertNotIn("Segreto", html)
        self.assertIn("<title>Bus Thorror</title>", html)

    def test_games_meta(self):
        for url in ("/giochi/", "/giochi/classifica"):
            html = self.client.get(url).content.decode()
            self.assertIn("<title>Giochi · Bus Thorror</title>", html, url)

    def test_missing_asset_is_404(self):
        self.assertEqual(self.client.get("/assets/manca-12345678.js").status_code, 404)

    def test_game_copy_is_static_and_player_is_spa(self):
        # Copia statica del gioco (client/public/giochi/zucco/<impronta>/): la serve WhiteNoise, con cache lunga.
        # Il player /giochi/zucco è una pagina della SPA; un file del gioco che manca è 404, non l'HTML della SPA.
        from django.conf import settings
        from whitenoise import WhiteNoise

        gioco = self.dist / "giochi" / "zucco" / "0123456789ab"
        (gioco / "src").mkdir(parents=True)
        (gioco / "index.html").write_text("<!doctype html><title>La fuga di Zucco</title>", encoding="utf-8")
        (gioco / "src" / "gioco.js").write_text("export {};", encoding="utf-8")
        wn = WhiteNoise(None, root=str(self.dist), immutable_file_test=settings.WHITENOISE_IMMUTABLE_FILE_TEST)
        pagina = wn.files.get("/giochi/zucco/0123456789ab/index.html")
        self.assertIsNotNone(pagina)
        self.assertIsNotNone(wn.files.get("/giochi/zucco/0123456789ab/src/gioco.js"))
        self.assertIn("immutable", dict(pagina.get_response("GET", {}).headers)["Cache-Control"])
        self.assertFalse(settings.WHITENOISE_IMMUTABLE_FILE_TEST("", "/giochi/zucco/index.html"))
        self.assertFalse(settings.WHITENOISE_IMMUTABLE_FILE_TEST("", "/index.html"))

        html = self.client.get("/giochi/zucco").content.decode()
        self.assertIn('<div id="root"></div>', html)
        self.assertIn("<title>Giochi · Bus Thorror</title>", html)
        self.assertEqual(self.client.get("/giochi/zucco/0123456789ab/src/manca.js").status_code, 404)

    def test_backend_routes_are_not_swallowed(self):
        self.assertEqual(self.client.get("/api/non-esiste/").status_code, 404)
        self.assertEqual(self.client.get("/admin").status_code, 301)
        self.assertEqual(self.client.get("/admin/").status_code, 302)  # login Django admin


class AdminSpaTests(SpaTestBase):
    def test_redirect_to_slash(self):
        response = self.client.get("/gestione")
        self.assertEqual(response.status_code, 302)
        self.assertEqual(response["Location"], "/gestione/")

    def test_admin_routes_serve_admin_index(self):
        for url in ("/gestione/", "/gestione/dashboard", "/gestione/dashboard/eventi/3/edit"):
            html = self.client.get(url).content.decode()
            self.assertIn("/gestione/assets/index-AbCdEf12.js", html, url)
            self.assertIn('name="robots" content="noindex"', html)

    def test_widget_only_with_token(self):
        self.assertNotIn("data-elefix-token", self.client.get("/gestione/").content.decode())
        with override_settings(
            WIDGET_SRC="https://elefix.example/widget.js", WIDGET_TOKEN="tok",
            WIDGET_ENDPOINT="https://elefix.example/api/v1/widget/submit/",
        ):
            html = self.client.get("/gestione/dashboard").content.decode()
            self.assertIn('data-elefix-token="tok"', html)
            self.assertIn('src="https://elefix.example/widget.js"', html)
            # mai sul sito pubblico
            self.assertNotIn("data-elefix-token", self.client.get("/").content.decode())


class ForwardedProtoTests(TestCase):
    def test_request_becomes_secure(self):
        request = RequestFactory().get("/", HTTP_X_FORWARDED_PROTO="http")
        seen = {}

        def view(req):
            seen["secure"] = req.is_secure()
            return None

        ForwardedProtoMiddleware(view)(request)
        self.assertTrue(seen["secure"])


class RealClientIpTests(TestCase):
    """Catena ELEFIX: Cloudflare → cloudflared → Caddy (172.x) → gunicorn."""

    def _seen_ip(self, **meta):
        from backend.middleware import RealClientIpMiddleware

        request = RequestFactory().get("/", **meta)
        seen = {}

        def view(req):
            from rest_framework.request import Request
            from giochi.views import ip_di

            seen["remote"] = req.META["REMOTE_ADDR"]
            seen["drf"] = ip_di(Request(req))
            return None

        RealClientIpMiddleware(view)(request)
        return seen

    def test_cloudflare_ip_from_trusted_proxy(self):
        seen = self._seen_ip(REMOTE_ADDR="172.18.0.5", HTTP_X_FORWARDED_FOR="172.18.0.1",
                             HTTP_CF_CONNECTING_IP="203.0.113.7")
        self.assertEqual(seen, {"remote": "203.0.113.7", "drf": "203.0.113.7"})

    def test_untrusted_peer_cannot_spoof(self):
        seen = self._seen_ip(REMOTE_ADDR="198.51.100.9", HTTP_X_FORWARDED_FOR="1.2.3.4",
                             HTTP_CF_CONNECTING_IP="203.0.113.7")
        # né l'intestazione di Cloudflare né X-Forwarded-For del client
        self.assertEqual(seen, {"remote": "198.51.100.9", "drf": "198.51.100.9"})

    def test_invalid_header_ignored(self):
        seen = self._seen_ip(REMOTE_ADDR="172.18.0.5", HTTP_CF_CONNECTING_IP="non-un-ip")
        self.assertEqual(seen["drf"], "172.18.0.5")

    @override_settings(REAL_IP_HEADER="")
    def test_can_be_turned_off(self):
        seen = self._seen_ip(REMOTE_ADDR="172.18.0.5", HTTP_CF_CONNECTING_IP="203.0.113.7")
        self.assertEqual(seen["remote"], "172.18.0.5")

    def test_middleware_is_first(self):
        from django.conf import settings

        self.assertEqual(settings.MIDDLEWARE[0], "backend.middleware.RealClientIpMiddleware")


@override_settings(
    EMAIL_BACKEND="backend.elefix_email.ElefixEmailBackend",
    ELEFIX_BASE_URL="http://web:8000",
    ELEFIX_INSTANCE_SLUG="busthorror",
    ELEFIX_INSTANCE_AUTH_TOKEN="segreto",
)
class ElefixEmailTests(TestCase):
    def test_send_through_broker(self):
        response = mock.Mock(status_code=200, content=b"{}")
        response.json.return_value = {"message_id": "m1", "status": "sent"}
        with mock.patch("backend.elefix_email.requests.post", return_value=response) as post:
            msg = mail.EmailMultiAlternatives(
                "Il tuo biglietto", "testo", "Bus Thorror <noreply@example.com>", ["a@example.com"],
            )
            msg.attach_alternative("<p>html</p>", "text/html")
            msg.attach("biglietto.pdf", b"%PDF", "application/pdf")
            self.assertEqual(msg.send(), 1)
        url = post.call_args.args[0]
        kwargs = post.call_args.kwargs
        self.assertEqual(url, "http://web:8000/api/v1/mailer/instances/busthorror/send/")
        self.assertEqual(kwargs["headers"]["X-Elefix-Auth-Token"], "segreto")
        payload = kwargs["json"]
        self.assertEqual(payload["category"], "account")
        self.assertEqual(payload["from_name"], "Bus Thorror")
        self.assertEqual(payload["html"], "<p>html</p>")
        self.assertEqual(payload["attachments"][0]["content_base64"], "JVBERg==")
        json.dumps(payload)  # serializzabile

    def test_broker_error_raises(self):
        response = mock.Mock(status_code=403, content=b"{}")
        response.json.return_value = {"code": "addon_required"}
        with mock.patch("backend.elefix_email.requests.post", return_value=response):
            msg = mail.EmailMessage("x", "y", "a@example.com", ["b@example.com"],
                                    headers={"X-Elefix-Email-Category": "notification"})
            from backend.elefix_email import ElefixEmailError
            with self.assertRaises(ElefixEmailError) as ctx:
                msg.send()
            self.assertEqual(ctx.exception.code, "addon_required")


class SchedulerTests(SpaTestBase):
    def test_run_scheduler_once(self):
        past = self.make_event(date=datetime.date(2020, 1, 1))
        future = self.make_event(date=datetime.date(2099, 1, 1))
        call_command("run_scheduler", "--once")
        past.refresh_from_db()
        future.refresh_from_db()
        self.assertEqual(past.status, "CONCLUDED")
        self.assertEqual(future.status, "PUBLISHED")

    def test_conclude_uses_italian_date(self):
        from api.jobs import conclude_past_events

        party = self.make_event(date=datetime.date(2027, 10, 31))
        # 31/10 23:30 UTC = 1/11 00:30 a Roma (ora solare, UTC+1): la festa è passata.
        late = datetime.datetime(2027, 10, 31, 23, 30, tzinfo=datetime.timezone.utc)
        # 31/10 22:30 UTC = 31/10 23:30 a Roma: è ancora il giorno della festa.
        early = datetime.datetime(2027, 10, 31, 22, 30, tzinfo=datetime.timezone.utc)
        with mock.patch("django.utils.timezone.now", return_value=early):
            conclude_past_events()
        party.refresh_from_db()
        self.assertEqual(party.status, "PUBLISHED")
        with mock.patch("django.utils.timezone.now", return_value=late):
            conclude_past_events()
        party.refresh_from_db()
        self.assertEqual(party.status, "CONCLUDED")

    @staticmethod
    def _job_ids():
        from apscheduler.schedulers.blocking import BlockingScheduler
        from api.scheduler import register_jobs

        target = BlockingScheduler()
        register_jobs(target)
        return sorted(job.id for job in target.get_jobs())

    def test_register_jobs_includes_ticketing(self):
        # Le altre app aggiungono i loro job (es. comunicazione): qui contano quelli della biglietteria.
        self.assertLessEqual(
            {"biglietteria_maintenance", "biglietteria_send_outbox", "conclude_past_events"},
            set(self._job_ids()),
        )

    @override_settings(BIGLIETTERIA_SCHEDULER_ENABLED=False)
    def test_ticketing_jobs_can_be_turned_off(self):
        ids = self._job_ids()
        self.assertIn("conclude_past_events", ids)
        self.assertFalse([i for i in ids if i.startswith("biglietteria_")])

    def test_run_scheduler_once_runs_ticketing_jobs(self):
        with mock.patch("biglietteria.jobs.outbox.process_outbox", return_value=0) as outbox, \
                mock.patch("biglietteria.jobs.services.expire_stale_orders", return_value=0) as expire:
            call_command("run_scheduler", "--once")
        outbox.assert_called_once()
        expire.assert_called_once()

    def test_no_scheduler_started_by_app_ready(self):
        # SCHEDULER_IN_PROCESS è spento: nessun processo web avvia i job.
        from api import scheduler

        self.assertFalse(scheduler.scheduler.running)


class MetaHelpersTests(TestCase):
    def test_inject_head_keeps_scripts(self):
        html = spa.inject_head(CLIENT_INDEX, head_start="<title>X</title>", head_end="<script>w</script>")
        self.assertIn("<title>X</title>", html)
        self.assertIn("/assets/index-AbCdEf12.js", html)
        self.assertIn("<script>w</script>\n</head>", html)


class ProductionSettingsTests(TestCase):
    """settings.py letto da zero con l'env di un'istanza ELEFIX."""

    @staticmethod
    def _load(extra_env):
        import os
        import subprocess
        import sys

        env = {k: v for k, v in os.environ.items()
               if not k.startswith(("DJANGO_", "CACHE_", "DB_"))}
        env.update({"DJANGO_ENV": "prod", "SECRET_KEY": "x" * 50, "DEBUG": "0", "DB_NAME": "x",
                    "DB_USER": "x", "DB_PASSWORD": "x", "DB_HOST": "inst_x_db"}, **extra_env)
        code = (
            "import json, django; from django.conf import settings; "
            "print(json.dumps([settings.CACHES['default']['BACKEND'], "
            "settings.REST_FRAMEWORK['NUM_PROXIES'], settings.MIDDLEWARE[0]]))"
        )
        env["DJANGO_SETTINGS_MODULE"] = "backend.settings"
        return subprocess.run([sys.executable, "-c", code], env=env, capture_output=True, text=True,
                              cwd=str(Path(__file__).resolve().parent.parent))

    def test_redis_cache_in_production(self):
        result = self._load({"CACHE_URL": "redis://inst_x_redis:6379/0"})
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(json.loads(result.stdout), [
            "django.core.cache.backends.redis.RedisCache", 0, "backend.middleware.RealClientIpMiddleware",
        ])

    def test_production_without_cache_url_refuses_to_start(self):
        result = self._load({"CACHE_URL": ""})
        self.assertNotEqual(result.returncode, 0)
        self.assertIn("CACHE_URL", result.stderr)
