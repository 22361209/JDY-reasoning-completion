FROM eclipse-temurin:21-jdk-noble

RUN apt-get update \
    && apt-get install -y --no-install-recommends curl postgresql-client-16 python3-venv libseccomp2 fonts-wqy-zenhei fonts-dejavu-core \
    && rm -rf /var/lib/apt/lists/*

ENV BLD_QUALITY_PYTHON=/opt/quality/bin/python BLD_PRIVATE_ROOT=/var/lib/bld/quality
COPY quality-requirements.txt /opt/quality-requirements.txt
RUN python3 -m venv /opt/quality \
    && /opt/quality/bin/pip install --no-cache-dir --only-binary=:all: --require-hashes -r /opt/quality-requirements.txt \
    && install -d -m 0700 /var/lib/bld/quality
WORKDIR /workspace

COPY .mvn .mvn
COPY mvnw pom.xml ./
RUN --mount=type=cache,target=/root/.m2 chmod +x mvnw \
    && ./mvnw -Pcontainer-dev dependency:go-offline \
    && ./mvnw -Pcontainer-dev -DskipTests test-compile \
    && mkdir /opt/bld-maven && cp -a /root/.m2/repository /root/.m2/wrapper /opt/bld-maven/

COPY src src
COPY container-dev.sh ./
RUN chmod +x container-dev.sh

EXPOSE 8080
CMD ["./container-dev.sh"]
