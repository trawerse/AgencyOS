from django.contrib import admin
from django.contrib.auth.admin import UserAdmin as BaseUserAdmin

from .models import LoginEvent, User, UserSession


@admin.register(User)
class UserAdmin(BaseUserAdmin):
    ordering = ["first_name"]
    list_display = ["email", "full_name", "department", "business_unit", "manager", "is_active"]
    list_filter = ["department", "is_active"]
    search_fields = ["email", "first_name", "last_name", "employee_code"]
    fieldsets = (
        (None, {"fields": ("email", "password")}),
        ("Profile", {"fields": ("first_name", "last_name", "employee_code", "job_title", "phone")}),
        ("Organisation", {"fields": ("organisation", "department", "business_unit", "team", "manager",
                                     "employment_type", "hourly_cost", "weekly_capacity_hours", "joined_on")}),
        ("Access", {"fields": ("is_active", "is_staff", "is_superuser", "locked_until")}),
    )
    add_fieldsets = ((None, {"classes": ("wide",), "fields": ("email", "first_name", "password1", "password2")}),)


@admin.register(LoginEvent)
class LoginEventAdmin(admin.ModelAdmin):
    list_display = ["created_at", "email", "outcome", "channel", "ip"]
    list_filter = ["outcome", "channel"]
    search_fields = ["email"]


@admin.register(UserSession)
class UserSessionAdmin(admin.ModelAdmin):
    list_display = ["user", "kind", "device_name", "ip", "last_seen_at", "revoked_at"]




