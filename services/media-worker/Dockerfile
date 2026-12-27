FROM python:3.12.16-slim-trixie@sha256:df5f432ededef71dda688441d1e57f631b2427541ac6cce5cf65da41745d3f76
WORKDIR /worker
RUN pip install --no-cache-dir --only-binary=:all: Pillow==12.2.0
COPY deploy/zero-downtime/worker_http.py deploy/zero-downtime/worker_process.py services/media-worker/media.py ./
USER 10001:10001
EXPOSE 8080
HEALTHCHECK --interval=15s --timeout=3s --retries=3 CMD ["python", "-IBc", "import urllib.request; urllib.request.urlopen('http://127.0.0.1:8080/healthz',timeout=2).close()"]
CMD ["python", "-B", "media.py"]
