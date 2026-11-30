{{/* ================================================================== Ingress (gateway + frontend only) */}}
{{- define "exam-lib.ingress" -}}
{{- $ing := .Values.ingress | default dict -}}
{{- if $ing.enabled }}
{{- $name := include "exam-lib.name" . -}}
{{- $port := .Values.port | default 3000 -}}
apiVersion: networking.k8s.io/v1
kind: Ingress
metadata:
  name: {{ $name }}
  labels:
    {{- include "exam-lib.labels" . | nindent 4 }}
  {{- with $ing.annotations }}
  annotations:
    {{- toYaml . | nindent 4 }}
  {{- end }}
spec:
  ingressClassName: {{ $ing.className | default "nginx" }}
  {{- with $ing.tls }}
  # Phase 4: TLS terminated by ingress-nginx with the cert-manager certificate in this Secret.
  # ingress-nginx redirects HTTP → HTTPS (308) automatically once a host has TLS.
  tls:
    - hosts: [{{ $ing.host | default "exam.local" | quote }}]
      secretName: {{ .secretName }}
  {{- end }}
  rules:
    - host: {{ $ing.host | default "exam.local" }}
      http:
        paths:
          {{- range $ing.paths }}
          - path: {{ .path }}
            pathType: {{ .pathType | default "Prefix" }}
            backend:
              service:
                name: {{ $name }}
                port:
                  number: {{ $port }}
          {{- end }}
{{- end }}
{{- end -}}

{{/* ================================================================== HPA (Phase 3: custom metrics) */}}
{{- define "exam-lib.hpa" -}}
{{- $hpa := .Values.hpa | default dict -}}
{{- if $hpa.enabled }}
apiVersion: autoscaling/v2
kind: HorizontalPodAutoscaler
metadata:
  name: {{ include "exam-lib.name" . }}
  labels:
    {{- include "exam-lib.labels" . | nindent 4 }}
spec:
  scaleTargetRef:
    apiVersion: apps/v1
    kind: Deployment
    name: {{ include "exam-lib.name" . }}
  minReplicas: {{ $hpa.minReplicas | default 1 }}
  maxReplicas: {{ $hpa.maxReplicas | default 3 }}
  {{- with $hpa.metrics }}
  metrics:
    {{- toYaml . | nindent 4 }}
  {{- else }}
  metrics:
    - type: Resource
      resource:
        name: cpu
        target:
          type: Utilization
          averageUtilization: 70
  {{- end }}
  behavior:
  {{- with $hpa.behavior }}
    {{- toYaml . | nindent 4 }}
  {{- else }}
    # Platform default: react to an exam starting at once, give load back after ~2 minutes of calm.
    scaleUp:
      stabilizationWindowSeconds: 0
      selectPolicy: Max
      policies:
        - { type: Percent, value: 100, periodSeconds: 15 }
        - { type: Pods, value: 4, periodSeconds: 15 }
    scaleDown:
      stabilizationWindowSeconds: 120
      selectPolicy: Max
      policies:
        - { type: Percent, value: 50, periodSeconds: 30 }
  {{- end }}
{{- end }}
{{- end -}}

{{/* ================================================================== ServiceMonitor (Phase 3: Prometheus Operator) */}}
{{- define "exam-lib.servicemonitor" -}}
{{- $sm := .Values.serviceMonitor | default dict -}}
{{- if $sm.enabled }}
apiVersion: monitoring.coreos.com/v1
kind: ServiceMonitor
metadata:
  name: {{ include "exam-lib.name" . }}
  labels:
    {{- include "exam-lib.labels" . | nindent 4 }}
    {{- with $sm.labels }}
    {{- toYaml . | nindent 4 }}
    {{- end }}
spec:
  selector:
    matchLabels:
      {{- include "exam-lib.selectorLabels" . | nindent 6 }}
  endpoints:
    - port: http
      path: /metrics
      interval: {{ $sm.interval | default "15s" }}
{{- end }}
{{- end -}}

{{/* ================================================================== PodDisruptionBudget (Phase 4: HA) */}}
{{- define "exam-lib.pdb" -}}
{{- $pdb := .Values.pdb | default dict -}}
{{- if $pdb.enabled }}
apiVersion: policy/v1
kind: PodDisruptionBudget
metadata:
  name: {{ include "exam-lib.name" . }}
  labels:
    {{- include "exam-lib.labels" . | nindent 4 }}
spec:
  minAvailable: {{ $pdb.minAvailable | default 1 }}
  selector:
    matchLabels:
      {{- include "exam-lib.selectorLabels" . | nindent 6 }}
{{- end }}
{{- end -}}

{{/* ================================================================== everything for one service */}}
{{- define "exam-lib.all" -}}
{{- $docs := list
      (include "exam-lib.serviceaccount" .)
      (include "exam-lib.configmap" .)
      (include "exam-lib.service" .)
      (include "exam-lib.deployment" .)
      (include "exam-lib.ingress" .)
      (include "exam-lib.hpa" .)
      (include "exam-lib.servicemonitor" .)
      (include "exam-lib.pdb" .) -}}
{{- range $docs }}
{{- if trim . }}
---
{{ trim . }}
{{- end }}
{{- end }}
{{- end -}}
