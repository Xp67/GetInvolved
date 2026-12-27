"""Il bonifico come "gateway" della biglietteria (``biglietteria.payments.get_gateway``).

Nessun provider da chiamare: il pagamento si apre mostrando IBAN e causale, si chiude
quando arriva il movimento (Open Banking) o lo staff lo segna. Il rimborso di un
bonifico si fa a mano con un bonifico di ritorno: qui si registra soltanto.
"""
from biglietteria.models import Order
from biglietteria.payments import RefundResult

from . import services


class BonificoGateway:
    name = Order.PROVIDER_BONIFICO

    def start_payment(self, order):
        return services.istruzioni(order)

    def resume_payment(self, order):
        return services.istruzioni(order)

    def cancel(self, order):
        return None

    def refund(self, payment_intent_id, amount_cents, idempotency_key):
        # Il bonifico di ritorno lo fa l'organizzazione dalla sua banca
        return RefundResult(refund_id=f'bonifico-manuale:{idempotency_key}', status='succeeded', amount_cents=amount_cents)
