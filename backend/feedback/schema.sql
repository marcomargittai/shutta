-- Shutta feedback: the receiving side. Run once in the Supabase SQL editor of a new project.
-- The app (electron/feedback.mjs) inserts rows with the anon key; scripts/triage-feedback.mjs reads and sorts them
-- with the service key. Anonymous callers may INSERT a few columns and nothing else.

create table if not exists public.feedback (
  id            uuid primary key default gen_random_uuid(),
  created_at    timestamptz not null default now(),
  text          text not null check (char_length(text) between 1 and 5000),
  email         text check (email is null or char_length(email) <= 200),
  app_version   text check (char_length(app_version) <= 40),
  os            text check (char_length(os) <= 60),
  plan          text check (char_length(plan) <= 60),
  board         text check (char_length(board) <= 120),        -- the project's name, only when the user ticked it
  screenshot    text check (char_length(screenshot) <= 200),   -- path in the feedback-shots bucket
  images        text[] check (images is null or cardinality(images) <= 6), -- pictures the user added, paths in the same bucket
  -- filled by triage, never by the app:
  kind          text check (kind in ('bug', 'idea', 'question', 'praise')),
  status        text not null default 'new' check (status in ('new', 'triaged', 'duplicate', 'fixed', 'built', 'closed')),
  votes         integer not null default 1,
  duplicate_of  uuid references public.feedback (id) on delete set null,
  summary       text,
  triage        jsonb                                           -- { steps, likely_file } for bugs
);

create index if not exists feedback_status_idx on public.feedback (status, created_at);

-- Row level security: on, with one policy. anon may insert new rows; there is no select, update or delete policy,
-- so nobody with the anon key can read anything back (not even their own row).
alter table public.feedback enable row level security;

drop policy if exists "anyone can send feedback" on public.feedback;
create policy "anyone can send feedback" on public.feedback
  for insert to anon
  with check (status = 'new' and votes = 1 and kind is null and duplicate_of is null and summary is null and triage is null);

-- Column grants on top: anon may only set the columns the app sends. Triage columns stay with the service role.
revoke all on public.feedback from anon, authenticated;
grant insert (id, created_at, text, email, app_version, os, plan, board, screenshot, images) on public.feedback to anon;

-- already have the table? add the new column:
alter table public.feedback add column if not exists images text[];

-- Screenshots: a private bucket. anon may upload a PNG, JPEG, WebP or GIF (up to 8 MB) and never list, read, replace or delete.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('feedback-shots', 'feedback-shots', false, 8388608, array['image/png', 'image/jpeg', 'image/webp', 'image/gif'])
on conflict (id) do update set file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists "anyone can upload a feedback screenshot" on storage.objects;
create policy "anyone can upload a feedback screenshot" on storage.objects
  for insert to anon
  with check (bucket_id = 'feedback-shots');
