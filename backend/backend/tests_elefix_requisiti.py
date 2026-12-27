"""Requisiti di ELEFIX per i prodotti a catalogo (docs/ELEFIX_AUDIT.md,
"Requisiti dei prodotti ELEFIX").

ELEFIX non ha un validatore del manifest: questi test ne fanno le veci,
leggendo ``elefix.yaml``, ``CHANGELOG.md``, ``Dockerfile`` ed entrypoint come
li legge ELEFIX (``apps/catalog/tasks.py``, ``apps/instances/tasks.py``,
``apps/catalog/github.py`` del repo ELEFIX) e controllando la checklist di
pubblicazione della guida (§15).
"""
import json
import logging
import os
import re
import subprocess
import sys
from pathlib import Path

from django.test import SimpleTestCase, override_settings

from backend import spa

REPO = Path(__file__).resolve().parents[2]
BACKEND = REPO / "backend"

try:  # PyYAML non è fra le dipendenze del container: serve solo a questi test.
    import yaml
except ImportError:  # pragma: no cover
    yaml = None

SEMVER = re.compile(r"^v\d+\.\d+\.\d+$")


def _read(name):
    return (REPO / name).read_text(encoding="utf-8")


class ManifestTests(SimpleTestCase):
    """``elefix.yaml`` come lo legge ELEFIX al sync e al provisioning (guida §2, §3)."""

    def setUp(self):
        if yaml is None:
            self.skipTest("PyYAML non installato: pip install pyyaml")
        self.manifest = yaml.safe_load(_read("elefix.yaml"))

    def test_header_and_product(self):
        m = self.manifest
        self.assertEqual(m["apiVersion"], "elefix.v1")
        self.assertEqual(m["kind"], "Product")
        self.assertRegex(m["product"]["slug"], r"^[a-z0-9]+(?:-[a-z0-9]+)*$")
        for key in ("name", "tagline", "description", "category", "homepage"):
            self.assertTrue(str(m["product"].get(key, "")).strip(), key)
        # ELEFIX appende :vX.Y.Z: il repository va senza tag.
        self.assertNotIn(":", m["image"]["repository"].split("/")[-1])

    def test_port_matches_dockerfile_and_entrypoint(self):
        port = int(self.manifest["services"]["app"]["port"])
        dockerfile = _read("Dockerfile")
        self.assertIn(f"EXPOSE {port}", dockerfile)
        self.assertIn(f"PORT={port}", dockerfile)
        self.assertIn(f"http://localhost:{port}/api/health", dockerfile)

    def test_media_path_is_media_root(self):
        media_path = self.manifest["services"]["app"]["media_path"]
        self.assertIn(f"MEDIA_ROOT={media_path}", _read("Dockerfile"))

    def test_healthcheck_path(self):
        path = self.manifest["services"]["app"]["healthcheck"]["path"]
        self.assertEqual(path, "/api/health")
        healthcheck = _read("Dockerfile").split("HEALTHCHECK", 1)[1].split("\n\n", 1)[0]
        self.assertIn(f"{path} >/dev/null", healthcheck)

    def test_resources(self):
        self.assertEqual(self.manifest["resources"]["database"]["engine"], "postgres")
        self.assertEqual(self.manifest["resources"]["cache"]["engine"], "redis")

    def test_hooks(self):
        hooks = self.manifest["hooks"]
        # Stessa regola di _manifest_hook: stringa = comando, "" o null = salta.
        self.assertEqual(hooks["migrate"], "python manage.py migrate --noinput")
        self.assertEqual(hooks["anonymize"], "python manage.py elefix_anonymize")
        self.assertIn("issue_magic_link", hooks)
        for name, cmd in hooks.items():
            self.assertTrue(cmd is None or isinstance(cmd, str), name)
            if cmd and cmd.startswith("python manage.py "):
                command = cmd.split()[2]
                self.assertTrue(_command_exists(command), f"hooks.{name}: comando {command} inesistente")

    def test_env_entries_canonical(self):
        names = []
        for entry in self.manifest["env"]:
            self.assertIsInstance(entry, dict)
            self.assertRegex(entry["name"], r"^[A-Z][A-Z0-9_]*$")
            self.assertTrue(entry.get("description"), entry["name"])
            self.assertIn(entry.get("required", False), (True, False))
            if "default" in entry:
                self.assertIsInstance(entry["default"], str, f"{entry['name']}: default va tra virgolette")
            names.append(entry["name"])
        self.assertEqual(len(names), len(set(names)), "variabile dichiarata due volte")

    def test_declared_env_is_documented(self):
        # Checklist §15, Documentazione: le env extra del manifest sono documentate.
        docs = "".join(_read(p) for p in ("docs/ELEFIX.md", "docs/API_BIGLIETTERIA.md", ".env.example"))
        missing = [e["name"] for e in self.manifest["env"] if e["name"] not in docs]
        self.assertEqual(missing, [], "variabili di elefix.yaml senza documentazione")

    def test_widget_enabled(self):
        # Guida §2 e §6: obbligatorio per ogni prodotto a catalogo.
        self.assertIs(self.manifest["elefix_widget"]["enabled"], True)

    def test_capabilities_are_strings(self):
        caps = self.manifest["capabilities"]
        self.assertTrue(all(isinstance(c, str) and c for c in caps))
        # push / desktop / social_login abilitano add-on o broker: si dichiarano
        # solo quando il codice c'è (guida §26.8, §29, §31). ELEFIX controlla il
        # manifest, non il repo: senza guscio "Build APK" finisce in 502.
        gusci = {
            "push": ("mobile/package.json", "mobile/scripts/prepare-android.mjs", ".github/workflows/mobile-android.yml"),
            "desktop": ("desktop/package.json", "desktop/src-tauri/tauri.conf.json", "desktop/src-tauri/icons/icon.ico",
                        ".github/workflows/desktop-windows.yml"),
            "social_login": ("backend/accesso_social/views.py",),
        }
        for cap, files in gusci.items():
            if cap in caps:
                for f in files:
                    self.assertTrue((REPO / f).is_file(), f"capability {cap} senza {f}")
        if "social_login" in caps:
            self.assertIn(self.manifest.get("social_login_policy", "match"), ("match", "jit"))


