from celery import shared_task
from django.core.files.storage import default_storage


@shared_task(bind=True, max_retries=3, default_retry_delay=60)
def scan_attachment(self, attachment_id: int):
    from .models import Attachment
    from .scanning import scan_file

    att = Attachment.objects.filter(pk=attachment_id).first()
    if att is None:
        return None
    with default_storage.open(att.file.name, "rb") as fh:
        result = scan_file(fh)
    if result.status == Attachment.Scan.ERROR and self.request.retries < self.max_retries and not self.request.is_eager:
        raise self.retry()
    Attachment.objects.filter(pk=att.pk).update(scan_status=result.status, scan_detail=result.detail)
    if result.status == Attachment.Scan.INFECTED:
        default_storage.delete(att.file.name)  # never keep infected files around
    return result.status


@shared_task
def rescan_pending_attachments():
    from .models import Attachment

    for pk in Attachment.objects.filter(scan_status__in=[Attachment.Scan.PENDING, Attachment.Scan.ERROR]) \
            .values_list("pk", flat=True)[:200]:
        scan_attachment.delay(pk)


@shared_task(bind=True, max_retries=3, default_retry_delay=120)
def send_notification_email(self, user_id: int, title: str, body: str = "", link: str = ""):
    from django.conf import settings
    from django.core.mail import send_mail

    from apps.accounts.models import User

    user = User.objects.filter(pk=user_id, is_active=True).first()
    if user is None or not user.email:
        return False
    url = f"{settings.APP_URL}{link}" if link.startswith("/") else link
    text = "\n\n".join(p for p in (body, f"Open in Trawerse ERP: {url}" if url else "") if p)
    try:
        send_mail(title, text or title, None, [user.email])
    except Exception as exc:  # noqa: BLE001 — SMTP errors are retried, then dropped
        if not self.request.is_eager:
            raise self.retry(exc=exc)
        return False
    return True


@shared_task
def prune_idempotency_keys():
    from .idempotency import prune

    return prune()
