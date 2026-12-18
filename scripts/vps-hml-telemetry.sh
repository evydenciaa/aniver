#!/usr/bin/env bash
# Read-only forensic telemetry collector for ANIVER homologation stack (aniver-hml).
# Collects per-container PSS/RSS, cgroup v2 memory.current/peak/oom_kill, cpu.stat throttling,
# Redis memory & ops pressure, queue depths + oldest-job age, and host/neighbor health.
# Strictly read-only: NEVER restarts, modifies, or interferes with any container.
set -euo pipefail

PROJECT="${1:-aniver-hml}"
if [[ "$PROJECT" != "aniver-hml" && "$PROJECT" != "aniver-integration" ]]; then
  echo "BLOCKED: telemetry script defaults to aniver-hml / aniver-integration only (got '$PROJECT')." >&2
  exit 2
fi

echo "=== TIMESTAMP: $(date -Is) | PROJECT: $PROJECT ==="
echo "--- HOST MEMORY & PSI ---"
grep -E '^(MemTotal|MemAvailable|SwapTotal|SwapFree):' /proc/meminfo
[ -r /proc/pressure/memory ] && echo "mem_psi: $(tr '\n' ' ' < /proc/pressure/memory)"
[ -r /proc/pressure/cpu ] && echo "cpu_psi: $(tr '\n' ' ' < /proc/pressure/cpu)"

echo "--- PER-CONTAINER CGROUP v2 & PSS/RSS ---"
printf "%-32s %8s %8s %8s %8s %8s %10s %10s\n" "CONTAINER" "CUR_MiB" "PEAK_MiB" "PSS_MiB" "RSS_MiB" "OOM_KILL" "THROT_CNT" "THROT_MS"

for cid in $(docker ps -q --filter "label=com.docker.compose.project=${PROJECT}" | sort); do
  name=$(docker inspect --format '{{.Name}}' "$cid" | sed 's|^/||')
  pid=$(docker inspect --format '{{.State.Pid}}' "$cid")
  full_id=$(docker inspect --format '{{.Id}}' "$cid")

  cg_path=""
  for cand in \
    "/sys/fs/cgroup/system.slice/docker-${full_id}.scope" \
    "/sys/fs/cgroup/docker/${full_id}"; do
    if [ -d "$cand" ]; then
      cg_path="$cand"
      break
    fi
  done

  cur_mib="?"
  peak_mib="?"
  oom_kill="?"
  throt_cnt="?"
  throt_ms="?"
  if [ -n "$cg_path" ]; then
    [ -r "$cg_path/memory.current" ] && cur_mib=$(awk '{printf "%.1f", $1/1048576}' "$cg_path/memory.current")
    [ -r "$cg_path/memory.peak" ] && peak_mib=$(awk '{printf "%.1f", $1/1048576}' "$cg_path/memory.peak")
    [ -r "$cg_path/memory.events" ] && oom_kill=$(awk '$1=="oom_kill"{print $2}' "$cg_path/memory.events")
    if [ -r "$cg_path/cpu.stat" ]; then
      throt_cnt=$(awk '$1=="nr_throttled"{print $2}' "$cg_path/cpu.stat")
      throt_ms=$(awk '$1=="throttled_usec"{printf "%.1f", $2/1000}' "$cg_path/cpu.stat")
    fi
  fi

  # Sum PSS & RSS across all PIDs in container cgroup (or main PID fallback)
  pss_kb=0
  rss_kb=0
  if [ -n "$cg_path" ] && [ -r "$cg_path/cgroup.procs" ]; then
    while read -r p; do
      if [ -r "/proc/${p}/smaps_rollup" ]; then
        pk=$(awk '$1=="Pss:"{print $2}' "/proc/${p}/smaps_rollup" 2>/dev/null || echo 0)
        rk=$(awk '$1=="Rss:"{print $2}' "/proc/${p}/smaps_rollup" 2>/dev/null || echo 0)
        pss_kb=$((pss_kb + ${pk:-0}))
        rss_kb=$((rss_kb + ${rk:-0}))
      fi
    done < "$cg_path/cgroup.procs"
  elif [ -r "/proc/${pid}/smaps_rollup" ]; then
    pss_kb=$(awk '$1=="Pss:"{print $2}' "/proc/${pid}/smaps_rollup" 2>/dev/null || echo 0)
    rss_kb=$(awk '$1=="Rss:"{print $2}' "/proc/${pid}/smaps_rollup" 2>/dev/null || echo 0)
  fi
  pss_mib=$(awk -v k="$pss_kb" 'BEGIN{printf "%.1f", k/1024}')
  rss_mib=$(awk -v k="$rss_kb" 'BEGIN{printf "%.1f", k/1024}')

  printf "%-32s %8s %8s %8s %8s %8s %10s %10s\n" \
    "$name" "$cur_mib" "$peak_mib" "$pss_mib" "$rss_mib" "$oom_kill" "$throt_cnt" "$throt_ms"
done

echo "--- REDIS PRESSURE & QUEUE DEPTHS ---"
redis_cid=$(docker ps -q --filter "label=com.docker.compose.project=${PROJECT}" --filter "label=com.docker.compose.service=redis" | head -n1)
if [ -n "$redis_cid" ]; then
  docker exec "$redis_cid" redis-cli INFO memory | grep -E '^(used_memory_human|used_memory_rss_human|used_memory_peak_human|maxmemory_human|mem_fragmentation_ratio):' || true
  docker exec "$redis_cid" redis-cli INFO stats | grep -E '^(instantaneous_ops_per_sec|evicted_keys|rejected_connections|keyspace_hits|keyspace_misses):' || true
  for q in inbound manual-photo whatsapp-photo video publish realtime reconcile reaction; do
    len=$(docker exec "$redis_cid" redis-cli LLEN "aniver_queues:${q}" 2>/dev/null || echo "?")
    echo "queue.${q}: ${len}"
  done
fi

echo "--- POSTGRES OLDEST PENDING QUEUE AGE ---"
pg_cid=$(docker ps -q --filter "label=com.docker.compose.project=${PROJECT}" --filter "label=com.docker.compose.service=postgres" | head -n1)
if [ -n "$pg_cid" ]; then
  docker exec "$pg_cid" sh -c 'psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" -Atc "
    SELECT '\''processing_runs_pending:'\'' || COUNT(*) || '\'' oldest_sec:'\'' || COALESCE(ROUND(EXTRACT(EPOCH FROM (NOW() - MIN(created_at)))),0)
      FROM processing_runs WHERE state IN ('\''pending'\'','\''running'\'','\''retrying'\'');
    SELECT '\''outbox_pending:'\'' || COUNT(*) || '\'' oldest_sec:'\'' || COALESCE(ROUND(EXTRACT(EPOCH FROM (NOW() - MIN(created_at)))),0)
      FROM outbox WHERE state IN ('\''pending'\'','\''processing'\'');
    SELECT '\''reactions_pending:'\'' || COUNT(*) || '\'' oldest_sec:'\'' || COALESCE(ROUND(EXTRACT(EPOCH FROM (NOW() - MIN(created_at)))),0)
      FROM reaction_intents WHERE state IN ('\''pending'\'','\''sending'\'');
  "' || true
fi

echo "--- NEIGHBOR CONTAINERS HEALTH (NON-ANIVER) ---"
docker ps --format '{{.Names}}\t{{.Status}}' | grep -v "^${PROJECT}-" | sort
