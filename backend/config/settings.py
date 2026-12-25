"""
Trawerse ERP (formerly Agency OS) — Django settings.

All deployment-specific values come from environment variables (see
``backend/.env.example``). Defaults are safe for local development only.
"""

import os
import sys
from datetime import timedelta
from pathlib import Path

import dj_database_url
from celery.schedules import crontab
from dotenv import load_dotenv

BASE_DIR = Path(__file__).resolve().parent.parent
load_dotenv(BASE_DIR / ".env")

TESTING = "test" in sys.argv[1:2]


def env(name: str, default: str = "") -> str:
    return os.environ.get(name, default)


def env_bool(name: str, default: bool = False) -> bool:
    return os.environ.get(name, str(default)).strip().lower() in {"1", "true", "yes", "on"}


def env_int(name: str, default: int) -> int:
    return int(os.environ.get(name, str(default)))


def env_list(name: str, default: str = "") -> list[str]:
    return [v.strip() for v in os.environ.get(name, default).split(",") if v.strip()]


DEBUG = env_bool("DJANGO_DEBUG", False)
SECRET_KEY = env("DJANGO_SECRET_KEY")
if not SECRET_KEY:
    if not DEBUG:
        raise RuntimeError("DJANGO_SECRET_KEY must be set when DJANGO_DEBUG is false")
    SECRET_KEY = "dev-only-insecure-key-change-me"

# Fernet key for secrets stored in the database (TOTP seeds, integration credentials).
# Generate one with:  python -c "from cryptography.fernet import Fernet; print(Fernet.generate_key().decode())"
FIELD_ENCRYPTION_KEY = env("FIELD_ENCRYPTION_KEY")

ALLOWED_HOSTS = env_list("DJANGO_ALLOWED_HOSTS", "localhost,127.0.0.1")
APP_ENV = env("APP_ENV", "development")  # development | staging | production

INSTALLED_APPS = [
    "django.contrib.admin",
    "django.contrib.auth",
    "django.contrib.contenttypes",
    "django.contrib.sessions",
    "django.contrib.messages",
    "django.contrib.staticfiles",
    "django.contrib.postgres",
    # Third party
    "rest_framework",
    "rest_framework_simplejwt.token_blacklist",
    "django_filters",
    "corsheaders",
    "drf_spectacular",
    # Local — foundations first
    "apps.core",
    "apps.orgs",
    "apps.accounts",
    "apps.rbac",
    # Business modules
    "apps.clients",
    "apps.projects",
    "apps.timesheets",
    "apps.attendance",
    # Trawerse ERP — Stage 1
    "apps.approvals",
    "apps.automation",
    "apps.crm",
    "apps.marketing",
    "apps.academy",
    "apps.sales",
    "apps.support",
    "apps.documents",
    "apps.recruitment",
    "apps.admissions",
    "apps.finance",
    "apps.hr",
    "apps.kpi",
    "apps.privacy",
    "apps.reports",
    "apps.portal",
    "apps.commissions",
]

MIDDLEWARE = [
    "apps.core.middleware.RequestContextMiddleware",
    "django.middleware.security.SecurityMiddleware",
    "whitenoise.middleware.WhiteNoiseMiddleware",
    "corsheaders.middleware.CorsMiddleware",
    "django.contrib.sessions.middleware.SessionMiddleware",
    "django.middleware.common.CommonMiddleware",
    "django.middleware.csrf.CsrfViewMiddleware",
    "django.contrib.auth.middleware.AuthenticationMiddleware",
    "apps.accounts.middleware.SessionSecurityMiddleware",
    "django.contrib.messages.middleware.MessageMiddleware",
    "django.middleware.clickjacking.XFrameOptionsMiddleware",
    "apps.core.inline_scheduler.InlineSchedulerMiddleware",  # does nothing unless INLINE_SCHEDULER=true
]

ROOT_URLCONF = "config.urls"

