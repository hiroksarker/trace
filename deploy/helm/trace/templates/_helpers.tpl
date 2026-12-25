{{- define "trace.fullname" -}}
{{- if contains .Chart.Name .Release.Name -}}
{{- .Release.Name | trunc 50 | trimSuffix "-" -}}
{{- else -}}
{{- printf "%s-%s" .Release.Name .Chart.Name | trunc 50 | trimSuffix "-" -}}
{{- end -}}
{{- end -}}

{{- define "trace.labels" -}}
app.kubernetes.io/name: {{ .Chart.Name }}
app.kubernetes.io/instance: {{ .Release.Name }}
app.kubernetes.io/version: {{ .Chart.AppVersion | quote }}
app.kubernetes.io/managed-by: {{ .Release.Service }}
helm.sh/chart: {{ printf "%s-%s" .Chart.Name .Chart.Version }}
{{- end -}}

{{/* Selector labels for one component: include "trace.selector" (list . "api") */}}
{{- define "trace.selector" -}}
{{- $root := index . 0 -}}
app.kubernetes.io/name: {{ $root.Chart.Name }}
app.kubernetes.io/instance: {{ $root.Release.Name }}
app.kubernetes.io/component: {{ index . 1 }}
{{- end -}}

{{/* An image reference: include "trace.image" (list . .Values.api.image) */}}
{{- define "trace.image" -}}
{{- $root := index . 0 -}}
{{- $img := index . 1 -}}
{{- $registry := $root.Values.global.imageRegistry | default ($img.registry | default $root.Values.image.registry) -}}
{{- $tag := $img.tag | default $root.Values.image.tag | default $root.Chart.AppVersion -}}
{{- printf "%s/%s:%s" $registry $img.repository $tag -}}
{{- end -}}

{{- define "trace.secretName" -}}
{{- .Values.secrets.existingSecret | default (printf "%s-secrets" (include "trace.fullname" .)) -}}
{{- end -}}

{{/* Env entries for DATABASE_URL. */}}
{{- define "trace.databaseEnv" -}}
{{- if .Values.postgresql.enabled }}
- name: POSTGRES_PASSWORD
  valueFrom: { secretKeyRef: { name: {{ include "trace.secretName" . }}, key: postgres-password } }
- name: DATABASE_URL
  value: "postgres://trace:$(POSTGRES_PASSWORD)@{{ include "trace.fullname" . }}-postgres:5432/trace"
{{- else if .Values.externalDatabase.existingSecret }}
- name: DATABASE_URL
  valueFrom: { secretKeyRef: { name: {{ .Values.externalDatabase.existingSecret }}, key: {{ .Values.externalDatabase.existingSecretKey }} } }
{{- else if .Values.externalDatabase.url }}
- name: DATABASE_URL
  valueFrom: { secretKeyRef: { name: {{ include "trace.fullname" . }}-database, key: database-url } }
{{- else }}
{{- fail "Set postgresql.enabled, externalDatabase.url or externalDatabase.existingSecret" }}
{{- end }}
{{- end -}}

{{/* Env entries for services that sign in to the broker. */}}
{{- define "trace.mqttEnv" -}}
- name: MQTT_USERNAME
  value: trace-service
- name: MQTT_PASSWORD
  valueFrom: { secretKeyRef: { name: {{ include "trace.secretName" . }}, key: mqtt-service-password } }
{{- end -}}

{{- define "trace.podExtras" -}}
{{- with .Values.global.imagePullSecrets }}
imagePullSecrets: {{ toYaml . | nindent 2 }}
{{- end }}
{{- with .Values.nodeSelector }}
nodeSelector: {{ toYaml . | nindent 2 }}
{{- end }}
{{- with .Values.tolerations }}
tolerations: {{ toYaml . | nindent 2 }}
{{- end }}
{{- with .Values.affinity }}
affinity: {{ toYaml . | nindent 2 }}
{{- end }}
{{- end -}}

{{/* Pod security for a component running as this uid. */}}
{{- define "trace.podSecurity" -}}
{{- $root := index . 0 -}}
securityContext:
  {{- toYaml $root.Values.podSecurityContext | nindent 2 }}
  runAsUser: {{ index . 1 }}
  runAsGroup: {{ index . 1 }}
{{- end -}}
