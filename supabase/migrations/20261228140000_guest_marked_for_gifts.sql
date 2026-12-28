-- Designate which guests should receive tracked gifts.
alter table public.guest_groups
  add column if not exists marked_for_gifts boolean not null default false;