TEMPLATES = [
    {
        "BACKEND": "django.template.backends.django.DjangoTemplates",
        "DIRS": [],
        "APP_DIRS": True,
        "OPTIONS": {
            "context_processors": [
                "django.template.context_processors.request",
                "django.contrib.auth.context_processors.auth",
                "django.contrib.messages.context_processors.messages",
            ],
        },
    },
]

WSGI_APPLICATION = "config.wsgi.application"

DATABASES = {
    "default": dj_database_url.config(
        env="DATABASE_URL",
        default="postgres://postgres:postgres@localhost:5435/agencyos_django",
        conn_max_age=env_int("DB_CONN_MAX_AGE", 60),
        conn_health_checks=True,
    )
}
if DATABASES["default"]["ENGINE"] == "django.db.backends.sqlite3":
    # Single-server hosting without PostgreSQL : DATABASE_URL=sqlite:////abs/path/db.sqlite3
    # config.db.sqlite skips PostgreSQL-only indexes and backs the audit/ledger triggers. PostgreSQL remains the
    # recommended database: SQLite allows one writer at a time.
    DATABASES["default"]["ENGINE"] = "config.db.sqlite"
    DATABASES["default"]["CONN_MAX_AGE"] = 0
    DATABASES["default"]["OPTIONS"] = {"timeout": 20, "transaction_mode": "IMMEDIATE"}
    # SQLite cannot enforce UniqueConstraint(nulls_distinct=False); the API validates those rules itself.
    SILENCED_SYSTEM_CHECKS = ["models.W047"]

# --- Cache -----------------------------------------------------------------
REDIS_URL = env("REDIS_URL")
if REDIS_URL and not TESTING:
    CACHES = {"default": {"BACKEND": "django.core.cache.backends.redis.RedisCache", "LOCATION": REDIS_URL,
                          "KEY_PREFIX": "fb360"}}
elif env("CACHE_DIR") and not TESTING:
    # Single-server hosting without Redis: a cache on disk is shared by every web worker
    # and survives reloads, so rate limits and the inline scheduler's run times hold.
    CACHES = {"default": {"BACKEND": "django.core.cache.backends.filebased.FileBasedCache",
                          "LOCATION": env("CACHE_DIR"), "KEY_PREFIX": "fb360"}}
else:
    CACHES = {"default": {"BACKEND": "django.core.cache.backends.locmem.LocMemCache"}}

# Hosts without a Celery worker and beat: run due periodic jobs inside web requests
# (apps.core.inline_scheduler). Use together with CELERY_TASK_ALWAYS_EAGER=true.
INLINE_SCHEDULER = env_bool("INLINE_SCHEDULER", False)

# --- Auth ------------------------------------------------------------------
AUTH_USER_MODEL = "accounts.User"

PASSWORD_HASHERS = [
    "django.contrib.auth.hashers.Argon2PasswordHasher",
    "django.contrib.auth.hashers.PBKDF2PasswordHasher",
    "django.contrib.auth.hashers.PBKDF2SHA1PasswordHasher",
    "django.contrib.auth.hashers.ScryptPasswordHasher",
]
if TESTING:  # hashing speed only matters for the test suite
    PASSWORD_HASHERS = ["django.contrib.auth.hashers.MD5PasswordHasher", *PASSWORD_HASHERS]

AUTH_PASSWORD_VALIDATORS = [
    {"NAME": "django.contrib.auth.password_validation.UserAttributeSimilarityValidator"},
    {"NAME": "django.contrib.auth.password_validation.MinimumLengthValidator", "OPTIONS": {"min_length": 8}},
    {"NAME": "django.contrib.auth.password_validation.CommonPasswordValidator"},
    {"NAME": "django.contrib.auth.password_validation.NumericPasswordValidator"},
]

