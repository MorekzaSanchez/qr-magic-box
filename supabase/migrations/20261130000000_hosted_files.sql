-- QR Forge: hosted_files SQL schema & Row Level Security for Supabase
-- Linked Firebase project (from firebase-applet-config.json):
--   projectId: qr-forge-35c5c
--   firestoreDatabaseId: ai-studio-qrmagicbox-31865e4c-a5e2-480a-874c-5132c2374df4
--
-- Note: user_id is stored as TEXT to accept Firebase Auth UIDs (e.g. from
-- Supabase Third-Party Auth with Firebase project `qr-forge-35c5c`) as well as
-- stringified Supabase auth.uid() values.

create extension if not exists "pgcrypto";

create table if not exists public.hosted_files (
  id uuid primary key default gen_random_uuid(),
  user_id text not null,
  title text not null check (char_length(title) between 1 and 120),
  description text not null default '' check (char_length(description) <= 1000),
  original_filename text not null check (char_length(original_filename) between 1 and 255),
  storage_path text not null unique check (char_length(storage_path) between 1 and 500),
  mime_type text not null check (
    mime_type in (
      'image/png',
      'image/jpeg',
      'image/webp',
      'image/gif',
      'image/svg+xml',
      'application/pdf'
    )
  ),
  file_extension text not null check (
    file_extension in ('png', 'jpg', 'jpeg', 'webp', 'gif', 'svg', 'pdf')
  ),
  file_size bigint not null check (file_size > 0 and file_size <= 52428800),
  visibility text not null default 'public' check (visibility in ('public', 'private')),
  version integer not null default 1 check (version >= 1),
  metadata jsonb not null default jsonb_build_object(
    'firebaseProjectId', 'qr-forge-35c5c',
    'firestoreDatabaseId', 'ai-studio-qrmagicbox-31865e4c-a5e2-480a-874c-5132c2374df4'
  ),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- Indexes for fast owner lookups, visibility filtering, sorting, and JSONB metadata queries
create index if not exists hosted_files_user_id_idx on public.hosted_files (user_id);
create index if not exists hosted_files_visibility_idx on public.hosted_files (visibility);
create index if not exists hosted_files_created_at_idx on public.hosted_files (created_at desc);
create index if not exists hosted_files_mime_type_idx on public.hosted_files (mime_type);
create index if not exists hosted_files_metadata_gin_idx on public.hosted_files using gin (metadata);

-- Keep updated_at current automatically on row updates
create or replace function public.set_hosted_files_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

drop trigger if exists trg_hosted_files_updated_at on public.hosted_files;
create trigger trg_hosted_files_updated_at
before update on public.hosted_files
for each row execute function public.set_hosted_files_updated_at();

-- Enable Row Level Security
alter table public.hosted_files enable row level security;

-- Helper returning the authenticated Firebase or Supabase UID string
create or replace function public.current_actor_uid()
returns text
language sql
stable
as $$
  select coalesce(
    nullif(current_setting('request.jwt.claims', true)::jsonb ->> 'sub', ''),
    auth.uid()::text
  );
$$;

-- 1. Public files are readable by anyone (supports /file/:id viewer without login)
drop policy if exists "Public hosted files are viewable by anyone" on public.hosted_files;
create policy "Public hosted files are viewable by anyone"
  on public.hosted_files
  for select
  using (visibility = 'public');

-- 2. Owners can read all of their own files (public and private)
drop policy if exists "Owners can view their own hosted files" on public.hosted_files;
create policy "Owners can view their own hosted files"
  on public.hosted_files
  for select
  to authenticated
  using (user_id = public.current_actor_uid());

-- 3. Authenticated owners can insert files only under their own user_id
drop policy if exists "Owners can insert their own hosted files" on public.hosted_files;
create policy "Owners can insert their own hosted files"
  on public.hosted_files
  for insert
  to authenticated
  with check (user_id = public.current_actor_uid());

-- 4. Authenticated owners can update only their own hosted files
drop policy if exists "Owners can update their own hosted files" on public.hosted_files;
create policy "Owners can update their own hosted files"
  on public.hosted_files
  for update
  to authenticated
  using (user_id = public.current_actor_uid())
  with check (user_id = public.current_actor_uid());

-- 5. Authenticated owners can delete only their own hosted files
drop policy if exists "Owners can delete their own hosted files" on public.hosted_files;
create policy "Owners can delete their own hosted files"
  on public.hosted_files
  for delete
  to authenticated
  using (user_id = public.current_actor_uid());

-- Private Supabase Storage bucket & owner-scoped object policies
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'hosted-designs',
  'hosted-designs',
  false,
  52428800,
  array['image/png', 'image/jpeg', 'image/webp', 'image/gif', 'image/svg+xml', 'application/pdf']
)
on conflict (id) do nothing;

drop policy if exists "Owners can upload to own folder" on storage.objects;
create policy "Owners can upload to own folder"
  on storage.objects
  for insert
  to authenticated
  with check (
    bucket_id = 'hosted-designs'
    and (storage.foldername(name))[1] = public.current_actor_uid()
  );

drop policy if exists "Owners can read own objects" on storage.objects;
create policy "Owners can read own objects"
  on storage.objects
  for select
  to authenticated
  using (
    bucket_id = 'hosted-designs'
    and (storage.foldername(name))[1] = public.current_actor_uid()
  );

drop policy if exists "Owners can update own objects" on storage.objects;
create policy "Owners can update own objects"
  on storage.objects
  for update
  to authenticated
  using (
    bucket_id = 'hosted-designs'
    and (storage.foldername(name))[1] = public.current_actor_uid()
  )
  with check (
    bucket_id = 'hosted-designs'
    and (storage.foldername(name))[1] = public.current_actor_uid()
  );

drop policy if exists "Owners can delete own objects" on storage.objects;
create policy "Owners can delete own objects"
  on storage.objects
  for delete
  to authenticated
  using (
    bucket_id = 'hosted-designs'
    and (storage.foldername(name))[1] = public.current_actor_uid()
  );
