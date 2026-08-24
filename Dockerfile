FROM golang:1.25-bookworm AS build

WORKDIR /src
COPY go.mod go.sum ./
RUN go mod download
COPY . .
RUN CGO_ENABLED=0 go build -trimpath -ldflags='-s -w' -o /out/quiet-server ./cmd/quiet-server

FROM gcr.io/distroless/static-debian12:nonroot

COPY --from=build /out/quiet-server /quiet-server
VOLUME ["/data"]
ENV QUIET_ADDR=:8080
ENV QUIET_DATA_DIR=/data
EXPOSE 8080
ENTRYPOINT ["/quiet-server"]
