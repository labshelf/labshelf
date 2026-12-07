#!/bin/sh
# SPIKE: throwaway self-signed cert for labshelf.org (7 days); site.mjs reads cert/key.pem and cert/cert.pem.
cd "$(dirname "$0")" && mkdir -p cert && openssl req -x509 -newkey rsa:2048 -nodes -keyout cert/key.pem -out cert/cert.pem \
  -days 7 -subj "/CN=labshelf.org" -addext "subjectAltName=DNS:labshelf.org"
