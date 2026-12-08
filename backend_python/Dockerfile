FROM python:3.12-slim
WORKDIR /app
ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1
COPY requirements.txt ./
RUN pip install --no-cache-dir -r requirements.txt
COPY crm.py config.py mail.py main.py manage.py models.py alembic.ini ./
COPY migrations ./migrations
RUN useradd --system --no-create-home cognify
USER cognify
EXPOSE 8000
CMD ["sh", "-c", "alembic upgrade head && exec uvicorn main:app --host 0.0.0.0 --port 8000 --no-proxy-headers --no-access-log"]
