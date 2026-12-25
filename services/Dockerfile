# One image per Go service: docker build --build-arg SERVICE=ingest services/
# All three hold the same program, so Docker stores and downloads it once.
FROM golang:1.27-alpine AS build
WORKDIR /src
COPY go.mod go.sum ./
RUN go mod download
COPY . .
RUN CGO_ENABLED=0 go build -trimpath -ldflags="-s -w" -o /out/services ./cmd/services

FROM gcr.io/distroless/static-debian12:nonroot
COPY --from=build /out/services /services
ENTRYPOINT ["/services"]
ARG SERVICE
ENV TRACE_SERVICE=$SERVICE
