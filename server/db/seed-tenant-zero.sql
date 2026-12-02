-- ============================================================================
-- Semilla del TENANT CERO: la ubicación de la propia CFSIF en HighLevel.
-- Se aplica DESPUÉS de schema.sql, solo cuando exista el proyecto Supabase
-- de la casa asignado al MCP. No contiene ningún secreto.
-- La identidad del dueño se crea con el PRIMER consentimiento OAuth real;
-- aquí solo se deja la fila del tenant y su estado de fábrica conocido.
-- ============================================================================

insert into public.mcp_tenants (tenant_id, ghl_location_id, business_name, plan_name, minutes_limit, status)
values ('cfsif', 'UXymvK0RPNvxAukFreXr', 'Carriersfy SI Factory', 'Esencial', 1000, 'active')
on conflict (tenant_id) do nothing;

insert into public.mcp_employee_state (tenant_id, employee_name, status, pause_reason, channels, open_alerts)
values (
  'cfsif', 'Sofify', 'active', null,
  '{"voice":"connected","whatsapp":"connected","sms":"connected","email":"connected","webchat":"connected"}'::jsonb,
  '[]'::jsonb
)
on conflict (tenant_id) do nothing;

-- Sofify está en producción: la fábrica va por la etapa 7 (Monitor).
insert into public.mcp_factory_state (tenant_id, current_stage, next_requirements)
values ('cfsif', 7, '["Mantener el monitoreo continuo; la etapa Improve se alimenta de los reportes mensuales."]'::jsonb)
on conflict (tenant_id) do nothing;

insert into public.mcp_activation_checklist (tenant_id, item_key, label, status, owner) values
  ('cfsif', 'phone_number',    'Número de teléfono del empleado',                                  'complete', 'carriersfy'),
  ('cfsif', 'channels',        'Canales conectados (voz, WhatsApp, SMS, email, chat web)',         'complete', 'carriersfy'),
  ('cfsif', 'calendar',        'Calendario conectado',                                             'complete', 'carriersfy'),
  ('cfsif', 'business_hours',  'Horario de atención definido',                                     'complete', 'client'),
  ('cfsif', 'knowledge_base',  'Base de conocimiento del negocio',                                 'complete', 'client')
on conflict (tenant_id, item_key) do nothing;
