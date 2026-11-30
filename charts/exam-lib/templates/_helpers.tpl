{{/* ------------------------------------------------------------------ names & labels */}}
{{- define "exam-lib.name" -}}
{{- .Values.nameOverride | default .Chart.Name | trunc 63 | trimSuffix "-" -}}
{{- end -}}

{{- define "exam-lib.selectorLabels" -}}
app.kubernetes.io/name: {{ include "exam-lib.name" . }}
app.kubernetes.io/instance: {{ .Release.Name }}
{{- end -}}

{{- define "exam-lib.labels" -}}
{{ include "exam-lib.selectorLabels" . }}
app.kubernetes.io/version: {{ .Values.image.tag | default .Chart.AppVersion | toString | trunc 63 | quote }}
app.kubernetes.io/component: {{ .Values.component | default "backend" }}
app.kubernetes.io/part-of: exam-platform
app.kubernetes.io/managed-by: {{ .Release.Service }}
helm.sh/chart: {{ printf "%s-%s" .Chart.Name .Chart.Version | replace "+" "_" }}
{{- end -}}

{{- define "exam-lib.secretName" -}}
{{- (.Values.secret | default dict).name | default (printf "%s-secret" (include "exam-lib.name" .)) -}}
{{- end -}}

{{/* ------------------------------------------------------------------ environment
Common, non-secret settings shared by every service (12-factor). Service-specific `env` values win.
Upstream URLs point at the in-cluster Services in this namespace (all listen on 3000). */}}
{{- define "exam-lib.env" -}}
{{- $ns := .Release.Namespace -}}
{{- $svc := dict -}}
{{- range $k, $host := dict
      "AUTH_SERVICE_URL" "auth-service" "USER_SERVICE_URL" "user-service" "COURSE_SERVICE_URL" "course-service"
      "QUESTION_BANK_SERVICE_URL" "question-bank-service" "EXAM_MANAGEMENT_SERVICE_URL" "exam-management-service"
      "SCHEDULING_SERVICE_URL" "scheduling-service" "EXAM_SESSION_SERVICE_URL" "exam-session-service"
      "ANSWER_SUBMISSION_SERVICE_URL" "answer-submission-service" "AUTO_GRADING_SERVICE_URL" "auto-grading-service"
      "MANUAL_GRADING_SERVICE_URL" "manual-grading-service" "RESULT_SERVICE_URL" "result-service"
      "PROCTORING_SERVICE_URL" "proctoring-service" "NOTIFICATION_SERVICE_URL" "notification-service"
      "ANALYTICS_AUDIT_SERVICE_URL" "analytics-audit-service" }}
{{- $_ := set $svc $k (printf "http://%s.%s.svc.cluster.local:3000" $host $ns) -}}
{{- end -}}
{{- $common := dict
      "NODE_ENV" "production"
      "SERVICE_NAME" (include "exam-lib.name" .)
      "PORT" (toString (.Values.port | default 3000))
      "LOG_LEVEL" "info"
      "OTEL_SDK_DISABLED" "false"
      "OTEL_EXPORTER_OTLP_ENDPOINT" "http://otel-collector.monitoring.svc.cluster.local:4318"
      "SHUTDOWN_DELAY_MS" "0"
-}}
{{- $merged := mergeOverwrite (deepCopy $svc) $common (.Values.env | default dict) -}}
{{- range $k := keys $merged | sortAlpha }}
{{ $k }}: {{ get $merged $k | toString | quote }}
{{- end }}
{{- end -}}

{{/* Rolls the pods whenever the ConfigMap content (or secretRevision) changes. */}}
{{- define "exam-lib.checksum" -}}
{{- printf "%s|%v" (include "exam-lib.env" .) (.Values.secretRevision | default "1") | sha256sum -}}
{{- end -}}