SECURITY = {
    # Failed-login lockout
    "LOCKOUT_THRESHOLD": env_int("LOGIN_LOCKOUT_THRESHOLD", 5),
    "LOCKOUT_WINDOW_MINUTES": env_int("LOGIN_LOCKOUT_WINDOW_MINUTES", 15),
    "LOCKOUT_MINUTES": env_int("LOGIN_LOCKOUT_MINUTES", 15),
    # Sign the session out after this much inactivity (web sessions).
    "SESSION_IDLE_MINUTES": env_int("SESSION_IDLE_MINUTES", 8 * 60),
    # Privileged roles (Role.is_privileged) must enrol in TOTP before using the app.
    "MFA_REQUIRED_FOR_PRIVILEGED": env_bool("MFA_REQUIRED_FOR_PRIVILEGED", True),
    "MFA_ISSUER": env("MFA_ISSUER", "Trawerse ERP"),
    # A fixed code every authenticator accepts, for local testing only. Defaults to 000000 in development;
    # never honoured in staging or production (startup fails if it is set there) or in automated tests.
    "MFA_TEST_CODE": "" if TESTING else env("MFA_TEST_CODE", "000000" if APP_ENV == "development" and DEBUG else ""),
    "MFA_CHALLENGE_SECONDS": 300,
}
if SECURITY["MFA_TEST_CODE"] and (APP_ENV != "development" or not DEBUG):
    # APP_ENV defaults to "development", so DEBUG is checked too: a server deployed without APP_ENV must not
    # accept a fixed MFA code.
    raise RuntimeError("MFA_TEST_CODE is for local development only (APP_ENV=development and DJANGO_DEBUG=true)")

LANGUAGE_CODE = "en-us"
TIME_ZONE = env("TIME_ZONE", "Asia/Kolkata")
USE_I18N = True
USE_TZ = True

# --- Static & media --------------------------------------------------------
STATIC_URL = "static/"
STATIC_ROOT = BASE_DIR / "staticfiles"

# Static export of the Next.js app (frontend: `pnpm build:static`), served by Django itself on hosts without
# Node.js. Absolute path to frontend/out; leave unset when Next.js runs as a server.
FRONTEND_DIR = env("FRONTEND_DIR")
if FRONTEND_DIR:
    WHITENOISE_ROOT = FRONTEND_DIR  # exact files: /_next/static/…, icons, router payloads
    WHITENOISE_IMMUTABLE_FILE_TEST = lambda path, url: url.startswith("/_next/static/")  # noqa: E731  (hashed)
MEDIA_ROOT = Path(env("MEDIA_ROOT", str(BASE_DIR / "media")))  # private: never served directly
if TESTING:
    # Tests upload files; keep them out of the real media folder (and out of git).
    import tempfile
    MEDIA_ROOT = Path(tempfile.mkdtemp(prefix="fyndbiz-test-media-"))

S3_BUCKET = env("S3_BUCKET")
if S3_BUCKET:
    _default_storage = {
        "BACKEND": "storages.backends.s3.S3Storage",
        "OPTIONS": {
            "bucket_name": S3_BUCKET,
            "endpoint_url": env("S3_ENDPOINT_URL") or None,
            "region_name": env("S3_REGION", "ap-south-1"),
            "access_key": env("S3_ACCESS_KEY_ID"),
            "secret_key": env("S3_SECRET_ACCESS_KEY"),
            "default_acl": "private",
            "querystring_auth": True,
            "querystring_expire": env_int("FILE_URL_TTL_SECONDS", 300),
            "file_overwrite": False,
            "custom_domain": None,
            "addressing_style": "path" if env("S3_ENDPOINT_URL") else "auto",
        },
    }
else:
    _default_storage = {"BACKEND": "django.core.files.storage.FileSystemStorage",
                        "OPTIONS": {"location": str(MEDIA_ROOT)}}
STORAGES = {
    "default": _default_storage,
    "staticfiles": {"BACKEND": "whitenoise.storage.CompressedManifestStaticFilesStorage"},
}

