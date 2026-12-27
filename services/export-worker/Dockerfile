FROM python:3.12-slim
WORKDIR /worker
COPY deploy/zero-downtime/worker_http.py services/export-worker/engine.py services/export-worker/render.py ./
USER 10001:10001
EXPOSE 8080
CMD ["python", "-B", "engine.py"]
