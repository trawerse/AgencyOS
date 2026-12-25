"""The endpoint attendance machines push to, and the API HR uses to set them up."""

import ipaddress
from urllib.parse import urlsplit

from django.conf import settings
from django.db.models import Count, Max
from django.http import HttpResponse
from django.utils import timezone
from django.views.decorators.csrf import csrf_exempt
from rest_framework import mixins, serializers, viewsets
from rest_framework.decorators import action
from rest_framework.exceptions import ValidationError
from rest_framework.permissions import BasePermission, IsAuthenticated
from rest_framework.response import Response

from apps.accounts.models import User
from apps.accounts.serializers import UserMiniSerializer
from apps.core.exceptions import Conflict
from apps.core.flags import feature_required
from apps.core.middleware import client_ip
from apps.core.services import diff_instance, log_activity, snapshot
from apps.rbac.engine import can
from apps.rbac.registry import ALL

from . import biometric
from .models import AttendancePunch, BiometricDevice, DeviceEnrolment


# ------------------------------------------------------------------ machine → ERP
def _text(body: str, status: int = 200) -> HttpResponse:
    return HttpResponse(body, content_type="text/plain", status=status)


@csrf_exempt
def push(request, endpoint: str):
    """eSSL/ZKTeco push protocol. There is no login or signature in it: see ``biometric.identify`` for what we
    check instead. A refused machine gets an error, so it keeps its punches and tries again."""
    if request.method not in ("GET", "POST") or not biometric.is_on():
        return _text("Not found", 404)
    hello = endpoint == "cdata" and request.method == "GET"
    device = biometric.identify(request.GET.get("SN", ""), client_ip(request), announce=hello)
    if device is None:
        return _text("Device not approved", 403)
    if hello:
        # TransFlag: attendance punches only. Fingerprints, faces and photos stay on the machine.
        return _text("\r\n".join([
            f"GET OPTION FROM: {device.serial_number}", f"Stamp={device.attlog_stamp}",
            f"ATTLOGStamp={device.attlog_stamp}", "OPERLOGStamp=9999", "ATTPHOTOStamp=9999", "ErrorDelay=60",
            "Delay=30", "TransTimes=00:00;12:00", "TransInterval=1", "TransFlag=100000000000", "Realtime=1",
            "Encrypt=0", ""]))
    if endpoint == "cdata" and request.GET.get("table", "").upper() == "ATTLOG":
        biometric.receive(device, request.body.decode("utf-8", "replace"), request.GET.get("Stamp", ""))
    # Anything else (heartbeats, command polls, user or fingerprint uploads) is acknowledged and dropped.
    return _text("OK\r\n")


# ------------------------------------------------------------------ setup API
class ManagesDevices(BasePermission):
    """These decide everyone's attendance, so they need the company-wide right to correct it."""

    message = "Only people who can correct attendance company-wide can manage attendance devices."

    def has_permission(self, request, view):
        return can(request.user, "attendance.edit", ALL)


PERMISSIONS = [IsAuthenticated, feature_required(biometric.FLAG), ManagesDevices]


class DeviceSerializer(serializers.ModelSerializer):
    online = serializers.SerializerMethodField()
    allowed_ips = serializers.ListField(child=serializers.CharField(max_length=50), required=False, max_length=20)
    utc_offset_minutes = serializers.IntegerField(min_value=-720, max_value=840, required=False)

    class Meta:
        model = BiometricDevice
        fields = ["id", "name", "serial_number", "location", "status", "direction", "utc_offset_minutes",
                  "allowed_ips", "import_from", "online", "last_seen_at", "last_ip", "refused_at", "refused_ip"]
        read_only_fields = ["status", "last_seen_at", "last_ip", "refused_at", "refused_ip"]

    def get_online(self, d) -> bool:
        return bool(d.last_seen_at and timezone.now() - d.last_seen_at < biometric.ONLINE)

    def validate_serial_number(self, v):
        v = v.strip()
        if self.instance and v != self.instance.serial_number:
            raise serializers.ValidationError("The serial number can't change. Add the other machine separately.")
        if not biometric.SERIAL.match(v):
            raise serializers.ValidationError("Copy the serial number from the machine: letters and digits only.")
        return v

    def validate_allowed_ips(self, v):
        try:
            return [str(ipaddress.ip_network(x.strip(), strict=False)) for x in v if x.strip()]
        except ValueError:
            raise serializers.ValidationError("Use addresses like 203.0.113.7 or ranges like 203.0.113.0/24.")