def _workflow(nome):
    """Il workflow del guscio: in .github/workflows/ (dove lo cerca ELEFIX) o, finché la
    capability non è dichiarata, parcheggiato in ci/github-workflows/."""
    attivo = f".github/workflows/{nome}"
    return attivo if (REPO / attivo).is_file() else f"ci/github-workflows/{nome}"


def _codice(name):
    """Il sorgente TS senza le righe di commento (i commenti citano apposta ciò che è vietato)."""
    righe = _read(name).splitlines()
    return "\n".join(r for r in righe if not r.lstrip().startswith(("//", "*", "/*", "{/*")))


class GusciTests(SimpleTestCase):
    """Checklist §15 "App Android" e "App desktop Windows": le trappole che non danno errori."""

    def test_android(self):
        pkg = json.loads(_read("mobile/package.json"))
        self.assertIn("typescript", pkg.get("devDependencies", {}))  # §26.6: senza, cap add android muore
        self.assertIn("@capacitor/app", pkg.get("dependencies", {}))  # §29.12: rientro del login Google
        cap = _read("mobile/capacitor.config.ts")
        self.assertIn("ElefixApp/", cap)  # gate versione (§26.12)
        self.assertIn("launchAutoHide: false", cap)  # splash (§26.8)
        prep = _read("mobile/scripts/prepare-android.mjs")
        self.assertIn('android:scheme="${applicationId}"', prep)  # intent-filter del rientro (§29.12)
        self.assertNotIn("--iconBackgroundColor", _read(_workflow("mobile-android.yml")))
        self.assertNotRegex(_codice("shared/src/elefixApp/GuscioGate.tsx"), r"window\.open\([^)]*_system")

    def test_workflow_dei_gusci_presenti(self):
        for nome in ("mobile-android.yml", "desktop-windows.yml"):
            self.assertTrue((REPO / _workflow(nome)).is_file(), nome)

    def test_desktop(self):
        prep = _read("desktop/scripts/prepare-windows.mjs")
        self.assertIn("mainBinaryName", prep)
        self.assertIn("createUpdaterArtifacts = true", prep)
        build = _read("desktop/src-tauri/build.rs")
        remote = _read("desktop/src-tauri/capabilities/remote.json")
        for comando in ("elefix_notify", "elefix_save_file", "elefix_autostart_is_enabled"):
            self.assertIn(comando, build)
            self.assertIn("allow-" + comando.replace("_", "-"), remote)
        self.assertIn("rerun-if-env-changed=UPDATER_PUBLIC_KEY", build)
        main = _read("desktop/src-tauri/src/main.rs")
        self.assertIn(".check()", main)  # l'updater va chiamato, non solo configurato (§31.5)

    def test_dal_browser_solo_l_indirizzo_pubblico(self):
        # Regola zero §26.0: il web non conosce ELEFIX_BASE_URL.
        for f in ("shared/src/elefixApp/config.ts", "shared/src/elefixApp/GuscioGate.tsx", "client/src/auth/google.ts"):
            self.assertNotIn("ELEFIX_BASE_URL", _codice(f))


def _command_exists(name):
    from django.core.management import get_commands

    return name in get_commands()


