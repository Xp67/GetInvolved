from django.urls import path

from . import views

# Mounted at /api/pr/
urlpatterns = [
    # PR (public site)
    path('me/', views.MeView.as_view(), name='pr-me'),
    path('join/', views.JoinView.as_view(), name='pr-join'),
    path('me/code/', views.CodeView.as_view(), name='pr-code'),
    path('me/qr/', views.QrView.as_view(), name='pr-qr'),
    path('me/payout-request/', views.PayoutRequestView.as_view(), name='pr-payout-request'),
    path('leaderboard/', views.LeaderboardView.as_view(), name='pr-leaderboard'),
    path('clicks/', views.ClickView.as_view(), name='pr-click'),

    # Organizer panel (pr.manage)
    path('admin/profiles/', views.AdminProfilesView.as_view(), name='pr-admin-profiles'),
    path('admin/profiles/<int:pk>/', views.AdminProfileDetailView.as_view(), name='pr-admin-profile'),
    path('admin/profiles/<int:pk>/suspend/', views.AdminSuspendView.as_view(suspend=True), name='pr-admin-suspend'),
    path('admin/profiles/<int:pk>/reactivate/', views.AdminSuspendView.as_view(suspend=False),
         name='pr-admin-reactivate'),
    path('admin/profiles/<int:pk>/mark-paid/', views.AdminMarkPaidView.as_view(), name='pr-admin-mark-paid'),
    path('admin/events/', views.AdminEventsView.as_view(), name='pr-admin-events'),
    path('admin/events/<int:event_id>/rule/', views.AdminRuleView.as_view(), name='pr-admin-rule'),
    path('admin/events/<int:event_id>/summary/', views.AdminEventSummaryView.as_view(), name='pr-admin-summary'),
    path('admin/payouts/', views.AdminPayoutsView.as_view(), name='pr-admin-payouts'),
    path('admin/payouts/export.csv', views.AdminPayoutsCsvView.as_view(), name='pr-admin-payouts-csv'),
]

# Mounted at /api/biglietteria/pr-codes/ (contract with the public site)
validate_urlpatterns = [
    path('validate/', views.ValidateView.as_view(), name='pr-code-validate'),
]