class DeviceViewSet(viewsets.ModelViewSet):
    permission_classes = PERMISSIONS
    serializer_class = DeviceSerializer
    pagination_class = None
    queryset = BiometricDevice.objects.all()

    def _log(self, verb, d, **kw):
        log_activity(self.request.user, f"attendance_device.{verb}", d, label=f"{d.name} · {d.serial_number}", **kw)

    def perform_create(self, serializer):
        d = serializer.save(created_by=self.request.user)
        biometric.activate(d, self.request.user)
        self._log("added", d)

    def perform_update(self, serializer):
        before = snapshot(serializer.instance)
        d = serializer.save(updated_by=self.request.user)
        self._log("updated", d, changes=diff_instance(before, d))

    def perform_destroy(self, d):
        if d.punches.exists():
            raise Conflict("This device has punches on record. Block it instead.")
        self._log("deleted", d)
        d.delete()

    @action(detail=True, methods=["post"])
    def approve(self, request, pk=None):
        d = self.get_object()
        biometric.activate(d, request.user)
        self._log("approved", d)
        return Response(self.get_serializer(d).data)

    @action(detail=True, methods=["post"])
    def block(self, request, pk=None):
        d = self.get_object()
        d.status, d.updated_by = BiometricDevice.Status.BLOCKED, request.user
        d.save()
        self._log("blocked", d)
        return Response(self.get_serializer(d).data)

    @action(detail=True, methods=["post"])
    def resend(self, request, pk=None):
        """Ask for everything in the machine's memory again (from ``import_from``) when it next restarts."""
        d = self.get_object()
        d.attlog_stamp, d.updated_by = "0", request.user
        d.save()
        self._log("resend_requested", d)
        return Response(self.get_serializer(d).data)

    @action(detail=False, methods=["get", "patch"])
    def config(self, request):
        if request.method == "PATCH":
            try:
                gap = int(request.data.get("min_gap_minutes"))
            except (TypeError, ValueError):
                gap = -1
            if not 1 <= gap <= 240:
                raise ValidationError({"min_gap_minutes": "Enter 1 to 240 minutes."})
            before = biometric.config()
            after = biometric.save_config(request.user, min_gap_minutes=gap)
            log_activity(request.user, "attendance_device.settings_changed", request.user, label="Attendance devices",
                         changes={k: [before.get(k), v] for k, v in after.items() if before.get(k) != v})
        url = urlsplit(settings.DEVICE_PUSH_URL)
        return Response({**biometric.config(), "server": {
            "address": url.hostname, "port": url.port or (443 if url.scheme == "https" else 80),
            "https": url.scheme == "https"}})


class EnrolmentSerializer(serializers.ModelSerializer):
    user = UserMiniSerializer(read_only=True)
    user_id = serializers.PrimaryKeyRelatedField(source="user", write_only=True,
                                                 queryset=User.objects.filter(is_active=True))

    class Meta:
        model = DeviceEnrolment
        fields = ["id", "device_user_id", "user", "user_id", "created_at"]

    def validate_device_user_id(self, v):
        v = v.strip()
        if not biometric.USER_ID.match(v):
            raise serializers.ValidationError("Use the user number exactly as the machine shows it.")
        return v


class EnrolmentViewSet(mixins.ListModelMixin, mixins.CreateModelMixin, mixins.DestroyModelMixin,
                       viewsets.GenericViewSet):
    """Which person each number on the machines is. To change a link, remove it and add the right one."""

    permission_classes = PERMISSIONS
    serializer_class = EnrolmentSerializer
    pagination_class = None
    queryset = DeviceEnrolment.objects.select_related("user")

    def perform_create(self, serializer):
        e = serializer.save(created_by=self.request.user)
        n = biometric.link_person(e)
        log_activity(self.request.user, "attendance_enrolment.added", e, punches=n,
                     label=f"{e.user.full_name} · device number {e.device_user_id}")

    def perform_destroy(self, e):
        # ?wrong_person=true also frees the scans already counted, so they move to whoever is linked next.
        wrong = self.request.query_params.get("wrong_person") == "true"
        log_activity(self.request.user, "attendance_enrolment.removed", e, wrong_person=wrong,
                     label=f"{e.user.full_name} · device number {e.device_user_id}")
        biometric.unlink_person(e, wrong_person=wrong)


class PunchSerializer(serializers.ModelSerializer):
    user = UserMiniSerializer(read_only=True)
    device_name = serializers.CharField(source="device.name", read_only=True)

    class Meta:
        model = AttendancePunch
        fields = ["id", "device", "device_name", "device_user_id", "user", "punched_at", "work_date", "result",
                  "received_at"]


class PunchViewSet(mixins.ListModelMixin, viewsets.GenericViewSet):
    permission_classes = PERMISSIONS
    serializer_class = PunchSerializer
    queryset = AttendancePunch.objects.select_related("user", "device")
    filterset_fields = ["device", "user", "result", "device_user_id", "work_date"]
    ordering_fields = ["punched_at", "received_at"]

    @action(detail=False, methods=["get"])
    def unmatched(self, request):
        """Numbers seen on the machines that aren't linked to anyone yet."""
        return Response(list(
            AttendancePunch.objects.filter(result=AttendancePunch.Result.UNMATCHED).order_by()
            .values("device_user_id").annotate(punches=Count("id"), last=Max("punched_at")).order_by("-last")[:200]))
