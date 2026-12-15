#!/usr/bin/env bash
# Snapshot stdout; no sudo, writes, secrets, deploy or load test.
set -u
docker_ok=false
case "${1:-}" in "") ;; --docker) docker_ok=true;; *) echo 'Usage: preflight-readonly.sh [--docker]' >&2; exit 2;; esac
if [ "$#" -gt 1 ]; then exit 2; fi
run() { printf '\n=== %s ===\n' "$1"; shift; if ! "$@"; then echo 'UNKNOWN: unavailable or denied'; fi; }
run Timestamp date -Is
run Kernel uname -sr
run CPU nproc
run Load uptime
run Memory free -m
run Disk df -h / /srv
run Inodes df -i / /srv
for f in /proc/pressure/cpu /proc/pressure/memory /proc/pressure/io; do
  if [ -r "$f" ]; then run "Pressure $f" cat "$f"; else echo "UNKNOWN: $f"; fi
done
run 'TCP listeners (private)' ss -H -lnt
run 'DNS IPv4 (private)' getent ahostsv4 foto.etijucas.com.br
if command -v dig >/dev/null; then
  for rr in A AAAA CAA; do run "DNS $rr" dig +time=3 +tries=1 +short "$rr" foto.etijucas.com.br; done
else echo 'UNKNOWN: dig unavailable'; fi
for tool in docker stackctl caddy ffmpeg ffprobe; do command -v "$tool" || echo "UNKNOWN: $tool"; done
if command -v systemctl >/dev/null; then run 'Asterisk' systemctl is-active asterisk; run 'Failed units' systemctl --failed --no-legend --no-pager; fi
if "$docker_ok"; then
  run 'Docker version' docker --version
  run 'Compose version' docker compose version
  run 'Containers (private)' docker ps -a --format 'table {{.Names}}\t{{.Image}}\t{{.Status}}\t{{.Ports}}'
  run Networks docker network ls --format 'table {{.Name}}\t{{.Driver}}\t{{.Scope}}'
  run Resources docker stats --no-stream --format 'table {{.Name}}\t{{.CPUPerc}}\t{{.MemUsage}}\t{{.BlockIO}}\t{{.PIDs}}'
else echo 'UNKNOWN: Docker inventory skipped; --docker only with existing authorized access'; fi
echo 'Snapshot only; not health proof. Inspect permitted stackctl status/health separately. Store privately.'
