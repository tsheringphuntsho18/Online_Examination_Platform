#!/usr/bin/env python3
"""Generate the two Grafana dashboards as JSON (charts/monitoring/exam-monitoring/dashboards/).

The JSON files are what Git stores and Grafana's sidecar loads; this script only keeps them consistent.
Edit here, run `python3 scripts/gen-dashboards.py`, commit both. (Edits made in the Grafana UI are lost on restart.)
"""
import json
import pathlib

OUT = pathlib.Path(__file__).resolve().parent.parent / "charts/monitoring/exam-monitoring/dashboards"
PROM = {"type": "prometheus", "uid": "prometheus"}
LOKI = {"type": "loki", "uid": "loki"}
APP_NS = 'namespace="exam-app"'
SVC = 'service=~"$service"'


class Board:
    def __init__(self):
        self.panels, self.y, self.next_id = [], 0, 1

    def _id(self):
        self.next_id += 1
        return self.next_id - 1

    def row(self, title):
        self.panels.append({"type": "row", "title": title, "id": self._id(), "collapsed": False,
                            "gridPos": {"h": 1, "w": 24, "x": 0, "y": self.y}, "panels": []})
        self.y += 1

    def place(self, items, h):
        """items: list of (width, panel) laid out left → right on one line."""
        x = 0
        for w, p in items:
            p["id"] = self._id()
            p["gridPos"] = {"h": h, "w": w, "x": x, "y": self.y}
            self.panels.append(p)
            x += w
        self.y += h


def targets(*exprs, ds=PROM):
    out = []
    for i, e in enumerate(exprs):
        expr, legend = e if isinstance(e, tuple) else (e, "")
        out.append({"datasource": ds, "refId": chr(65 + i), "expr": expr, "legendFormat": legend, "range": True})
    return out


def stat(title, expr, unit="short", desc="", thresholds=None, decimals=None):
    steps = thresholds or [{"color": "text", "value": None}]
    p = {"type": "stat", "title": title, "description": desc, "datasource": PROM, "targets": targets(expr),
         "fieldConfig": {"defaults": {"unit": unit, "color": {"mode": "thresholds"},
                                      "thresholds": {"mode": "absolute", "steps": steps}}, "overrides": []},
         "options": {"reduceOptions": {"calcs": ["lastNotNull"], "values": False}, "colorMode": "value",
                     "graphMode": "area", "textMode": "value", "justifyMode": "center"}}
    if decimals is not None:
        p["fieldConfig"]["defaults"]["decimals"] = decimals
    return p


def ts(title, *exprs, unit="short", desc="", stack=False, minimum=0, legend_calcs=("mean", "max", "lastNotNull")):
    return {"type": "timeseries", "title": title, "description": desc, "datasource": PROM, "targets": targets(*exprs),
            "fieldConfig": {"defaults": {"unit": unit, "min": minimum,
                                         "custom": {"lineWidth": 2, "fillOpacity": 8, "showPoints": "never",
                                                    "spanNulls": True, "axisSoftMin": 0,
                                                    "stacking": {"mode": "normal" if stack else "none"}}},
                            "overrides": []},
            "options": {"legend": {"displayMode": "table", "placement": "right", "calcs": list(legend_calcs)},
                        "tooltip": {"mode": "multi", "sort": "desc"}}}


def table(title, expr, unit="short", desc=""):
    return {"type": "table", "title": title, "description": desc, "datasource": PROM,
            "targets": [{**targets(expr)[0], "format": "table", "instant": True, "range": False}],
            "fieldConfig": {"defaults": {"unit": unit}, "overrides": []},
            "transformations": [{"id": "organize", "options": {"excludeByName": {"Time": True}}}],
            "options": {"showHeader": True, "sortBy": [{"displayName": "Value", "desc": True}]}}


def service_var(metric="http_requests_total"):
    return {"name": "service", "label": "Service", "type": "query", "datasource": PROM,
            "query": {"query": f'label_values({metric}{{{APP_NS}}}, service)', "refId": "service"},
            "definition": f'label_values({metric}{{{APP_NS}}}, service)',
            "multi": True, "includeAll": True, "allValue": ".*", "refresh": 2, "sort": 1,
            "current": {"selected": True, "text": ["All"], "value": ["$__all"]}}


