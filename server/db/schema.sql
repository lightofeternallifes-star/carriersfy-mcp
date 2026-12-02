-- ============================================================================
-- MCP de Carriersfy SI Factory — datos propios de la casa (Supabase / Postgres)
-- ============================================================================
-- Aquí vive SOLO lo que HighLevel no sabe: el medidor de minutos del plan,
-- la etapa de la fábrica y el checklist de activación de cada cliente, más
-- el registro de auditoría del MCP. Los datos del CRM (contactos,
-- conversaciones, citas) NO se copian aquí: se leen en vivo de HighLevel
-- vía el backend de la app Carriersfy Connector Platform.
--
-- Toda fila lleva tenant_id (= la ubicación del cliente). El servidor MCP
-- filtra SIEMPRE por el tenant_id derivado del token; ninguna consulta
-- acepta un tenant_id que venga de parámetros del cliente de IA.
-- ============================================================================

create table if not exists public.mcp_tenants (
  tenant_id        text primary key,               -- id interno del tenant
  ghl_location_id  text not null unique,           -- ubicación de HighLevel
  business_name    text not null,
  plan_name        text not null,                  -- p. ej. 'Esencial', 'Pro'
  minutes_limit    integer not null,               -- p. ej. 1000 en Esencial
  status           text not null default 'active', -- active | paused | closed
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now()
);

-- Identidad MCP: qué usuario/rol puede actuar sobre qué tenant.
-- La rellena el flujo OAuth 2.1 (consentimiento) y la operación de la casa.
create table if not exists public.mcp_identities (
  identity_id  text primary key,                   -- 'sub' del access token
  tenant_id    text not null references public.mcp_tenants(tenant_id),
  role         text not null check (role in ('owner', 'team', 'carriersfy_ops')),
  display_name text,
  created_at   timestamptz not null default now()
);
create index if not exists idx_mcp_identities_tenant
  on public.mcp_identities (tenant_id);

-- Estado vivo del Empleado Digital (una fila por tenant).
create table if not exists public.mcp_employee_state (
  tenant_id       text primary key references public.mcp_tenants(tenant_id),
  employee_name   text not null,
  status          text not null default 'active',  -- active | paused
  pause_reason    text,
  channels        jsonb not null default '{}'::jsonb, -- {voice, whatsapp, sms, email, webchat}
  last_activity_at timestamptz,
  open_alerts     jsonb not null default '[]'::jsonb,
  updated_at      timestamptz not null default now()
);

-- Medidor de minutos por ciclo de facturación.
create table if not exists public.mcp_minutes_usage (
  tenant_id     text not null references public.mcp_tenants(tenant_id),
  cycle_start   date not null,
  cycle_end     date not null,
  minutes_used  numeric not null default 0,
  updated_at    timestamptz not null default now(),
  primary key (tenant_id, cycle_start)
);

-- Etapa de la fábrica (1 Design … 8 Improve) por tenant.
create table if not exists public.mcp_factory_state (
  tenant_id          text primary key references public.mcp_tenants(tenant_id),
  current_stage      integer not null check (current_stage between 1 and 8),
  next_requirements  jsonb not null default '[]'::jsonb,
  updated_at         timestamptz not null default now()
);

-- Checklist de activación: una fila por ítem y tenant.
create table if not exists public.mcp_activation_checklist (
  tenant_id  text not null references public.mcp_tenants(tenant_id),
  item_key   text not null,                        -- phone_number, channels, calendar, business_hours, knowledge_base…
  label      text not null,
  status     text not null default 'pending',      -- complete | pending
  owner      text not null check (owner in ('client', 'carriersfy')),
  updated_at timestamptz not null default now(),
  primary key (tenant_id, item_key)
);

-- Auditoría total del MCP: quién llamó qué tool, sobre qué tenant, con qué
-- resultado. Es la evidencia ante cualquier "¿quién hizo esto?".
create table if not exists public.mcp_audit_log (
  id           bigint generated always as identity primary key,
  at           timestamptz not null default now(),
  tenant_id    text not null,
  identity_id  text,
  role         text,
  tool         text not null,
  params       jsonb,
  result       text not null,                      -- ok | error
  error_detail text
);
create index if not exists idx_mcp_audit_tenant_at
  on public.mcp_audit_log (tenant_id, at desc);

-- ----------------------------------------------------------------------------
-- Servidor de autorización OAuth 2.1 (Fase 1 completa, ruta B1: el OAuth se
-- emite desde el MISMO backend — estas tablas son el destino de producción
-- del almacén OAuth; en local el servidor usa su implementación en memoria
-- tras la misma interfaz, ver src/oauth/store.ts).
-- Los secretos se guardan SIEMPRE como hash SHA-256, nunca en claro.
-- ----------------------------------------------------------------------------
create table if not exists public.oauth_clients (
  client_id        text primary key,               -- 'cfsif_…' (DCR, RFC 7591)
  client_secret_hash text,                          -- null = cliente público (PKCE)
  client_name      text,
  redirect_uris    jsonb not null default '[]'::jsonb,
  grant_types      jsonb not null default '[]'::jsonb,
  scopes           jsonb not null default '[]'::jsonb,
  created_at       timestamptz not null default now()
);

create table if not exists public.oauth_authorization_codes (
  code           text primary key,
  client_id      text not null references public.oauth_clients(client_id),
  redirect_uri   text not null,
  identity_id    text not null references public.mcp_identities(identity_id),
  tenant_id      text not null references public.mcp_tenants(tenant_id),
  location_id    text not null,
  role           text not null,
  scopes         jsonb not null default '[]'::jsonb,
  code_challenge text not null,                     -- PKCE S256
  expires_at     timestamptz not null,
  used_at        timestamptz
);

create table if not exists public.oauth_refresh_tokens (
  token_hash  text primary key,                     -- SHA-256 del token opaco
  family_id   text not null,                        -- rotación: una familia por consentimiento
  client_id   text not null references public.oauth_clients(client_id),
  identity_id text not null references public.mcp_identities(identity_id),
  tenant_id   text not null references public.mcp_tenants(tenant_id),
  location_id text not null,
  role        text not null,
  scopes      jsonb not null default '[]'::jsonb,
  expires_at  timestamptz not null,
  used_at     timestamptz,                          -- reutilizar uno usado = robo: se revoca la familia
  revoked_at  timestamptz
);
create index if not exists idx_oauth_refresh_family
  on public.oauth_refresh_tokens (family_id);

-- ----------------------------------------------------------------------------
-- Seguridad a nivel de base de datos:
-- RLS ACTIVADO en todas las tablas y SIN políticas públicas: solo el rol de
-- servicio del backend del MCP lee/escribe. El aislamiento entre tenants lo
-- aplica el servidor filtrando por el tenant_id derivado del token, y estas
-- tablas nunca se exponen directas a clientes de IA ni a anon/authenticated.
-- ----------------------------------------------------------------------------
alter table public.mcp_tenants              enable row level security;
alter table public.mcp_identities           enable row level security;
alter table public.mcp_employee_state       enable row level security;
alter table public.mcp_minutes_usage        enable row level security;
alter table public.mcp_factory_state        enable row level security;
alter table public.mcp_activation_checklist enable row level security;
alter table public.mcp_audit_log            enable row level security;
alter table public.oauth_clients            enable row level security;
alter table public.oauth_authorization_codes enable row level security;
alter table public.oauth_refresh_tokens     enable row level security;
