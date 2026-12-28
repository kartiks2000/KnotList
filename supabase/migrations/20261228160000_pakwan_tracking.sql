alter table public.guest_groups
  add column if not exists pakwan_given boolean not null default false;

create or replace function public.update_workspace_pakwan_status(
  requested_workspace_id uuid,
  requested_guest_group_id uuid,
  requested_given boolean
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
begin
  if auth.uid() is null or not public.has_permission('app_data.manage', requested_workspace_id) then
    raise exception 'Permission denied' using errcode = '42501';
  end if;
  update public.guest_groups
  set pakwan_given = requested_given, updated_by = auth.uid()
  where id = requested_guest_group_id and workspace_id = requested_workspace_id
    and archived_at is null and rsvp_status = 'confirmed';
  if not found then
    raise exception 'Confirmed guest not found' using errcode = 'P0002';
  end if;
  return true;
end;
$$;

revoke all on function public.update_workspace_pakwan_status(uuid, uuid, boolean) from public, anon;
grant execute on function public.update_workspace_pakwan_status(uuid, uuid, boolean) to authenticated;
