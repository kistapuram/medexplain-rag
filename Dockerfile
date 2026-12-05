FROM python:3.11-slim

ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1 PIP_NO_CACHE_DIR=1 \
    FLASK_DEBUG=0 TRUST_PROXY=1 SESSION_COOKIE_SECURE=1 PORT=8000

WORKDIR /srv

# libgomp is needed by faiss and scikit-learn.
RUN apt-get update && apt-get install -y --no-install-recommends libgomp1 && rm -rf /var/lib/apt/lists/*

COPY requirements.txt requirements-deploy.txt ./
RUN pip install -r requirements-deploy.txt

COPY . .
RUN python scripts/train_outcome_model.py \
    && useradd --create-home appuser \
    && mkdir -p instance && chown -R appuser instance

USER appuser
EXPOSE 8000

# One process: the rate limiter keeps its counts in memory.
CMD ["sh", "-c", "gunicorn wsgi:app --bind 0.0.0.0:${PORT} --workers 1 --threads 8 --timeout 120 --access-logfile -"]