class ChangelogTests(SimpleTestCase):
    """``CHANGELOG.md``: ELEFIX estrae ``## [vX.Y.Z]`` fino al ``## [`` successivo (guida §14.5)."""

    def setUp(self):
        self.text = _read("CHANGELOG.md")
        self.headings = re.findall(r"(?m)^## \[([^\]]+)\](.*)$", self.text)

    def test_headings(self):
        self.assertTrue(self.headings)
        for version, rest in self.headings:
            if version == "Non rilasciato":
                continue
            self.assertRegex(version, SEMVER)
            self.assertRegex(rest, r"^ - \d{4}-\d{2}-\d{2}$", version)
        versions = [v for v, _ in self.headings if v != "Non rilasciato"]
        self.assertEqual(len(versions), len(set(versions)))

    def test_every_section_has_riepilogo(self):
        for version, _ in self.headings:
            section = _changelog_section(self.text, version)
            self.assertIn("\n### Riepilogo\n", section, version)

    def test_every_tag_has_a_section(self):
        try:
            tags = subprocess.run(["git", "tag", "--list", "v*"], cwd=REPO, capture_output=True,
                                  text=True, check=True).stdout.split()
        except (OSError, subprocess.CalledProcessError):
            self.skipTest("git non disponibile")
        for tag in filter(SEMVER.match, tags):
            self.assertTrue(_changelog_section(self.text, tag), f"tag {tag} senza sezione nel CHANGELOG")


def _changelog_section(markdown, version):
    """Stessa regex di ``extract_changelog_section`` di ELEFIX."""
    pattern = re.compile(r"(?ms)^(## \[" + re.escape(version) + r"\][^\n]*\n.*?)(?=^## \[|\Z)")
    m = pattern.search(markdown)
    return m.group(1).strip() if m else ""


class ContainerTests(SimpleTestCase):
    """Dockerfile ed entrypoint (guida §3, §3.1, §3.3, checklist §15 "Repo")."""

    def setUp(self):
        self.dockerfile = _read("Dockerfile")
        self.entrypoint = _read("docker-entrypoint.sh")

    def test_healthcheck_declared(self):
        self.assertRegex(self.dockerfile, r"(?m)^HEALTHCHECK ")

    def test_final_workdir_has_manage_py(self):
        workdirs = re.findall(r"(?m)^WORKDIR (\S+)", self.dockerfile.split("AS runtime", 1)[1])
        self.assertEqual(workdirs[-1], "/app/backend")
        self.assertIn("COPY --chown=app:app backend/ /app/backend/", self.dockerfile)
        self.assertTrue((BACKEND / "manage.py").is_file())

    def test_app_version_at_the_end(self):
        runtime = self.dockerfile.split("AS runtime", 1)[1]
        after = runtime.split("ARG APP_VERSION", 1)[1]
        self.assertNotRegex(after, r"(?m)^(RUN|COPY) ", "APP_VERSION va dopo l'ultimo RUN/COPY (§3.3)")

    def test_no_chown_recursive_and_pip_cache(self):
        code = "\n".join(l for l in self.dockerfile.splitlines() if not l.lstrip().startswith("#"))
        self.assertNotIn("chown -R", code)
        self.assertNotIn("PIP_NO_CACHE_DIR", code)
        self.assertTrue(self.dockerfile.startswith("# syntax=docker/dockerfile:1.6"))

    def test_entrypoint_dos2unix_and_exec_args(self):
        self.assertIn("dos2unix /usr/local/bin/app-entry", self.dockerfile)
        self.assertRegex(self.entrypoint, r'if \[ "\$#" -gt 0 \]; then\s+exec "\$@"')
        # Le migrazioni le fa ELEFIX (hook migrate), non l'entrypoint.
        self.assertNotIn("manage.py migrate", self.entrypoint)

    def test_env_elefix_ignored(self):
        # Checklist §15 Documentazione e §33.3: .env.*.local non basta.
        ignored = subprocess.run(["git", "check-ignore", "-q", ".env.elefix"], cwd=REPO)
        self.assertEqual(ignored.returncode, 0, ".env.elefix deve essere nel .gitignore")

    def test_dev_compose(self):
        # Guida §33.5: compose di sviluppo per l'istanza locale.
        compose = _read("docker-compose.dev.yml")
        self.assertIn("${PORT}", compose)
        self.assertIn("${BACKEND_PORT}", compose)
        self.assertIn("path: .env.elefix", compose)
        self.assertIn("required: false", compose)
        self.assertIn("BACKEND_INTERNAL_URL: http://backend:8000", compose)
        self.assertTrue((BACKEND / "Dockerfile.dev").is_file())


