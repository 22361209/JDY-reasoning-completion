FROM python:3.12-slim
WORKDIR /worker
RUN pip install --no-cache-dir --only-binary=:all: Pillow==12.2.0
COPY deploy/zero-downtime/worker_http.py services/media-worker/media.py ./
USER 10001:10001
EXPOSE 8080
CMD ["python", "-B", "media.py"]
