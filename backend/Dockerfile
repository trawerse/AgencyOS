# Trawerse ERP API image. The same image runs the API (default command), the Celery worker and beat, and the
# one-off migrate job; docker-compose.yml picks the command for each.
FROM python:3.12-slim

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PIP_NO_CACHE_DIR=1 \
    PIP_DISABLE_PIP_VERSION_CHECK=1

WORKDIR /app

COPY requirements.txt .
RUN pip install -r requirements.txt

COPY . .
RUN DJANGO_DEBUG=true python manage.py collectstatic --noinput

# Run as an unprivileged user. /data/media is the uploads volume; creating it here gives a fresh
# named volume the right owner.
RUN useradd --system --uid 10001 --no-create-home app \
    && mkdir -p /data/media \
    && chown -R app /data/media
USER app

EXPOSE 8000
# Migrations are not run here: the "migrate" service in docker-compose.yml runs them once before the API starts,
# so several API containers never race each other. Gunicorn settings: gunicorn.conf.py.
CMD ["gunicorn", "config.wsgi:application"]
