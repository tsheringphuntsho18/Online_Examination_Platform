{{/* ================================================================== ConfigMap */}}
{{- define "exam-lib.configmap" -}}
{{- if not .Values.skipConfigMap }}
apiVersion: v1
kind: ConfigMap
metadata:
  name: {{ include "exam-lib.name" . }}-config
  labels:
    {{- include "exam-lib.labels" . | nindent 4 }}
data:
  {{- include "exam-lib.env" . | nindent 2 }}
{{- end }}
{{- end -}}

{{/* ================================================================== ServiceAccount */}}
{{- define "exam-lib.serviceaccount" -}}
apiVersion: v1
kind: ServiceAccount
metadata:
  name: {{ include "exam-lib.name" . }}
  labels:
    {{- include "exam-lib.labels" . | nindent 4 }}
automountServiceAccountToken: false
{{- end -}}

{{/* ================================================================== Service */}}
{{- define "exam-lib.service" -}}
apiVersion: v1
kind: Service
metadata:
  name: {{ include "exam-lib.name" . }}
  labels:
    {{- include "exam-lib.labels" . | nindent 4 }}
spec:
  type: ClusterIP
  selector:
    {{- include "exam-lib.selectorLabels" . | nindent 4 }}
  ports:
    - name: http
      port: {{ .Values.port | default 3000 }}
      targetPort: http
      protocol: TCP
{{- end -}}

{{/* ================================================================== Deployment */}}
{{- define "exam-lib.deployment" -}}
{{- $name := include "exam-lib.name" . -}}
{{- $port := .Values.port | default 3000 -}}
{{- $probes := .Values.probes | default dict -}}
{{- $sec := .Values.podSecurity | default dict -}}
{{- $res := .Values.resources | default dict -}}
apiVersion: apps/v1
kind: Deployment
metadata:
  name: {{ $name }}
  labels:
    {{- include "exam-lib.labels" . | nindent 4 }}
