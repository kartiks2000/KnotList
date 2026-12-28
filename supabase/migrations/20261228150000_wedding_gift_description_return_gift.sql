alter table public.guest_groups
  add column if not exists wedding_gift_description text not null default '';

create or replace function public.update_workspace_wedding_gift_description(
  requested_workspace_id uuid,
  requested_guest_group_id uuid,
  requested_description text
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
begin
  if auth.uid() is null or not public.has_permission('gifts.manage', requested_workspace_id) then
    raise exception 'Permission denied' using errcode = '42501';
  end if;
  if char_length(coalesce(requested_description, '')) > 500 then
    raise exception 'Description too long' using errcode = '22001';
  end if;
  update public.guest_groups
  set wedding_gift_description = btrim(coalesce(requested_description, '')), updated_by = auth.uid()
  where id = requested_guest_group_id and workspace_id = requested_workspace_id and archived_at is null;
  if not found then
    raise exception 'Guest not found' using errcode = 'P0002';
  end if;
  return true;
end;
$$;

revoke all on function public.update_workspace_wedding_gift_description(uuid, uuid, text) from public, anon;
grant execute on function public.update_workspace_wedding_gift_description(uuid, uuid, text) to authenticated;
