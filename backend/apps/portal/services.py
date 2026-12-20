import hashlib
import secrets
from datetime import timedelta

from django.conf import settings
from django.contrib.auth.hashers import check_password, make_password
from django.contrib.auth.password_validation import validate_password
from django.core.exceptions import ValidationError as DjangoValidationError
from django.core.mail import send_mail
from django.db import transaction
from django.db.models import F
from django.utils import timezone
from rest_framework.exceptions import ValidationError

from apps.core.services import log_activity

from .models import PortalAccount

INVITE_DAYS = 7
MAX_FAILURES = 5
LOCK_MINUTES = 15


def _hash(token: str) -> str:
    return hashlib.sha256(token.encode()).hexdigest()


def invite(contact, by, *, client=None, email: str = "") -> PortalAccount:
    email = (email or contact.email or "").strip().lower()
    if not email:
        raise ValidationError({"email": "This contact has no email address to send the invitation to."})
    clash = PortalAccount.objects.filter(email=email).exclude(contact=contact).first()
    if clash:
        raise ValidationError({"email": "Another portal account already uses this email."})
    acc, created = PortalAccount.objects.get_or_create(contact=contact, defaults={"email": email, "invited_by": by})
    if acc.status == PortalAccount.Status.ACTIVE:
        raise ValidationError("This person already has an active portal account.")
    token = secrets.token_urlsafe(32)
    acc.email, acc.client = email, client or acc.client
    acc.status = PortalAccount.Status.INVITED
    acc.invite_hash, acc.invite_expires_at = _hash(token), timezone.now() + timedelta(days=INVITE_DAYS)
    acc.invited_by = by
    acc.save()
    link = f"{settings.APP_URL}/portal/accept?token={token}"
    transaction.on_commit(lambda: send_mail(
        "Your Trawerse ERP portal invitation",
        f"Dear {contact.name},\n\nYou've been invited to the Trawerse ERP self-service portal, where you can see "
        f"your invoices and fees, pay online, track your applications and upload documents.\n\n"
        f"Set your password here (valid for {INVITE_DAYS} days):\n{link}\n", None, [email], fail_silently=True))
    log_activity(by, "portal.invited", contact, label=contact.name, email=email)
    return acc


def accept(token: str, password: str) -> PortalAccount:
    acc = PortalAccount.objects.filter(invite_hash=_hash(token or ""), status=PortalAccount.Status.INVITED).first() \
        if token else None
    if acc is None or not acc.invite_expires_at or acc.invite_expires_at < timezone.now():
        raise ValidationError({"token": "This invitation link is invalid or has expired. Ask us for a new one."})
    try:
        validate_password(password or "")
    except DjangoValidationError as e:
        raise ValidationError({"password": list(e.messages)})
    acc.password = make_password(password)
    acc.status, acc.invite_hash, acc.invite_expires_at = PortalAccount.Status.ACTIVE, "", None
    acc.failed_logins, acc.locked_until = 0, None
    acc.token_version += 1
    acc.save()
    log_activity(None, "portal.activated", acc.contact, label=acc.contact.name)
    return acc


def login(email: str, password: str) -> PortalAccount:
    """Same answer for unknown email and wrong password; five failures lock the account for 15 minutes."""
    bad = ValidationError({"detail": "Email or password is incorrect."})
    acc = PortalAccount.objects.select_related("contact").filter(email=(email or "").strip().lower()).first()
    if acc is None:
        check_password(password or "", make_password(None))  # keep timing similar
        raise bad
    now = timezone.now()
    if acc.locked_until and acc.locked_until > now:
        raise ValidationError({"detail": "Too many attempts. Try again in a few minutes."})
    if acc.status != PortalAccount.Status.ACTIVE or not check_password(password or "", acc.password):
        PortalAccount.objects.filter(pk=acc.pk).update(failed_logins=F("failed_logins") + 1)
        acc.refresh_from_db(fields=["failed_logins"])
        if acc.failed_logins >= MAX_FAILURES:
            PortalAccount.objects.filter(pk=acc.pk).update(locked_until=now + timedelta(minutes=LOCK_MINUTES),
                                                           failed_logins=0)
            log_activity(None, "portal.locked", acc.contact, label=acc.contact.name)
        raise bad
    PortalAccount.objects.filter(pk=acc.pk).update(failed_logins=0, locked_until=None, last_login_at=now)
    log_activity(None, "portal.login", acc.contact, label=acc.contact.name)
    return acc


def end_sessions(acc: PortalAccount) -> None:
    PortalAccount.objects.filter(pk=acc.pk).update(token_version=F("token_version") + 1)


def disable(acc: PortalAccount, by) -> None:
    PortalAccount.objects.filter(pk=acc.pk).update(status=PortalAccount.Status.DISABLED, invite_hash="",
                                                   token_version=F("token_version") + 1)
    log_activity(by, "portal.disabled", acc.contact, label=acc.contact.name)