spec:
  {{- if not (and .Values.hpa .Values.hpa.enabled) }}
  replicas: {{ .Values.replicaCount | default 1 }}
  {{- end }}
  revisionHistoryLimit: 3
  strategy:
    type: RollingUpdate
    rollingUpdate:
      maxUnavailable: 0
      maxSurge: 1
  selector:
    matchLabels:
      {{- include "exam-lib.selectorLabels" . | nindent 6 }}
  template:
    metadata:
      labels:
        {{- include "exam-lib.labels" . | nindent 8 }}
      annotations:
        checksum/config: {{ include "exam-lib.checksum" . }}
        {{- with .Values.podAnnotations }}
        {{- toYaml . | nindent 8 }}
        {{- end }}
    spec:
      serviceAccountName: {{ $name }}
      automountServiceAccountToken: false
      terminationGracePeriodSeconds: {{ .Values.terminationGracePeriodSeconds | default 30 }}
      securityContext:
        runAsNonRoot: true
        runAsUser: {{ $sec.runAsUser | default 1000 }}
        runAsGroup: {{ $sec.runAsGroup | default 1000 }}
        fsGroup: {{ $sec.fsGroup | default 1000 }}
        seccompProfile:
          type: RuntimeDefault
      {{- if ne (toString .Values.antiAffinity) "none" }}
      affinity:
        podAntiAffinity:
          {{- if eq (toString .Values.antiAffinity) "hard" }}
          requiredDuringSchedulingIgnoredDuringExecution:
            - topologyKey: kubernetes.io/hostname
              labelSelector:
                matchLabels:
                  {{- include "exam-lib.selectorLabels" . | nindent 18 }}
          {{- else }}
          preferredDuringSchedulingIgnoredDuringExecution:
            - weight: 100
              podAffinityTerm:
                topologyKey: kubernetes.io/hostname
                labelSelector:
                  matchLabels:
                    {{- include "exam-lib.selectorLabels" . | nindent 20 }}
          {{- end }}
      {{- end }}
      {{- if .Values.topologySpread }}
      # Phase 4 (critical services): spread replicas evenly over the worker nodes. Honor taints, so the
      # control-plane and a cordoned/draining node are not counted as empty domains.
      topologySpreadConstraints:
        - maxSkew: 1
          topologyKey: kubernetes.io/hostname
          whenUnsatisfiable: DoNotSchedule
          nodeTaintsPolicy: Honor
          matchLabelKeys: [pod-template-hash]
          labelSelector:
            matchLabels:
              {{- include "exam-lib.selectorLabels" . | nindent 14 }}
      {{- end }}
      containers:
        - name: {{ $name }}
          image: "{{ .Values.image.repository }}:{{ .Values.image.tag }}"
          imagePullPolicy: {{ .Values.image.pullPolicy | default "IfNotPresent" }}
          ports:
            - name: http
              containerPort: {{ $port }}
              protocol: TCP
          envFrom:
            {{- if not .Values.skipConfigMap }}
            - configMapRef:
                name: {{ $name }}-config
            {{- end }}
            {{- $secret := .Values.secret | default dict }}
            {{- if or (not (hasKey $secret "enabled")) $secret.enabled }}
            - secretRef:
                name: {{ include "exam-lib.secretName" . }}
            {{- end }}
          startupProbe:
            httpGet:
              path: {{ $probes.livenessPath | default "/healthz" }}
              port: http
            # Up to 3 min to boot: with tracing on (OpenTelemetry SDK) and a CPU limit, a node that starts many
            # pods at once (rollout of every service) needs more than the former 60 s.
            periodSeconds: 2
            failureThreshold: 90
          # Phase 5 tuning (docs/tuning-log.md #7): a CPU-saturated event loop answers slowly but is not stuck. With
          # 3 s × 3 the liveness probe restarted both gateway pods under load (cascade → 503s). Now a restart needs
          # ~60 s without an answer; readiness gets 5 s per check.
          livenessProbe:
            httpGet:
              path: {{ $probes.livenessPath | default "/healthz" }}
              port: http
            periodSeconds: 10
            timeoutSeconds: 5
            failureThreshold: 6
          readinessProbe:
            httpGet:
              path: {{ $probes.readinessPath | default "/readyz" }}
              port: http
            periodSeconds: 5
            timeoutSeconds: 5
            failureThreshold: 3
          lifecycle:
            preStop:
              # Let the Service endpoints drop this pod before SIGTERM stops new connections. 10 s (was 5 s): during a
              # node drain kube-proxy on a busy node took > 5 s, and new connections still reached the stopping pod.
              # Budget: 10 s preStop + ≤ 10 s graceful shutdown (SHUTDOWN_TIMEOUT_MS) < 30 s grace period.
              exec:
                command: ["sleep", "{{ .Values.preStopSleepSeconds | default 10 }}"]
          resources:
            requests:
              cpu: {{ (($res.requests | default dict).cpu) | default "50m" }}
              memory: {{ (($res.requests | default dict).memory) | default "128Mi" }}
            limits:
              cpu: {{ (($res.limits | default dict).cpu) | default "500m" }}
              memory: {{ (($res.limits | default dict).memory) | default "256Mi" }}
          securityContext:
            allowPrivilegeEscalation: false
            readOnlyRootFilesystem: {{ if hasKey $sec "readOnlyRootFilesystem" }}{{ $sec.readOnlyRootFilesystem }}{{ else }}true{{ end }}
            capabilities:
              drop: ["ALL"]
          volumeMounts:
            - name: tmp
              mountPath: /tmp
            {{- with .Values.extraVolumeMounts }}
            {{- toYaml . | nindent 12 }}
            {{- end }}
      volumes:
        - name: tmp
          emptyDir:
            sizeLimit: 64Mi
        {{- with .Values.extraVolumes }}
        {{- toYaml . | nindent 8 }}
        {{- end }}
{{- end -}}