UPLOADS = {
    "MAX_MB": env_int("UPLOAD_MAX_MB", 25),
    "ALLOWED_EXTENSIONS": env_list(
        "UPLOAD_ALLOWED_EXTENSIONS",
        "pdf,png,jpg,jpeg,webp,gif,doc,docx,xls,xlsx,csv,ppt,pptx,txt,zip",
    ),
    "URL_TTL_SECONDS": env_int("FILE_URL_TTL_SECONDS", 300),
    # Virus scanning: set CLAMAV_HOST to scan every upload with clamd.
    "CLAMAV_HOST": env("CLAMAV_HOST"),
    "CLAMAV_PORT": env_int("CLAMAV_PORT", 3310),
    # When true, files can't be downloaded until a scanner has marked them clean.
    "SCAN_REQUIRED": env_bool("UPLOAD_SCAN_REQUIRED", False),
    # With S3, hand browsers a presigned bucket URL (the endpoint must then be reachable from browsers).
    # Off: downloads stream through the API's signed /api/files/<token> route, which works with any endpoint.
    "PRESIGNED_DOWNLOADS": env_bool("S3_PRESIGNED_DOWNLOADS", False),
}

DEFAULT_AUTO_FIELD = "django.db.models.BigAutoField"

# --- Sessions / CSRF -------------------------------------------------------
# The Next.js frontend proxies /api/* to Django, so the browser sees a single
# origin and standard cookie-based session auth + CSRF protection apply.
SESSION_COOKIE_NAME = "aos_session"
SESSION_COOKIE_AGE = env_int("SESSION_MAX_AGE_SECONDS", 60 * 60 * 24 * 7)
SESSION_COOKIE_HTTPONLY = True
SESSION_COOKIE_SAMESITE = "Lax"
CSRF_COOKIE_NAME = "aos_csrftoken"
CSRF_COOKIE_HTTPONLY = False  # frontend must read it to send X-CSRFToken
CSRF_COOKIE_SAMESITE = "Lax"
CSRF_TRUSTED_ORIGINS = env_list("CSRF_TRUSTED_ORIGINS", "http://localhost:3005,http://127.0.0.1:3005")

CORS_ALLOWED_ORIGINS = env_list("CORS_ALLOWED_ORIGINS", "http://localhost:3005,http://127.0.0.1:3005")
CORS_ALLOW_CREDENTIALS = True

SECURE_CONTENT_TYPE_NOSNIFF = True
SECURE_REFERRER_POLICY = "same-origin"
X_FRAME_OPTIONS = "DENY"
if not DEBUG:
    SECURE_PROXY_SSL_HEADER = ("HTTP_X_FORWARDED_PROTO", "https")
    SESSION_COOKIE_SECURE = env_bool("SECURE_COOKIES", True)
    CSRF_COOKIE_SECURE = env_bool("SECURE_COOKIES", True)
    SECURE_SSL_REDIRECT = env_bool("SECURE_SSL_REDIRECT", False)
    # Many attendance machines speak plain HTTP only and don't follow redirects (docs/BIOMETRIC.md).
    SECURE_REDIRECT_EXEMPT = [r"^iclock/"]
    SECURE_HSTS_SECONDS = env_int("SECURE_HSTS_SECONDS", 0)
    SECURE_HSTS_INCLUDE_SUBDOMAINS = SECURE_HSTS_SECONDS > 0

# Reverse proxies in front of Django that append to X-Forwarded-For: 1 for Next.js (development, plain
# Docker) or Caddy (deploy/compose.prod.yml, which sends /api straight to Django). 0 = no proxy: use the socket address.
TRUSTED_PROXY_COUNT = env_int("TRUSTED_PROXY_COUNT", 1)

