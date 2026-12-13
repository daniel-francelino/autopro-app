-- =============================================================================
-- Migration: 20240101000112_add_auto_create_appointment_to_organizations
-- Description: Organization-level setting. When true, the service order create
--              form asks for date/time and creates an appointment on save.
--              Replaces the per-form "Agendamento" toggle.
--              Additive, no DML. Default false = same as the old toggle default.
-- =============================================================================

ALTER TABLE public.organizations
  ADD COLUMN IF NOT EXISTS auto_create_appointment boolean NOT NULL DEFAULT false;

COMMENT ON COLUMN public.organizations.auto_create_appointment IS
  'When true, creating a service order also creates an appointment (date/time asked in the form).';
