FROM python:3.12-slim
ENV PYTHONUNBUFFERED=1 PYTHONDONTWRITEBYTECODE=1 APP_ENV=production
WORKDIR /srv
COPY requirements.txt .
RUN python -m pip install --no-cache-dir -r requirements.txt
COPY app/ app/
RUN chmod -R a+rX app
USER 10001:10001
CMD ["sh", "-c", "exec gunicorn --no-control-socket --worker-class gthread --workers 1 --threads 4 --bind 0.0.0.0:${PORT:-5000} 'app:create_app()'"]