def dashboard(uid, title, desc, panels, variables, tags):
    return {"uid": uid, "title": title, "description": desc, "tags": tags, "timezone": "browser",
            "editable": True, "graphTooltip": 1, "schemaVersion": 41, "version": 1, "refresh": "10s",
            "time": {"from": "now-1h", "to": "now"}, "templating": {"list": variables},
            "annotations": {"list": [{"builtIn": 1, "datasource": {"type": "grafana", "uid": "-- Grafana --"},
                                      "enable": True, "hide": True, "iconColor": "rgba(0, 211, 255, 1)",
                                      "name": "Annotations & Alerts", "type": "dashboard"}]},
            "links": [{"title": "Other dashboards", "type": "dashboards", "tags": ["exam-platform"], "asDropdown": True}],
            "panels": panels}


GOOD = [{"color": "green", "value": None}]


def application():
    b = Board()
    b.row("Overview")
    b.place([
        (4, stat("Services up", f'count(up{{{APP_NS}, {SVC}}} == 1)', desc="Service targets Prometheus scrapes successfully",
                 thresholds=[{"color": "red", "value": None}, {"color": "green", "value": 15}])),
        (4, stat("Requests / s", f'sum(rate(http_requests_total{{{APP_NS}, {SVC}}}[$__rate_interval]))', unit="reqps", decimals=1)),
        (4, stat("5xx ratio", f'sum(rate(http_requests_total{{{APP_NS}, {SVC}, status_code=~"5.."}}[$__rate_interval])) / '
                              f'clamp_min(sum(rate(http_requests_total{{{APP_NS}, {SVC}}}[$__rate_interval])), 1e-9)',
                 unit="percentunit", decimals=2,
                 thresholds=[{"color": "green", "value": None}, {"color": "orange", "value": 0.01}, {"color": "red", "value": 0.05}])),
        (4, stat("Active exam sessions", 'max(exam_active_sessions{namespace="exam-app"})',
                 desc="Attempts in progress (global, from Redis; max() because every replica reports the same value)")),
        (4, stat("grading.queue ready", 'max(rabbitmq_detailed_queue_messages_ready{queue="grading.queue"})',
                 thresholds=[{"color": "green", "value": None}, {"color": "orange", "value": 20}, {"color": "red", "value": 100}])),
        (4, stat("Alerts firing", 'count(ALERTS{alertstate="firing", team="exam-platform"}) or vector(0)',
                 thresholds=[{"color": "green", "value": None}, {"color": "red", "value": 1}])),
    ], 4)

    b.row("Load test (k6, Phase 5): pushed by the in-cluster k6 Job via Prometheus remote write")
    K6 = 'testid=~"$testid"'
    b.place([
        (4, stat("Virtual students", f'max(k6_vus{{{K6}}}) or vector(0)', desc="k6 VUs running (scripts/k6-run.sh)")),
        (4, stat("Submits OK", f'sum(max_over_time(k6_submits_ok_total{{{K6}}}[$__range])) or vector(0)', decimals=0,
                 desc="Final submits acknowledged by the API during the selected range")),
        (8, ts("k6 requests / s by type", (f'sum by (name) (rate(k6_http_reqs_total{{{K6}}}[$__rate_interval]))', "{{name}}"), unit="reqps", stack=True)),
        (8, ts("k6 p95 latency by type", (f'max by (name) (k6_http_req_duration_p95{{{K6}}})', "{{name}}"), unit="s",
               desc="Thresholds: autosave < 800 ms, start/submit < 1.5 s")),
    ], 8)
    b.place([
        (8, ts("k6 failed requests", (f'sum(rate(k6_http_reqs_total{{{K6}, expected_response="false"}}[$__rate_interval])) / '
                                      f'clamp_min(sum(rate(k6_http_reqs_total{{{K6}}}[$__rate_interval])), 1e-9)', "failed ratio"),
               unit="percentunit", desc="Threshold: < 1 %")),
        (8, ts("k6 requests by phase", (f'sum by (phase) (rate(k6_http_reqs_total{{{K6}}}[$__rate_interval]))', "{{phase}}"), unit="reqps", stack=True,
               desc="start = exam-start surge, steady = autosaves, deadline = last 2 minutes")),
        (8, ts("Replicas during the test", ('max by (horizontalpodautoscaler) (kube_horizontalpodautoscaler_status_current_replicas{namespace="exam-app"})', "{{horizontalpodautoscaler}}"),
               legend_calcs=("min", "max", "lastNotNull"))),
    ], 8)

    b.row("HTTP — per service")
    b.place([
        (12, ts("Request rate", (f'sum by (service) (rate(http_requests_total{{{APP_NS}, {SVC}}}[$__rate_interval]))', "{{service}}"), unit="reqps")),
        (12, ts("5xx ratio", (f'sum by (service) (rate(http_requests_total{{{APP_NS}, {SVC}, status_code=~"5.."}}[$__rate_interval])) / '
                              f'sum by (service) (rate(http_requests_total{{{APP_NS}, {SVC}}}[$__rate_interval]))', "{{service}}"),
                unit="percentunit", desc="Alert ExamServiceHighErrorRate fires above 5% for 5 minutes")),
    ], 8)
    b.place([
        (12, ts("Latency p95", (f'histogram_quantile(0.95, sum by (service, le) (rate(http_request_duration_seconds_bucket{{{APP_NS}, {SVC}}}[$__rate_interval])))', "{{service}}"),
                unit="s", desc="Alert ExamServiceHighLatency fires above 1 s for 5 minutes")),
        (12, table("Slowest routes (p95, last 15 min)",
                   f'topk(10, histogram_quantile(0.95, sum by (service, method, route, le) (rate(http_request_duration_seconds_bucket{{{APP_NS}, {SVC}, route!="unmatched"}}[15m]))))',
                   unit="s")),
    ], 8)

    b.row("Exam flow")
    b.place([
        (8, ts("Active exam sessions", ('max(exam_active_sessions{namespace="exam-app"})', "active attempts"),
               desc="Drives the exam-session HPA (target 100 per pod)")),
        (8, ts("Answer saves / s", ('sum by (type) (rate(answer_saves_total{namespace="exam-app"}[$__rate_interval]))', "{{type}}"),
               unit="ops", stack=True, desc="Drives the answer-submission HPA (target 50/s per pod)")),
        (8, ts("grading.queue", ('max(rabbitmq_detailed_queue_messages_ready{queue="grading.queue"})', "ready"),
               ('max(rabbitmq_detailed_queue_messages_unacked{queue="grading.queue"})', "unacked"),
               desc="Ready messages drive the auto-grading HPA (target 20 per pod)")),
    ], 8)
    b.place([
        (8, ts("Submissions", ('sum by (reason) (rate(submissions_finalized_total{namespace="exam-app"}[$__rate_interval]))', "finalized: {{reason}}"),
               ('sum by (result) (rate(submissions_graded_total{namespace="exam-app"}[$__rate_interval]))', "graded: {{result}}"), unit="ops")),
        (8, ts("Grading duration p95", ('histogram_quantile(0.95, sum by (le) (rate(grading_duration_seconds_bucket{namespace="exam-app"}[$__rate_interval])))', "p95"), unit="s")),
        (8, ts("Autoscaled replicas", ('max by (horizontalpodautoscaler) (kube_horizontalpodautoscaler_status_current_replicas{namespace="exam-app"})', "{{horizontalpodautoscaler}}"),
               legend_calcs=("min", "max", "lastNotNull"))),
    ], 8)
    b.place([
        (8, ts("Events consumed", (f'sum by (queue, outcome) (rate(amqp_messages_consumed_total{{{APP_NS}, {SVC}}}[$__rate_interval]))', "{{queue}} {{outcome}}"), unit="ops")),
        (8, ts("Outbox pending events", (f'max by (service) (outbox_pending_events{{{APP_NS}, {SVC}}})', "{{service}}"),
               desc="Events committed with the state, not yet relayed to RabbitMQ")),
        (8, ts("Business events", ('sum(rate(logins_total{namespace="exam-app"}[$__rate_interval]))', "logins"),
               ('sum(rate(exam_sessions_started_total{namespace="exam-app"}[$__rate_interval]))', "attempts started"),
               ('sum(rate(results_published_total{namespace="exam-app"}[$__rate_interval]))', "results published"),
               ('sum(rate(proctoring_events_total{namespace="exam-app"}[$__rate_interval]))', "proctoring events"), unit="ops")),
    ], 8)

    b.row("Logs")
    b.place([
        (24, {"type": "logs", "title": "Service logs (click a line → trace_id → Jaeger)", "datasource": LOKI,
              "targets": [{"datasource": LOKI, "refId": "A",
                           "expr": '{namespace="exam-app", app=~"$service", level=~"$level"} |= "$search"'}],
              "options": {"showTime": True, "wrapLogMessage": True, "prettifyLogMessage": False, "enableLogDetails": True,
                          "sortOrder": "Descending", "dedupStrategy": "none"}}),
    ], 12)

    level = {"name": "level", "label": "Log level", "type": "custom", "query": "error,warn,info,debug",
             "multi": True, "includeAll": True, "allValue": ".+",
             "current": {"selected": True, "text": ["All"], "value": ["$__all"]},
             "options": []}
    search = {"name": "search", "label": "Log contains", "type": "textbox", "query": "", "current": {"text": "", "value": ""}}
    testid = {"name": "testid", "label": "k6 test", "type": "query", "datasource": PROM,
              "query": {"query": "label_values(k6_vus, testid)", "refId": "testid"}, "definition": "label_values(k6_vus, testid)",
              "multi": True, "includeAll": True, "allValue": ".*", "refresh": 2, "sort": 2,
              "current": {"selected": True, "text": ["All"], "value": ["$__all"]}}
    return dashboard("exam-app", "Exam Platform – Application",
                     "HTTP golden signals per service, the exam flow (sessions, saves, grading), k6 load tests and logs.",
                     b.panels, [service_var(), level, search, testid], ["exam-platform"])


