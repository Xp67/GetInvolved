"""Limiti di login e registrazione, CSV del programma PR e altre correzioni di sicurezza."""
from django.core.cache import cache
from django.test import TestCase, override_settings
from rest_framework.test import APIClient

from api.models import User

RATES = {"login_ip": "5/min", "login_target": "3/min", "register_ip": "2/hour", "refresh_ip": "100/min"}


@override_settings(AUTH_RATES=RATES)
class AuthThrottleTests(TestCase):
    def setUp(self):
        cache.clear()
        self.api = APIClient()
        User.objects.create_user(username="mario", email="mario@example.com", password="Segreta.123")

    def tearDown(self):
        cache.clear()

    def login(self, email, password="sbagliata", ip="203.0.113.7"):
        return self.api.post("/api/token/", {"email": email, "password": password}, format="json", REMOTE_ADDR=ip)

    def test_same_email_limited_across_ips(self):
        codes = [self.login("mario@example.com", ip=f"203.0.113.{i}").status_code for i in range(4)]
        self.assertEqual(codes[:3], [401, 401, 401])
        self.assertEqual(codes[3], 429)
        # anche con la password giusta, finché dura la finestra
        self.assertEqual(self.login("MARIO@example.com", "Segreta.123", ip="198.51.100.1").status_code, 429)

    def test_password_spraying_limited_per_ip(self):
        codes = [self.login(f"utente{i}@example.com").status_code for i in range(6)]
        self.assertEqual(codes[:5], [401] * 5)
        self.assertEqual(codes[5], 429)

    def test_good_login_still_works(self):
        res = self.login("mario@example.com", "Segreta.123")
        self.assertEqual(res.status_code, 200)
        self.assertIn("access", res.data)

    def test_registration_limited_per_ip(self):
        def register(i):
            return self.api.post("/api/user/register/", {
                "username": f"nuovo{i}", "email": f"nuovo{i}@example.com", "password": "Segreta.123",
                "first_name": "N", "last_name": "U",
            }, format="json", REMOTE_ADDR="203.0.113.50").status_code
        codes = [register(i) for i in range(3)]
        self.assertNotEqual(codes[0], 429)
        self.assertEqual(codes[2], 429)