# --- REST framework --------------------------------------------------------
REST_FRAMEWORK = {
    "DEFAULT_AUTHENTICATION_CLASSES": [
        "rest_framework.authentication.SessionAuthentication",
        "apps.accounts.authentication.SessionBoundJWTAuthentication",
    ],
    "DEFAULT_PERMISSION_CLASSES": ["rest_framework.permissions.IsAuthenticated"],
    "DEFAULT_FILTER_BACKENDS": [
        "django_filters.rest_framework.DjangoFilterBackend",
        "rest_framework.filters.SearchFilter",
        "rest_framework.filters.OrderingFilter",
    ],
    "DEFAULT_PAGINATION_CLASS": "apps.core.pagination.StandardPagination",
    "PAGE_SIZE": 25,
    "DEFAULT_RENDERER_CLASSES": ["rest_framework.renderers.JSONRenderer"]
    + (["rest_framework.renderers.BrowsableAPIRenderer"] if DEBUG else []),
    "EXCEPTION_HANDLER": "apps.core.exceptions.api_exception_handler",
    "DEFAULT_SCHEMA_CLASS": "drf_spectacular.openapi.AutoSchema",
    "DEFAULT_THROTTLE_CLASSES": [] if TESTING else [
        "rest_framework.throttling.AnonRateThrottle",
        "rest_framework.throttling.UserRateThrottle",
    ],
    # Client IPs come from X-Forwarded-For, counted from the right: only the hops our own proxies add are trusted.
    "NUM_PROXIES": TRUSTED_PROXY_COUNT,
    "DEFAULT_THROTTLE_RATES": {
        "anon": env("THROTTLE_ANON", "60/min"),
        "user": env("THROTTLE_USER", "1200/min"),
        "login": "10000/min" if TESTING else env("THROTTLE_LOGIN", "10/min"),
        "mfa": "10000/min" if TESTING else env("THROTTLE_MFA", "10/min"),
    },
    "DATETIME_FORMAT": "iso-8601",
}

SIMPLE_JWT = {
    "ACCESS_TOKEN_LIFETIME": timedelta(minutes=env_int("JWT_ACCESS_MINUTES", 15)),
    "REFRESH_TOKEN_LIFETIME": timedelta(days=env_int("JWT_REFRESH_DAYS", 30)),
    "ROTATE_REFRESH_TOKENS": True,
    "BLACKLIST_AFTER_ROTATION": True,
    "UPDATE_LAST_LOGIN": True,
    "SIGNING_KEY": env("JWT_SIGNING_KEY") or SECRET_KEY,
    "AUTH_HEADER_TYPES": ("Bearer",),
}

SPECTACULAR_SETTINGS = {
    "TITLE": "Trawerse ERP API",
    "DESCRIPTION": "CRM and business-management platform for FyndBiz Global.",
    "VERSION": "0.1.0",
    "SERVE_INCLUDE_SCHEMA": False,
    "COMPONENT_SPLIT_REQUEST": True,
    "SCHEMA_PATH_PREFIX": "/api/",
    "SERVE_PERMISSIONS": ["rest_framework.permissions.IsAuthenticated"],
    "DISABLE_ERRORS_AND_WARNINGS": True,
}

# --- Celery ----------------------------------------------------------------
CELERY_BROKER_URL = env("CELERY_BROKER_URL", REDIS_URL or "redis://localhost:6379/0")
CELERY_RESULT_BACKEND = env("CELERY_RESULT_BACKEND") or None
CELERY_TASK_ALWAYS_EAGER = TESTING or env_bool("CELERY_TASK_ALWAYS_EAGER", False)
CELERY_TASK_EAGER_PROPAGATES = True
CELERY_TIMEZONE = TIME_ZONE
CELERY_TASK_ACKS_LATE = True
CELERY_WORKER_PREFETCH_MULTIPLIER = 1
CELERY_BEAT_SCHEDULE = {
    "expire-access-grants": {"task": "apps.rbac.tasks.expire_access_grants", "schedule": 15 * 60},
    "prune-security-events": {"task": "apps.accounts.tasks.prune_security_events", "schedule": 24 * 60 * 60},
    "rescan-pending-attachments": {"task": "apps.core.tasks.rescan_pending_attachments", "schedule": 10 * 60},
    "run-scheduled-automations": {"task": "apps.automation.tasks.run_scheduled_automations", "schedule": 5 * 60},
    "refresh-approval-delegates": {"task": "apps.approvals.tasks.refresh_delegates", "schedule": 30 * 60},
    "prune-idempotency-keys": {"task": "apps.core.tasks.prune_idempotency_keys", "schedule": 6 * 60 * 60},
    "payment-reminders": {"task": "apps.finance.tasks.send_payment_reminders",
                          "schedule": crontab(hour=9, minute=30)},
    "close-attendance-days": {"task": "apps.attendance.tasks.close_days", "schedule": crontab(minute=20)},
    "apply-retention": {"task": "apps.privacy.tasks.apply_retention", "schedule": crontab(hour=2, minute=15)},
    "privacy-request-reminders": {"task": "apps.privacy.tasks.remind_overdue_requests",
                                  "schedule": crontab(hour=9, minute=0)},
}

