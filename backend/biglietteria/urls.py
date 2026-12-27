from django.urls import path

from . import connect, views, webhooks

# Mounted at /api/biglietteria/
urlpatterns = [
    path('config/', views.ConfigView.as_view(), name='bigl-config'),
    path('events/<int:event_id>/offer/', views.EventOfferView.as_view(), name='bigl-offer'),
    path('checkout/', views.CheckoutView.as_view(), name='bigl-checkout'),
    path('stripe/webhook/', webhooks.stripe_webhook, name='bigl-stripe-webhook'),

    # Buyer
    path('orders/', views.MyOrdersView.as_view(), name='bigl-my-orders'),
    path('orders/<uuid:public_id>/', views.MyOrderDetailView.as_view(), name='bigl-my-order'),
    path('orders/<uuid:public_id>/payment/', views.MyOrderPaymentView.as_view(), name='bigl-my-order-payment'),
    path('orders/<uuid:public_id>/cancel/', views.MyOrderCancelView.as_view(), name='bigl-my-order-cancel'),
    path('orders/<uuid:public_id>/pdf/', views.MyOrderPdfView.as_view(), name='bigl-my-order-pdf'),
    path('orders/<uuid:public_id>/resend-email/', views.OrderResendEmailView.as_view(), name='bigl-order-resend'),
    path('tickets/<uuid:ticket_code>/wallet/', views.TicketWalletView.as_view(), name='bigl-ticket-wallet'),
    path('links/pdf/<str:token>/', views.SignedOrderPdfView.as_view(), name='bigl-signed-pdf'),
    path('links/wallet/<str:token>/', views.SignedWalletView.as_view(), name='bigl-signed-wallet'),

    # Organizer
    path('organizer/booking/', views.BookingStatusView.as_view(), name='bigl-booking-status'),
    path('organizer/events/<int:event_id>/orders/', views.EventOrdersView.as_view(), name='bigl-event-orders'),
    path('organizer/events/<int:event_id>/stats/', views.EventStatsView.as_view(), name='bigl-event-stats'),
    path('organizer/events/<int:event_id>/payment-issues/', views.EventPaymentIssuesView.as_view(),
         name='bigl-event-payment-issues'),
    path('organizer/orders/<uuid:public_id>/', views.OrganizerOrderDetailView.as_view(), name='bigl-org-order'),
    path('organizer/orders/<uuid:public_id>/refund/', views.OrderRefundView.as_view(), name='bigl-order-refund'),
    path('organizer/payments/<int:payment_id>/refund/', views.PaymentRefundView.as_view(), name='bigl-payment-refund'),
    path('organizer/tickets/<uuid:ticket_code>/void/', views.TicketVoidView.as_view(), name='bigl-ticket-void'),

    # Payments: Stripe Connect onboarding through ELEFIX (connect.py)
    path('organizer/payments/status/', connect.PaymentsStatusView.as_view(), name='bigl-payments-status'),
    path('organizer/payments/connect/', connect.PaymentsConnectView.as_view(), name='bigl-payments-connect'),
    path('organizer/payments/account-session/', connect.PaymentsAccountSessionView.as_view(),
         name='bigl-payments-account-session'),
    path('organizer/payments/alerts/', connect.PaymentsAlertsView.as_view(), name='bigl-payments-alerts'),

    # Door scanner
    path('scanner/events/<int:event_id>/tickets/', views.ScannerTicketListView.as_view(), name='bigl-scan-list'),
    path('scanner/events/<int:event_id>/checkin/', views.ScannerCheckInView.as_view(), name='bigl-scan-checkin'),
    path('scanner/events/<int:event_id>/search/', views.ScannerSearchView.as_view(), name='bigl-scan-search'),
    path('scanner/events/<int:event_id>/sync/', views.ScannerSyncView.as_view(), name='bigl-scan-sync'),
    path('scanner/events/<int:event_id>/fiscal/', views.ScannerFiscalView.as_view(), name='bigl-scan-fiscal'),
    path('scanner/events/<int:event_id>/stats/', views.ScannerStatsView.as_view(), name='bigl-scan-stats'),
]