def infrastructure():
    b = Board()
    POD = 'namespace="exam-app", container=~"$service"'
    b.row("Cluster")
    b.place([
        (6, stat("Nodes ready", 'sum(kube_node_status_condition{condition="Ready", status="true"})', thresholds=GOOD)),
        (6, stat("Pods running (exam-*)", 'sum(kube_pod_status_phase{namespace=~"exam-.*", phase="Running"})', thresholds=GOOD)),
        (6, stat("Restarts (1 h)", 'sum(increase(kube_pod_container_status_restarts_total{namespace=~"exam-.*"}[1h])) or vector(0)',
                 decimals=0, thresholds=[{"color": "green", "value": None}, {"color": "orange", "value": 1}])),
        (6, stat("Pods not ready", 'sum(kube_pod_status_ready{namespace=~"exam-.*", condition="false"}) or vector(0)',
                 thresholds=[{"color": "green", "value": None}, {"color": "red", "value": 1}])),
    ], 4)
    b.place([
        (12, ts("Node CPU", ('1 - avg by (instance) (rate(node_cpu_seconds_total{mode="idle"}[$__rate_interval]))', "{{instance}}"), unit="percentunit")),
        (12, ts("Node memory used", ('1 - node_memory_MemAvailable_bytes / node_memory_MemTotal_bytes', "{{instance}}"), unit="percentunit")),
    ], 7)

    b.row("Services — pods")
    b.place([
        (12, ts("CPU by service", (f'sum by (container) (rate(container_cpu_usage_seconds_total{{{POD}}}[$__rate_interval]))', "{{container}}"), unit="cores")),
        (12, ts("Memory (working set) by service", (f'sum by (container) (container_memory_working_set_bytes{{{POD}}})', "{{container}}"), unit="bytes")),
    ], 8)
    b.place([
        (8, ts("Replicas by service", ('sum by (deployment) (kube_deployment_status_replicas_available{namespace="exam-app", deployment=~"$service"})', "{{deployment}}"),
               legend_calcs=("min", "max", "lastNotNull"))),
        (8, ts("HPA: current vs max", ('max by (horizontalpodautoscaler) (kube_horizontalpodautoscaler_status_current_replicas{namespace="exam-app"})', "{{horizontalpodautoscaler}} current"),
               ('max by (horizontalpodautoscaler) (kube_horizontalpodautoscaler_spec_max_replicas{namespace="exam-app"})', "{{horizontalpodautoscaler}} max"),
               legend_calcs=("lastNotNull",))),
        (8, table("Container restarts (1 h)", 'sum by (namespace, pod) (increase(kube_pod_container_status_restarts_total{namespace=~"exam-.*"}[1h])) > 0')),
    ], 8)

    b.row("PostgreSQL (CloudNativePG)")
    b.place([
        (4, stat("PostgreSQL up", 'max(cnpg_collector_up{namespace="exam-data"})',
                 thresholds=[{"color": "red", "value": None}, {"color": "green", "value": 1}])),
        (10, ts("Connections by database", ('sum by (datname) (cnpg_backends_total{namespace="exam-data", datname!=""})', "{{datname}}"), stack=True)),
        (10, ts("Transactions / s", ('sum by (datname) (rate(cnpg_pg_stat_database_xact_commit{namespace="exam-data", datname=~".+_db"}[$__rate_interval]))', "{{datname}}"), unit="ops", stack=True)),
    ], 8)
    b.place([
        (12, ts("Database size", ('max by (datname) (cnpg_pg_database_size_bytes{namespace="exam-data", datname=~".+_db"})', "{{datname}}"), unit="bytes")),
        (12, ts("WAL / replication lag", ('max(cnpg_pg_replication_lag{namespace="exam-data"})', "replication lag"),
                ('max(cnpg_collector_pg_wal{namespace="exam-data", value="size"})', "WAL size"), unit="short")),
    ], 7)

    b.row("RabbitMQ")
    b.place([
        (12, ts("Messages ready by queue", ('max by (queue) (rabbitmq_detailed_queue_messages_ready{queue!~".*\\\\.(retry|dlq)$"})', "{{queue}}"))),
        (6, ts("Dead-lettered (dlq depth)", ('max by (queue) (rabbitmq_detailed_queue_messages{queue=~".*\\\\.dlq$"}) > 0', "{{queue}}"))),
        (6, ts("Throughput", ('sum(rate(rabbitmq_global_messages_received_total[$__rate_interval]))', "published"),
               ('sum(rate(rabbitmq_global_messages_delivered_total[$__rate_interval]))', "delivered"), unit="ops")),
    ], 8)
    b.place([
        (8, stat("Connections", 'sum(rabbitmq_connections)')),
        (8, stat("Consumers", 'sum(rabbitmq_consumers)')),
        (8, stat("Broker memory", 'sum(rabbitmq_process_resident_memory_bytes)', unit="bytes")),
    ], 4)

    b.row("Valkey (Redis-compatible)")
    b.place([
        (4, stat("Valkey up", 'max(redis_up)', thresholds=[{"color": "red", "value": None}, {"color": "green", "value": 1}])),
        (4, stat("Clients", 'sum(redis_connected_clients)')),
        (8, ts("Commands / s", ('sum(rate(redis_commands_processed_total[$__rate_interval]))', "commands"), unit="ops")),
        (8, ts("Memory used", ('max(redis_memory_used_bytes)', "used"), ('max(redis_memory_max_bytes) > 0', "maxmemory"), unit="bytes")),
    ], 7)

    return dashboard("exam-infra", "Exam Platform – Infrastructure",
                     "Nodes, pods per service, autoscaling and the data layer (PostgreSQL, RabbitMQ, Valkey).",
                     b.panels, [service_var("http_requests_total")], ["exam-platform"])


if __name__ == "__main__":
    OUT.mkdir(parents=True, exist_ok=True)
    for name, board in (("exam-application.json", application()), ("exam-infrastructure.json", infrastructure())):
        (OUT / name).write_text(json.dumps(board, indent=2) + "\n")
        print(f"wrote {OUT / name} ({len(board['panels'])} panels)")