# --- Email (notifications) -------------------------------------------------
EMAIL_BACKEND = env("EMAIL_BACKEND", "django.core.mail.backends.locmem.EmailBackend" if TESTING
                    else "django.core.mail.backends.console.EmailBackend")
EMAIL_HOST = env("EMAIL_HOST", "")
EMAIL_PORT = env_int("EMAIL_PORT", 587)
EMAIL_HOST_USER = env("EMAIL_HOST_USER", "")
EMAIL_HOST_PASSWORD = env("EMAIL_HOST_PASSWORD", "")
EMAIL_USE_TLS = env_bool("EMAIL_USE_TLS", True)
DEFAULT_FROM_EMAIL = env("DEFAULT_FROM_EMAIL", "Trawerse ERP <no-reply@fyndbiz.local>")
APP_URL = env("APP_URL", "http://localhost:3005").rstrip("/")

# The address typed into attendance machines, shown in Settings → Attendance devices (docs/BIOMETRIC.md).
DEVICE_PUSH_URL = env("DEVICE_PUSH_URL", APP_URL).rstrip("/")

# Online payments (Part C.20). Without keys, payment links run in test mode against the app's own /pay page.
RAZORPAY_KEY_ID = env("RAZORPAY_KEY_ID", "")
RAZORPAY_KEY_SECRET = env("RAZORPAY_KEY_SECRET", "")
RAZORPAY_WEBHOOK_SECRET = env("RAZORPAY_WEBHOOK_SECRET", "")
# Dunning: days relative to the due date on which reminders go out (negative = before).
REMINDER_DAYS = [int(d) for d in env("REMINDER_DAYS", "-3,0,7,15,30").split(",") if d.strip()]
REMINDER_ESCALATE_FROM = int(env("REMINDER_ESCALATE_FROM", "15"))

# --- Business rules --------------------------------------------------------
AGENCY = {
    "WORKDAY_START": env("WORKDAY_START", "09:30"),  # check-in after this is LATE
    "HALF_DAY_MINUTES": env_int("HALF_DAY_MINUTES", 240),
    "LEAVE_ALLOWANCE": {"ANNUAL": 18, "SICK": 10, "CASUAL": 8, "UNPAID": 0},
    "MAX_DAILY_LOG_MINUTES": 16 * 60,
}

# --- Logging & monitoring --------------------------------------------------
LOG_FORMAT = env("LOG_FORMAT", "plain")  # plain | json
LOGGING = {
    "version": 1,
    "disable_existing_loggers": False,
    "filters": {"request": {"()": "apps.core.logging.RequestContextFilter"}},
    "formatters": {
        "plain": {"format": "%(asctime)s %(levelname)s %(name)s [%(request_id)s]: %(message)s"},
        "json": {"()": "apps.core.logging.JsonFormatter"},
    },
    "handlers": {"console": {"class": "logging.StreamHandler", "formatter": LOG_FORMAT, "filters": ["request"]}},
    "root": {"handlers": ["console"], "level": env("LOG_LEVEL", "INFO")},
}

SENTRY_DSN = env("SENTRY_DSN")
if SENTRY_DSN and not TESTING:
    import sentry_sdk

    sentry_sdk.init(dsn=SENTRY_DSN, environment=APP_ENV, send_default_pii=False,
                    traces_sample_rate=float(env("SENTRY_TRACES_SAMPLE_RATE", "0.0")))
