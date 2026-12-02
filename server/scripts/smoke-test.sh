#!/usr/bin/env bash
# Prueba de humo local del MCP de Carriersfy (andamiaje, datos de ejemplo).
# Uso:  1) arranca el servidor en otra terminal:  npm start
#       2) ejecuta:                               npm run smoke
# Requiere el .env local con los tokens de desarrollo de .env.example.
set -u
BASE="${BASE:-http://localhost:3000}"
TOKEN_CFSIF="${TOKEN_CFSIF:-dev-token-cfsif}"
TOKEN_DEMO="${TOKEN_DEMO:-dev-token-demo}"
ACCEPT='Accept: application/json, text/event-stream'
CT='Content-Type: application/json'

post() { # $1=token $2=body
  curl -s -X POST "$BASE/mcp" -H "$ACCEPT" -H "$CT" \
    -H "Authorization: Bearer $1" -d "$2"
}

echo "════════ 1) initialize (tenant cero: cfsif) ════════"
post "$TOKEN_CFSIF" '{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-03-26","capabilities":{},"clientInfo":{"name":"smoke-test","version":"0.1.0"}}}'
echo; echo "════════ 2) tools/list ════════"
post "$TOKEN_CFSIF" '{"jsonrpc":"2.0","id":2,"method":"tools/list","params":{}}'
echo; echo "════════ 3) tools/call get_employee_status (cfsif) ════════"
post "$TOKEN_CFSIF" '{"jsonrpc":"2.0","id":3,"method":"tools/call","params":{"name":"get_employee_status","arguments":{}}}'
echo; echo "════════ 4) tools/call get_minutes_usage (cfsif) ════════"
post "$TOKEN_CFSIF" '{"jsonrpc":"2.0","id":4,"method":"tools/call","params":{"name":"get_minutes_usage","arguments":{}}}'
echo; echo "════════ 5) tools/call get_minutes_usage (cliente-demo: debe dar OTROS números) ════════"
post "$TOKEN_DEMO" '{"jsonrpc":"2.0","id":5,"method":"tools/call","params":{"name":"get_minutes_usage","arguments":{}}}'
echo; echo "════════ 6) AISLAMIENTO: token de cfsif con parámetro locationId ajeno (debe ignorarse y devolver cfsif) ════════"
post "$TOKEN_CFSIF" '{"jsonrpc":"2.0","id":6,"method":"tools/call","params":{"name":"get_minutes_usage","arguments":{"locationId":"cliente-demo"}}}'
echo; echo "════════ 7) SIN token (debe ser 401) ════════"
curl -s -o /dev/null -w "HTTP %{http_code}\n" -X POST "$BASE/mcp" -H "$ACCEPT" -H "$CT" \
  -d '{"jsonrpc":"2.0","id":7,"method":"tools/list","params":{}}'
echo "════════ 8) Token inválido (debe ser 401) ════════"
curl -s -o /dev/null -w "HTTP %{http_code}\n" -X POST "$BASE/mcp" -H "$ACCEPT" -H "$CT" \
  -H "Authorization: Bearer token-que-no-existe" \
  -d '{"jsonrpc":"2.0","id":8,"method":"tools/list","params":{}}'
