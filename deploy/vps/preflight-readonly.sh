#!/usr/bin/env bash
# Local VPS execution after authorized SSH. No sudo, writes, logs or secrets.
set -u
echo '=== Current host capacity ==='
date -Is
uname -sr
nproc
uptime
free -m
df -h / /srv 2>/dev/null || df -h /
df -i / /srv 2>/dev/null || true
echo '=== CPU / memory pressure (if available) ==='
for f in /proc/pressure/cpu /proc/pressure/memory /proc/pressure/io; do
  if [ -r "$f" ]; then printf '%s\n' "$f"; cat "$f"; fi
done
echo '=== Listening TCP ports (numbers only) ==='
ss -H -lnt 2>/dev/null | awk '{n=$4;sub(/^.*:/,"",n);print n}' | sort -nu
echo '=== DNS ==='
getent ahostsv4 foto.etijucas.com.br | awk '{print $1}' | sort -u
if command -v dig >/dev/null; then
  dig +short A foto.etijucas.com.br
  dig +short AAAA foto.etijucas.com.br
  dig +short CAA foto.etijucas.com.br
fi
echo '=== Installed tooling ==='
for tool in docker stackctl caddy ffmpeg ffprobe; do command -v "$tool" || true; done
echo 'Use the approved operator interface separately for live stack status, limits, network membership and config validation.'
echo 'Do not paste raw infrastructure output into public Git.'
