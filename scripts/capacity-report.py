#!/usr/bin/env python3
"""Capacity figures for one k6 run, from Prometheus (via the API-server service proxy) + the k6 summary.

  python3 scripts/capacity-report.py <results-dir> <start-epoch> <end-epoch> <vus>   > <results-dir>/capacity.md
Also writes <results-dir>/capacity.json (used by docs/capacity-plan.md). The window is extended by 6 minutes after
the test so the HPA scale-down (120 s stabilization + policy) is included.
"""
import json
import subprocess
import sys
import urllib.parse

out_dir, start, end, vus = sys.argv[1], int(sys.argv[2]), int(sys.argv[3]), int(sys.argv[4])
# optional 5th arg: stop the tail here (e.g. when the next test started), so runs do not overlap
END_TAIL = min(end + 360, int(sys.argv[5])) if len(sys.argv) > 5 else end + 360
PROXY = "/api/v1/namespaces/monitoring/services/kps-prometheus:9090/proxy/api/v1/"
HPAS = {"api-gateway": 2, "exam-session-service": 2, "answer-submission-service": 2, "auto-grading-service": 1}
APP = 'namespace="exam-app"'


def prom(path, **params):
    raw = subprocess.run(["kubectl", "get", "--raw", PROXY + path + "?" + urllib.parse.urlencode(params)],
                         capture_output=True, text=True, check=True).stdout
    return json.loads(raw)["data"]["result"]


def series(q, step=15, s=start, e=END_TAIL):
    return prom("query_range", query=q, start=s, end=e, step=step)


def by(result, label):
    return {r["metric"].get(label, ""): [(float(t), float(v)) for t, v in r["values"] if v not in ("NaN", "+Inf")] for r in result}


def peak(vals):
    return max((v for _, v in vals), default=0.0)


def mean(vals):
    v = [x for _, x in vals]
    return sum(v) / len(v) if v else 0.0


data = {"vus": vus, "start": start, "end": end, "services": {}, "hpa": {}, "nodes": {}}

# ---- HPAs: replicas reached, time to scale up (first > min) and back to min after the test
rep = by(series('max by (horizontalpodautoscaler) (kube_horizontalpodautoscaler_status_current_replicas{%s})' % APP), "horizontalpodautoscaler")
for hpa, mn in HPAS.items():
    vals = rep.get(hpa, [])
    mx = int(peak(vals)) if vals else mn
    up = next((t for t, v in vals if v > mn), None)
    down = next((t for t, v in vals if up and t > up and v <= mn), None)
    data["hpa"][hpa] = {"min": mn, "max_reached": mx, "scale_up_at_s": round(up - start) if up else None,
                        "back_to_min_at_s": round(down - start) if down else None,
                        "scaled_for_s": round(down - up) if up and down else None}

# ---- per service CPU / memory (sum over its pods), p95 latency and 5xx ratio over the test window
cpu = by(series('sum by (container) (rate(container_cpu_usage_seconds_total{%s, container!="", container!="POD"}[1m]))' % APP, e=end), "container")
mem = by(series('sum by (container) (container_memory_working_set_bytes{%s, container!="", container!="POD"})' % APP, e=end), "container")
p95 = by(series('histogram_quantile(0.95, sum by (service, le) (rate(http_request_duration_seconds_bucket{%s}[1m])))' % APP, e=end), "service")
rng = f"{max(60, end - start)}s"
err = {r["metric"]["service"]: float(r["value"][1]) for r in prom("query", time=end, query=(
    f'sum by (service) (increase(http_requests_total{{{APP}, status_code=~"5.."}}[{rng}])) / '
    f'clamp_min(sum by (service) (increase(http_requests_total{{{APP}}}[{rng}])), 1)'))}
req = {r["metric"]["service"]: float(r["value"][1]) for r in prom("query", time=end, query=(
    f'sum by (service) (increase(http_requests_total{{{APP}}}[{rng}]))'))}
for svc in sorted(set(cpu) | set(mem)):
    data["services"][svc] = {
        "cpu_avg_cores": round(mean(cpu.get(svc, [])), 3), "cpu_peak_cores": round(peak(cpu.get(svc, [])), 3),
        "mem_peak_mib": round(peak(mem.get(svc, [])) / 2**20), "p95_peak_ms": round(peak(p95.get(svc, [])) * 1000),
        "requests": int(req.get(svc, 0)), "error_rate": round(err.get(svc, 0.0), 5)}