class ProductionSettingsTests(SimpleTestCase):
    """settings.py letto da zero con l'env di un'istanza ELEFIX (contratto runtime, layer 1)."""

    BASE = {
        "DJANGO_ENV": "prod", "SECRET_KEY": "x" * 50, "DEBUG": "0",
        "CACHE_URL": "redis://inst_x_redis:6379/0",
        "DB_NAME": "x", "DB_USER": "x", "DB_PASSWORD": "x", "DB_HOST": "inst_x_db", "DB_PORT": "5432",
    }

    def _load(self, extra_env, expr):
        env = {k: v for k, v in os.environ.items()
               if not k.startswith(("DJANGO_", "CACHE_", "DB_", "SITE_", "ELEFIX_", "DEFAULT_FROM"))}
        env.update(self.BASE)
        env.update(extra_env)
        env = {k: v for k, v in env.items() if v is not None}
        env["DJANGO_SETTINGS_MODULE"] = "backend.settings"
        code = f"import json, django; from django.conf import settings as s; print(json.dumps({expr}))"
        return subprocess.run([sys.executable, "-c", code], env=env, capture_output=True, text=True,
                              cwd=str(BACKEND))

    def test_contract_is_read(self):
        result = self._load(
            {"ALLOWED_HOSTS": "x.getinvolvd.com,localhost,127.0.0.1", "SITE_URL": "https://x.getinvolvd.com"},
            "[s.DATABASES['default']['ENGINE'], s.DATABASES['default']['HOST'], s.ALLOWED_HOSTS, "
            "s.DEBUG, s.SESSION_COOKIE_SECURE, s.CSRF_COOKIE_SECURE, s.SESSION_COOKIE_DOMAIN]",
        )
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(json.loads(result.stdout), [
            "django.db.backends.postgresql", "inst_x_db", ["x.getinvolvd.com", "localhost", "127.0.0.1"],
            False, True, True, None,
        ])

    def test_production_without_database_refuses_to_start(self):
        result = self._load({"DB_NAME": None}, "s.DATABASES")
        self.assertNotEqual(result.returncode, 0)
        self.assertIn("DB_NAME", result.stderr)

    def test_sender_is_the_site_brand_not_elefix(self):
        # Guida §22.9: from_name = brand del sito, mai "ELEFIX".
        result = self._load({
            "ELEFIX_EMAIL_FROM_DEFAULT": "ELEFIX <no-reply@service.getinvolvd.com>",
            "ELEFIX_INSTANCE_DISPLAY_NAME": "Bus Thorror",
        }, "s.DEFAULT_FROM_EMAIL")
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(json.loads(result.stdout), '"Bus Thorror" <no-reply@service.getinvolvd.com>')

    def test_sender_name_with_accents_reaches_the_broker_as_is(self):
        from backend.elefix_email import build_payload
        from django.core.mail import EmailMessage

        result = self._load({
            "ELEFIX_EMAIL_FROM_DEFAULT": "ELEFIX <no-reply@service.getinvolvd.com>",
            "SITE_NAME": 'Festa "Città"',
        }, "s.DEFAULT_FROM_EMAIL")
        self.assertEqual(result.returncode, 0, result.stderr)
        sender = json.loads(result.stdout)
        payload = build_payload(EmailMessage("s", "b", sender, ["a@example.test"]))
        self.assertEqual(payload["from_name"], "Festa 'Città'")

    def test_explicit_default_from_email_wins(self):
        result = self._load({"DEFAULT_FROM_EMAIL": "Biglietti <b@busthorror.com>",
                             "ELEFIX_EMAIL_FROM_DEFAULT": "ELEFIX <no-reply@x>"}, "s.DEFAULT_FROM_EMAIL")
        self.assertEqual(json.loads(result.stdout), "Biglietti <b@busthorror.com>")


class WidgetLogTests(SimpleTestCase):
    """Guida §6.5: una riga nei log sia se il widget c'è sia se manca."""

    def setUp(self):
        spa._widget_warned = False

    def tearDown(self):
        spa._widget_warned = False

    @override_settings(WIDGET_SRC="https://elefix.example/widget.js", WIDGET_TOKEN="tok", WIDGET_PROJECT="bust")
    def test_logs_once_when_mounted(self):
        with self.assertLogs("backend.spa", logging.INFO) as logs:
            spa.widget_tag()
            spa.widget_tag()
        self.assertEqual(len(logs.output), 1)
        self.assertIn("attivo", logs.output[0])
        self.assertIn("bust", logs.output[0])

    @override_settings(WIDGET_SRC="https://elefix.example/widget.js", WIDGET_TOKEN="")
    def test_logs_once_when_missing(self):
        with self.assertLogs("backend.spa", logging.INFO) as logs:
            self.assertEqual(spa.widget_tag(), "")
            spa.widget_tag()
        self.assertEqual(len(logs.output), 1)
        self.assertIn("WIDGET_TOKEN", logs.output[0])
