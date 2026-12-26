from django.contrib import admin

from .models import PrClickDaily, PrCode, PrCommission, PrEventRule, PrPayout, PrPayoutDetails, PrProfile


class PrCodeInline(admin.TabularInline):
    model = PrCode
    extra = 0
    readonly_fields = ['code', 'created_at', 'retired_at']
    can_delete = False


@admin.register(PrProfile)
class PrProfileAdmin(admin.ModelAdmin):
    list_display = ['id', 'user', 'status', 'code_changes', 'created_at']
    list_filter = ['status']
    search_fields = ['user__email', 'user__username', 'codes__code']
    readonly_fields = ['terms_version', 'terms_accepted_at', 'created_at']
    inlines = [PrCodeInline]


@admin.register(PrEventRule)
class PrEventRuleAdmin(admin.ModelAdmin):
    list_display = ['event', 'enabled', 'discount_type', 'discount_value', 'commission_cents']


@admin.register(PrCommission)
class PrCommissionAdmin(admin.ModelAdmin):
    list_display = ['id', 'profile', 'event', 'code', 'amount_cents', 'status', 'reversed_after_payout', 'created_at']
    list_filter = ['status', 'event', 'reversed_after_payout']
    readonly_fields = [f.name for f in PrCommission._meta.fields]


@admin.register(PrPayout)
class PrPayoutAdmin(admin.ModelAdmin):
    list_display = ['id', 'profile', 'status', 'amount_cents', 'requested_at', 'paid_at', 'reference']
    list_filter = ['status']


@admin.register(PrPayoutDetails)
class PrPayoutDetailsAdmin(admin.ModelAdmin):
    list_display = ['profile', 'updated_at']


admin.site.register(PrClickDaily)