# ---- grading.queue backlog, nodes
q = series('max(rabbitmq_detailed_queue_messages_ready{queue="grading.queue"})')
data["grading_queue_peak"] = int(peak(q[0]["values"] and [(float(t), float(v)) for t, v in q[0]["values"]])) if q else 0
ncpu = by(series('1 - avg by (instance) (rate(node_cpu_seconds_total{mode="idle"}[1m]))', e=end), "instance")
nmem = by(series('1 - node_memory_MemAvailable_bytes / node_memory_MemTotal_bytes', e=end), "instance")
for inst in ncpu:
    data["nodes"][inst] = {"cpu_peak": round(peak(ncpu[inst]), 3), "cpu_avg": round(mean(ncpu[inst]), 3),
                           "mem_peak": round(peak(nmem.get(inst, [])), 3)}

# ---- k6
try:
    k6 = json.load(open(f"{out_dir}/k6-summary.json"))["metrics"]
except Exception:
    k6 = {}
kv = lambda k, s: (k6.get(k, {}).get("values", {}) or {}).get(s)
data["k6"] = {"requests": kv("http_reqs", "count"), "rps": kv("http_reqs", "rate"), "failed_rate": kv("http_req_failed", "rate"),
              "submits_ok": kv("submits_ok", "count"), "submits_failed": kv("submits_failed", "count"),
              "p95_ms": {n: kv(f"http_req_duration{{name:{n}}}", "p(95)") for n in
                         ["login", "list_exams", "start", "questions", "autosave", "proctor", "submit", "poll", "result"]},
              "thresholds_ok": all(t.get("ok", True) for m in k6.values() for t in (m.get("thresholds") or {}).values())}
json.dump(data, open(f"{out_dir}/capacity.json", "w"), indent=2)

# ---- markdown
f = lambda x, d=0: "-" if x is None else (f"{x:.{d}f}" if isinstance(x, float) else str(x))
print(f"# Capacity figures — {vus} VUs\n")
k = data["k6"]
print(f"k6: {f(k['requests'])} requests ({f(k['rps'], 1)}/s), failed {f((k['failed_rate'] or 0) * 100, 2)} %, "
      f"submits ok {f(k['submits_ok'])} / failed {f(k['submits_failed'] or 0)}, thresholds {'PASS' if k['thresholds_ok'] else 'FAIL'}\n")
print("| request | p95 (ms) |\n|---|---|")
for n, v in k["p95_ms"].items():
    if v is not None:
        print(f"| {n} | {v:.0f} |")
print(f"\nTest: {round((end - start) / 60, 1)} min. Times are seconds after the k6 start (load ramps 0 → {vus} VUs in the first 60 s).\n")
print("| HPA | min | max reached | first scale-up at | back to min at | above min for |\n|---|---|---|---|---|---|")
for h, v in data["hpa"].items():
    print(f"| {h} | {v['min']} | {v['max_reached']} | {f(v['scale_up_at_s'])} s | {f(v['back_to_min_at_s'])} s | {f(v['scaled_for_s'])} s |")
print(f"\ngrading.queue peak backlog: {data['grading_queue_peak']}\n")
print("| service | requests | 5xx rate | p95 peak (ms) | CPU avg / peak (cores) | memory peak (MiB) |\n|---|---|---|---|---|---|")
for s, v in sorted(data["services"].items(), key=lambda x: -x[1]["cpu_peak_cores"]):
    print(f"| {s} | {v['requests']} | {v['error_rate'] * 100:.2f} % | {v['p95_peak_ms']} | {v['cpu_avg_cores']} / {v['cpu_peak_cores']} | {v['mem_peak_mib']} |")
print("\n| node | CPU avg / peak | memory peak |\n|---|---|---|")
for n, v in data["nodes"].items():
    print(f"| {n} | {v['cpu_avg'] * 100:.0f} % / {v['cpu_peak'] * 100:.0f} % | {v['mem_peak'] * 100:.0f} % |")
