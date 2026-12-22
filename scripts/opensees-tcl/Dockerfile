# OpenSees (Tcl interpreter) at the release requirements-verify.txt pins for OpenSeesPy, for tests that run exported .tcl scripts.
# OpenSees publishes no Linux Tcl binary. Build: scripts/opensees-tcl/build.sh; then tests find the image (or OPENSEES_TCL=<command>).
FROM ubuntu:24.04
ARG OPENSEES_REF=v3.8.0
RUN apt-get update && DEBIAN_FRONTEND=noninteractive apt-get install -y --no-install-recommends \
    build-essential cmake gfortran git ca-certificates tcl-dev tk-dev libopenblas-dev liblapack-dev libhdf5-dev zlib1g-dev libeigen3-dev python3-dev \
    && rm -rf /var/lib/apt/lists/*
RUN git clone --depth 1 --branch ${OPENSEES_REF} https://github.com/OpenSees/OpenSees.git /src
WORKDIR /src/build
RUN cmake .. -DCMAKE_BUILD_TYPE=Release && cmake --build . --target OpenSees -j"$(nproc)" \
    && cp "$(find . -type f -name OpenSees -perm -u+x | head -1)" /usr/local/bin/OpenSees && cd / && rm -rf /src
WORKDIR /work
ENTRYPOINT ["OpenSees"]
