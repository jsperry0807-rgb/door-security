-- Append-only enforcement for inspection history (requirements sections 4 and 10).
--
-- Inspections and audit events may be inserted, never updated or deleted. A
-- trigger holds even for the table owner, so this survives the app connecting as
-- the database owner (as the local dev setup does).
--
-- Retention purges that genuinely must delete old rows have to disable these
-- triggers explicitly in a dedicated migration, which keeps deletions auditable.

create or replace function door_security_reject_mutation()
returns trigger
language plpgsql
as $$
begin
  raise exception
    'Table % is append-only (% blocked). Insert a new row instead.',
    tg_table_name, tg_op
    using errcode = 'restrict_violation';
end;
$$;

drop trigger if exists inspections_append_only on inspections;
create trigger inspections_append_only
  before update or delete on inspections
  for each row execute function door_security_reject_mutation();

drop trigger if exists audit_events_append_only on audit_events;
create trigger audit_events_append_only
  before update or delete on audit_events
  for each row execute function door_security_reject_mutation();
