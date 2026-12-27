
-- 1. USER PROFILES
create table public.profiles (
  user_id uuid primary key references auth.users(id) on delete cascade,
  full_name text,
  created_at timestamptz default now()
);

-- 2. TENANTS (clubs / departments)
create table public.tenants (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  slug text unique not null,
  created_by uuid not null references auth.users(id),
  created_at timestamptz default now()
);

-- 3. TENANT MEMBERSHIPS
create table public.memberships (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  role text not null default 'member'
    check (role in ('owner', 'admin', 'member')),
  created_at timestamptz default now(),
  unique (tenant_id, user_id)
);

-- 4. FILES
create table public.files (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  owner_id uuid not null references auth.users(id),
  name text not null,
  mime_type text,
  size_bytes bigint not null default 0 check (size_bytes >= 0),
  storage_path text not null,
  current_version integer not null default 1,
  created_at timestamptz default now(),
  updated_at timestamptz default now()
);

-- 5. FILE VERSIONS
create table public.file_versions (
  id uuid primary key default gen_random_uuid(),
  file_id uuid not null references public.files(id) on delete cascade,
  version_number integer not null,
  storage_path text not null,
  size_bytes bigint not null default 0,
  uploaded_by uuid not null references auth.users(id),
  created_at timestamptz default now(),
  unique (file_id, version_number)
);

-- 6. EXPIRING SHARE LINKS
create table public.share_links (
  id uuid primary key default gen_random_uuid(),
  file_id uuid not null references public.files(id) on delete cascade,
  token_hash text unique not null,
  created_by uuid not null references auth.users(id),
  expires_at timestamptz not null,
  is_revoked boolean not null default false,
  created_at timestamptz default now()
);

-- 7. STORAGE QUOTAS
create table public.storage_usage (
  tenant_id uuid primary key references public.tenants(id) on delete cascade,
  used_bytes bigint not null default 0,
  quota_bytes bigint not null default 1073741824,
  updated_at timestamptz default now(),
  check (used_bytes >= 0 and quota_bytes >= 0)
);

-- HELPER FUNCTIONS
create or replace function public.is_tenant_member(check_tenant_id uuid)
returns boolean
language sql
security definer
set search_path = ''
stable
as $$
  select exists (
    select 1
    from public.memberships
    where tenant_id = check_tenant_id
      and user_id = (select auth.uid())
  );
$$;

create or replace function public.is_tenant_admin(check_tenant_id uuid)
returns boolean
language sql
security definer
set search_path = ''
stable
as $$
  select exists (
    select 1
    from public.memberships
    where tenant_id = check_tenant_id
      and user_id = (select auth.uid())
      and role in ('owner', 'admin')
  );
$$;

-- ENABLE ROW LEVEL SECURITY
alter table public.profiles enable row level security;
alter table public.tenants enable row level security;
alter table public.memberships enable row level security;
alter table public.files enable row level security;
alter table public.file_versions enable row level security;
alter table public.share_links enable row level security;
alter table public.storage_usage enable row level security;

-- PROFILES POLICIES
create policy "Users can view their own profile"
on public.profiles for select to authenticated
using (user_id = (select auth.uid()));

create policy "Users can create their own profile"
on public.profiles for insert to authenticated
with check (user_id = (select auth.uid()));

create policy "Users can update their own profile"
on public.profiles for update to authenticated
using (user_id = (select auth.uid()))
with check (user_id = (select auth.uid()));

-- TENANTS POLICIES
create policy "Members can view their tenants"
on public.tenants for select to authenticated
using (public.is_tenant_member(id));

create policy "Users can create tenants"
on public.tenants for insert to authenticated
with check (created_by = (select auth.uid()));

-- MEMBERSHIP POLICIES
create policy "Members can view tenant memberships"
on public.memberships for select to authenticated
using (
  user_id = (select auth.uid())
  or public.is_tenant_admin(tenant_id)
);

create policy "Tenant creators can add initial membership"
on public.memberships for insert to authenticated
with check (
  user_id = (select auth.uid())
  and exists (
    select 1 from public.tenants
    where id = tenant_id
      and created_by = (select auth.uid())
  )
);

create policy "Admins can add memberships"
on public.memberships for insert to authenticated
with check (public.is_tenant_admin(tenant_id));

create policy "Admins can remove memberships"
on public.memberships for delete to authenticated
using (public.is_tenant_admin(tenant_id));

create policy "Admins can update memberships"
on public.memberships for update to authenticated
using (public.is_tenant_admin(tenant_id))
with check (public.is_tenant_admin(tenant_id));

-- FILES POLICIES
create policy "Tenant members can view files"
on public.files for select to authenticated
using (public.is_tenant_member(tenant_id));

create policy "Tenant members can upload files"
on public.files for insert to authenticated
with check (
  owner_id = (select auth.uid())
  and public.is_tenant_member(tenant_id)
);

create policy "Tenant members can update files"
on public.files for update to authenticated
using (public.is_tenant_member(tenant_id))
with check (public.is_tenant_member(tenant_id));

create policy "Tenant members can delete files"
on public.files for delete to authenticated
using (public.is_tenant_member(tenant_id));

-- FILE VERSIONS POLICIES
create policy "Members can view file versions"
on public.file_versions for select to authenticated
using (
  exists (
    select 1 from public.files f
    where f.id = file_id
      and public.is_tenant_member(f.tenant_id)
  )
);

create policy "Members can add file versions"
on public.file_versions for insert to authenticated
with check (
  uploaded_by = (select auth.uid())
  and exists (
    select 1 from public.files f
    where f.id = file_id
      and public.is_tenant_member(f.tenant_id)
  )
);

-- SHARE LINKS POLICIES
create policy "Members can view share links"
on public.share_links for select to authenticated
using (
  exists (
    select 1 from public.files f
    where f.id = file_id
      and public.is_tenant_member(f.tenant_id)
  )
);

create policy "Members can create share links"
on public.share_links for insert to authenticated
with check (
  created_by = (select auth.uid())
  and exists (
    select 1 from public.files f
    where f.id = file_id
      and public.is_tenant_member(f.tenant_id)
  )
);

create policy "Members can revoke share links"
on public.share_links for update to authenticated
using (
  exists (
    select 1 from public.files f
    where f.id = file_id
      and public.is_tenant_member(f.tenant_id)
  )
)
with check (
  exists (
    select 1 from public.files f
    where f.id = file_id
      and public.is_tenant_member(f.tenant_id)
  )
);

-- STORAGE USAGE POLICIES
create policy "Members can view storage usage"
on public.storage_usage for select to authenticated
using (public.is_tenant_member(tenant_id));


-- Allow tenant members to upload files
CREATE POLICY "Tenant members can upload objects"
ON storage.objects
FOR INSERT
TO authenticated
WITH CHECK (
  bucket_id = 'campus-files'
  AND EXISTS (
    SELECT 1
    FROM public.memberships m
    WHERE m.tenant_id::text = (storage.foldername(name))[1]
      AND m.user_id = (SELECT auth.uid())
  )
);

-- Allow tenant members to read files
CREATE POLICY "Tenant members can read objects"
ON storage.objects
FOR SELECT
TO authenticated
USING (
  bucket_id = 'campus-files'
  AND EXISTS (
    SELECT 1
    FROM public.memberships m
    WHERE m.tenant_id::text = (storage.foldername(name))[1]
      AND m.user_id = (SELECT auth.uid())
  )
);
-- Query 2: Workspace membership setup
-- Allow tenant members to delete files
CREATE POLICY "Tenant members can delete objects"
ON storage.objects
FOR DELETE
TO authenticated
USING (
  bucket_id = 'campus-files'
  AND EXISTS (
    SELECT 1
    FROM public.memberships m
    WHERE m.tenant_id::text = (storage.foldername(name))[1]
      AND m.user_id = (SELECT auth.uid())
  )
);


-- Automatically create storage quota when a tenant is created

CREATE OR REPLACE FUNCTION public.create_tenant_storage_usage()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  INSERT INTO public.storage_usage (
    tenant_id,
    used_bytes,
    quota_bytes
  )
  VALUES (
    NEW.id,
    0,
    1073741824
  );

  RETURN NEW;
END;
$$;

CREATE TRIGGER tenant_storage_usage_trigger
AFTER INSERT ON public.tenants
FOR EACH ROW
EXECUTE FUNCTION public.create_tenant_storage_usage();

-- Initialize quota records for existing tenants
INSERT INTO public.storage_usage (tenant_id)
SELECT t.id
FROM public.tenants t
WHERE NOT EXISTS (
  SELECT 1
  FROM public.storage_usage s
  WHERE s.tenant_id = t.id
);


CREATE OR REPLACE FUNCTION public.register_uploaded_file(
  p_tenant_id UUID,
  p_name TEXT,
  p_mime_type TEXT,
  p_size_bytes BIGINT,
  p_storage_path TEXT
)
RETURNS UUID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_user_id UUID;
  v_file_id UUID;
  v_usage RECORD;
BEGIN
  v_user_id := auth.uid();

  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Authentication required';
  END IF;

  IF p_size_bytes <= 0 THEN
    RAISE EXCEPTION 'Invalid file size';
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM public.memberships
    WHERE tenant_id = p_tenant_id
      AND user_id = v_user_id
  ) THEN
    RAISE EXCEPTION 'Not a tenant member';
  END IF;

  SELECT used_bytes, quota_bytes
  INTO v_usage
  FROM public.storage_usage
  WHERE tenant_id = p_tenant_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Storage quota not configured';
  END IF;

  IF v_usage.used_bytes + p_size_bytes > v_usage.quota_bytes THEN
    RAISE EXCEPTION 'Storage quota exceeded';
  END IF;

  INSERT INTO public.files (
    tenant_id,
    owner_id,
    name,
    mime_type,
    size_bytes,
    storage_path,
    current_version
  )
  VALUES (
    p_tenant_id,
    v_user_id,
    p_name,
    p_mime_type,
    p_size_bytes,
    p_storage_path,
    1
  )
  RETURNING id INTO v_file_id;

  INSERT INTO public.file_versions (
    file_id,
    version_number,
    storage_path,
    size_bytes,
    uploaded_by
  )
  VALUES (
    v_file_id,
    1,
    p_storage_path,
    p_size_bytes,
    v_user_id
  );

  UPDATE public.storage_usage
  SET used_bytes = used_bytes + p_size_bytes,
      updated_at = NOW()
  WHERE tenant_id = p_tenant_id;

  RETURN v_file_id;
END;
$$;

REVOKE ALL ON FUNCTION public.register_uploaded_file(
  UUID, TEXT, TEXT, BIGINT, TEXT
) FROM PUBLIC;

GRANT EXECUTE ON FUNCTION public.register_uploaded_file(
  UUID, TEXT, TEXT, BIGINT, TEXT
) TO authenticated;


-- Give authenticated users access to the public schema
GRANT USAGE ON SCHEMA public TO authenticated;

-- Give authenticated users permission to read memberships
GRANT SELECT ON TABLE public.memberships TO authenticated;

-- Give authenticated users permission to read tenants
GRANT SELECT ON TABLE public.tenants TO authenticated;

-- Enable row-level security
ALTER TABLE public.memberships ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.tenants ENABLE ROW LEVEL SECURITY;

-- Allow users to read their own memberships
DROP POLICY IF EXISTS "Users can view own memberships"
ON public.memberships;

CREATE POLICY "Users can view own memberships"
ON public.memberships
FOR SELECT
TO authenticated
USING (user_id = (SELECT auth.uid()));

-- Allow members to read their own tenants
DROP POLICY IF EXISTS "Members can view their tenants"
ON public.tenants;

CREATE POLICY "Members can view their tenants"
ON public.tenants
FOR SELECT
TO authenticated
USING (
  EXISTS (
    SELECT 1
    FROM public.memberships m
    WHERE m.tenant_id = tenants.id
    AND m.user_id = (SELECT auth.uid())
  )
);

ALTER TABLE public.tenants
ADD COLUMN invite_code TEXT UNIQUE;


UPDATE public.tenants
SET invite_code = UPPER(
  SUBSTRING(encode(gen_random_bytes(8), 'hex'), 1, 10)
)
WHERE invite_code IS NULL;

-- Create automatic invite-code generator
CREATE OR REPLACE FUNCTION public.generate_tenant_invite_code()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  IF NEW.invite_code IS NULL OR NEW.invite_code = '' THEN
    NEW.invite_code :=
      UPPER(SUBSTRING(encode(gen_random_bytes(8), 'hex'), 1, 12));
  END IF;

  RETURN NEW;
END;
$$;

-- Run automatically before a new tenant is inserted
DROP TRIGGER IF EXISTS tenant_invite_code_trigger
ON public.tenants;

CREATE TRIGGER tenant_invite_code_trigger
BEFORE INSERT ON public.tenants
FOR EACH ROW
EXECUTE FUNCTION public.generate_tenant_invite_code();



CREATE OR REPLACE FUNCTION public.join_tenant_by_invite_code(
  p_invite_code TEXT
)
RETURNS UUID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_user_id UUID;
  v_tenant_id UUID;
BEGIN
  -- Get currently logged-in user
  v_user_id := auth.uid();

  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Please log in first.';
  END IF;

  -- Find workspace using invite code
  SELECT t.id
  INTO v_tenant_id
  FROM public.tenants t
  WHERE UPPER(t.invite_code) = UPPER(TRIM(p_invite_code))
  LIMIT 1;

  IF v_tenant_id IS NULL THEN
    RAISE EXCEPTION 'Invalid invite code.';
  END IF;

  -- Prevent duplicate membership
  IF EXISTS (
    SELECT 1
    FROM public.memberships m
    WHERE m.tenant_id = v_tenant_id
      AND m.user_id = v_user_id
  ) THEN
    RAISE EXCEPTION 'You are already a member of this workspace.';
  END IF;

  -- Add user as member
  INSERT INTO public.memberships (
    tenant_id,
    user_id,
    role
  )
  VALUES (
    v_tenant_id,
    v_user_id,
    'member'
  );

  RETURN v_tenant_id;
END;
$$;

-- Allow authenticated users to call this function
REVOKE ALL ON FUNCTION public.join_tenant_by_invite_code(TEXT)
FROM PUBLIC;

GRANT EXECUTE ON FUNCTION public.join_tenant_by_invite_code(TEXT)
TO authenticated;

CREATE OR REPLACE FUNCTION public.get_tenant_invite_code(p_tenant_id UUID)
RETURNS TEXT
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_code TEXT;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Please log in first.';
  END IF;

  SELECT t.invite_code
  INTO v_code
  FROM public.tenants t
  JOIN public.memberships m
    ON m.tenant_id = t.id
  WHERE t.id = p_tenant_id
    AND m.user_id = auth.uid()
    AND m.role = 'owner';

  IF v_code IS NULL THEN
    RAISE EXCEPTION 'Only workspace owners can view the invite code.';
  END IF;

  RETURN v_code;
END;
$$;

REVOKE ALL ON FUNCTION public.get_tenant_invite_code(UUID) FROM PUBLIC;

GRANT EXECUTE ON FUNCTION public.get_tenant_invite_code(UUID)
TO authenticated;


SELECT
    column_name,
    data_type
FROM information_schema.columns
WHERE table_schema = 'public'
AND table_name = 'files'
ORDER BY ordinal_position;


ALTER TABLE public.files ENABLE ROW LEVEL SECURITY;

-- Allow workspace members to upload files
CREATE POLICY "Workspace members can upload files"
ON storage.objects
FOR INSERT
TO authenticated
WITH CHECK (
    bucket_id = 'campusdrive-files'
    AND EXISTS (
        SELECT 1
        FROM public.memberships m
        WHERE m.user_id = (SELECT auth.uid())
        AND m.tenant_id::text = (storage.foldername(name))[1]
    )
);

-- Allow workspace members to read their files
CREATE POLICY "Workspace members can read files"
ON storage.objects
FOR SELECT
TO authenticated
USING (
    bucket_id = 'campusdrive-files'
    AND EXISTS (
        SELECT 1
        FROM public.memberships m
        WHERE m.user_id = (SELECT auth.uid())
        AND m.tenant_id::text = (storage.foldername(name))[1]
    )
);

-- Allow workspace members to delete their files
CREATE POLICY "Workspace members can delete files"
ON storage.objects
FOR DELETE
TO authenticated
USING (
    bucket_id = 'campusdrive-files'
    AND EXISTS (
        SELECT 1
        FROM public.memberships m
        WHERE m.user_id = (SELECT auth.uid())
        AND m.tenant_id::text = (storage.foldername(name))[1]
    )
);

ALTER TABLE public.files ENABLE ROW LEVEL SECURITY;

-- Members can view files in their workspace
DROP POLICY IF EXISTS "Workspace members can view file metadata"
ON public.files;

CREATE POLICY "Workspace members can view file metadata"
ON public.files
FOR SELECT
TO authenticated
USING (
  EXISTS (
    SELECT 1
    FROM public.memberships m
    WHERE m.tenant_id = files.tenant_id
      AND m.user_id = (SELECT auth.uid())
  )
);

-- Members can register files they own
DROP POLICY IF EXISTS "Members can insert their own files"
ON public.files;

CREATE POLICY "Members can insert their own files"
ON public.files
FOR INSERT
TO authenticated
WITH CHECK (
  owner_id = (SELECT auth.uid())
  AND EXISTS (
    SELECT 1
    FROM public.memberships m
    WHERE m.tenant_id = files.tenant_id
      AND m.user_id = (SELECT auth.uid())
  )
);

-- Owners or workspace owners can delete file metadata
DROP POLICY IF EXISTS "Owners can delete workspace files"
ON public.files;

CREATE POLICY "Owners can delete workspace files"
ON public.files
FOR DELETE
TO authenticated
USING (
  EXISTS (
    SELECT 1
    FROM public.memberships m
    WHERE m.tenant_id = files.tenant_id
      AND m.user_id = (SELECT auth.uid())
      AND (
        files.owner_id = (SELECT auth.uid())
        OR m.role = 'owner'
      )
  )
);


SELECT
    column_name,
    column_default,
    is_nullable
FROM information_schema.columns
WHERE table_schema = 'public'
AND table_name = 'files'
ORDER BY ordinal_position;


GRANT USAGE ON SCHEMA public TO authenticated;

GRANT SELECT, INSERT ON TABLE public.files TO authenticated;



CREATE OR REPLACE FUNCTION public.get_tenant_storage_usage(
    p_tenant_id UUID
)
RETURNS BIGINT
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_usage BIGINT;
BEGIN
    IF auth.uid() IS NULL THEN
        RAISE EXCEPTION 'Please log in first.';
    END IF;

    IF NOT EXISTS (
        SELECT 1
        FROM public.memberships m
        WHERE m.tenant_id = p_tenant_id
          AND m.user_id = auth.uid()
    ) THEN
        RAISE EXCEPTION 'You are not a member of this workspace.';
    END IF;

    SELECT COALESCE(SUM(f.size_bytes), 0)
    INTO v_usage
    FROM public.files f
    WHERE f.tenant_id = p_tenant_id;

    RETURN v_usage;
END;
$$;

REVOKE ALL ON FUNCTION public.get_tenant_storage_usage(UUID)
FROM PUBLIC;

GRANT EXECUTE ON FUNCTION public.get_tenant_storage_usage(UUID)
TO authenticated;




CREATE TABLE IF NOT EXISTS public.file_versions (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    file_id UUID NOT NULL REFERENCES public.files(id) ON DELETE CASCADE,
    version_number INTEGER NOT NULL,
    storage_path TEXT NOT NULL,
    size_bytes BIGINT NOT NULL DEFAULT 0,
    mime_type TEXT,
    uploaded_by UUID NOT NULL REFERENCES auth.users(id),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),

    UNIQUE (file_id, version_number)
);

ALTER TABLE public.file_versions ENABLE ROW LEVEL SECURITY;

GRANT SELECT, INSERT, DELETE
ON public.file_versions TO authenticated;

CREATE POLICY "Workspace members can view file versions"
ON public.file_versions
FOR SELECT TO authenticated
USING (
    EXISTS (
        SELECT 1
        FROM public.files f
        JOIN public.memberships m
          ON m.tenant_id = f.tenant_id
        WHERE f.id = file_versions.file_id
          AND m.user_id = (SELECT auth.uid())
    )
);

CREATE POLICY "Workspace members can add file versions"
ON public.file_versions
FOR INSERT TO authenticated
WITH CHECK (
    uploaded_by = (SELECT auth.uid())
    AND EXISTS (
        SELECT 1
        FROM public.files f
        JOIN public.memberships m
          ON m.tenant_id = f.tenant_id
        WHERE f.id = file_versions.file_id
          AND m.user_id = (SELECT auth.uid())
    )
);

CREATE POLICY "Workspace members can delete file versions"
ON public.file_versions
FOR DELETE TO authenticated
USING (
    EXISTS (
        SELECT 1
        FROM public.files f
        JOIN public.memberships m
          ON m.tenant_id = f.tenant_id
        WHERE f.id = file_versions.file_id
          AND m.user_id = (SELECT auth.uid())
    )
);





GRANT UPDATE ON TABLE public.files TO authenticated;

DROP POLICY IF EXISTS "Users can update their own files"
ON public.files;

CREATE POLICY "Users can update their own files"
ON public.files
FOR UPDATE
TO authenticated
USING (
    EXISTS (
        SELECT 1
        FROM public.memberships m
        WHERE m.tenant_id = files.tenant_id
          AND m.user_id = (SELECT auth.uid())
          AND (
              files.owner_id = (SELECT auth.uid())
              OR m.role = 'owner'
          )
    )
)
WITH CHECK (
    EXISTS (
        SELECT 1
        FROM public.memberships m
        WHERE m.tenant_id = files.tenant_id
          AND m.user_id = (SELECT auth.uid())
          AND (
              files.owner_id = (SELECT auth.uid())
              OR m.role = 'owner'
          )
    )
);



CREATE OR REPLACE FUNCTION public.get_tenant_storage_usage(
    p_tenant_id UUID
)
RETURNS BIGINT
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_usage BIGINT;
BEGIN
    IF auth.uid() IS NULL THEN
        RAISE EXCEPTION 'Please log in first.';
    END IF;

    IF NOT EXISTS (
        SELECT 1
        FROM public.memberships m
        WHERE m.tenant_id = p_tenant_id
          AND m.user_id = auth.uid()
    ) THEN
        RAISE EXCEPTION 'You are not a member of this workspace.';
    END IF;

    SELECT COALESCE(SUM(
        COALESCE(v.version_usage, f.size_bytes)
    ), 0)
    INTO v_usage
    FROM public.files f
    LEFT JOIN LATERAL (
        SELECT SUM(fv.size_bytes) AS version_usage
        FROM public.file_versions fv
        WHERE fv.file_id = f.id
    ) v ON TRUE
    WHERE f.tenant_id = p_tenant_id;

    RETURN v_usage;
END;
$$;



ALTER TABLE public.file_versions
ADD COLUMN IF NOT EXISTS mime_type TEXT;

NOTIFY pgrst, 'reload schema';

SELECT *
FROM public.file_versions
ORDER BY version_number DESC;


CREATE OR REPLACE FUNCTION public.get_tenant_storage_usage(
    p_tenant_id UUID
)
RETURNS BIGINT
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_usage BIGINT;
BEGIN
    IF auth.uid() IS NULL THEN
        RAISE EXCEPTION 'Please log in first.';
    END IF;

    IF NOT EXISTS (
        SELECT 1
        FROM public.memberships m
        WHERE m.tenant_id = p_tenant_id
          AND m.user_id = auth.uid()
    ) THEN
        RAISE EXCEPTION 'You are not a member of this workspace.';
    END IF;

    SELECT
        COALESCE((
            SELECT SUM(fv.size_bytes)
            FROM public.file_versions fv
            JOIN public.files f ON f.id = fv.file_id
            WHERE f.tenant_id = p_tenant_id
        ), 0)
        +
        COALESCE((
            SELECT SUM(f.size_bytes)
            FROM public.files f
            WHERE f.tenant_id = p_tenant_id
              AND NOT EXISTS (
                  SELECT 1
                  FROM public.file_versions fv
                  WHERE fv.file_id = f.id
              )
        ), 0)
    INTO v_usage;

    RETURN v_usage;
END;
$$;

REVOKE ALL ON FUNCTION public.get_tenant_storage_usage(UUID)
FROM PUBLIC;

GRANT EXECUTE ON FUNCTION public.get_tenant_storage_usage(UUID)
TO authenticated;

SELECT
    id,
    name,
    bucket_id,
    created_at
FROM storage.objects
WHERE bucket_id = 'campusdrive-files'
ORDER BY created_at DESC;


CREATE TABLE IF NOT EXISTS public.file_shares (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),

    file_id UUID NOT NULL
        REFERENCES public.files(id)
        ON DELETE CASCADE,

    tenant_id UUID NOT NULL
        REFERENCES public.tenants(id)
        ON DELETE CASCADE,

    version_id UUID
        REFERENCES public.file_versions(id)
        ON DELETE SET NULL,

    token TEXT NOT NULL UNIQUE
        DEFAULT encode(gen_random_bytes(32), 'hex'),

    created_by UUID NOT NULL
        REFERENCES auth.users(id),

    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),

    expires_at TIMESTAMPTZ NOT NULL
        DEFAULT (NOW() + INTERVAL '10 minutes'),

    revoked_at TIMESTAMPTZ,

    CONSTRAINT valid_share_expiry
        CHECK (expires_at > created_at)
);

-- Enable Row Level Security
ALTER TABLE public.file_shares ENABLE ROW LEVEL SECURITY;

-- Allow workspace members to view their share records
CREATE POLICY "Workspace members can view shares"
ON public.file_shares
FOR SELECT
TO authenticated
USING (
    EXISTS (
        SELECT 1
        FROM public.memberships m
        WHERE m.tenant_id = file_shares.tenant_id
          AND m.user_id = (SELECT auth.uid())
    )
);

-- Allow authenticated workspace members to create share links
CREATE POLICY "Workspace members can create shares"
ON public.file_shares
FOR INSERT
TO authenticated
WITH CHECK (
    created_by = (SELECT auth.uid())
    AND EXISTS (
        SELECT 1
        FROM public.memberships m
        WHERE m.tenant_id = file_shares.tenant_id
          AND m.user_id = (SELECT auth.uid())
    )
);



GRANT USAGE ON SCHEMA public TO authenticated;
GRANT SELECT, INSERT ON public.file_shares TO authenticated;

-- Indexes for faster lookup
CREATE INDEX IF NOT EXISTS idx_file_shares_token
ON public.file_shares(token);

CREATE INDEX IF NOT EXISTS idx_file_shares_file_id
ON public.file_shares(file_id);

CREATE INDEX IF NOT EXISTS idx_file_shares_expiry
ON public.file_shares(expires_at);



ALTER TABLE public.file_shares
ADD COLUMN IF NOT EXISTS storage_path TEXT;

ALTER TABLE public.file_shares
ADD COLUMN IF NOT EXISTS file_name TEXT;



CREATE OR REPLACE FUNCTION public.get_share_details(p_token TEXT)
RETURNS TABLE (
    file_name TEXT,
    storage_path TEXT,
    expires_at TIMESTAMPTZ,
    revoked_at TIMESTAMPTZ
)
LANGUAGE SQL
SECURITY DEFINER
SET search_path = ''
AS $$
    SELECT
        fs.file_name,
        fs.storage_path,
        fs.expires_at,
        fs.revoked_at
    FROM public.file_shares fs
    WHERE fs.token = p_token
    LIMIT 1;
$$;

REVOKE ALL ON FUNCTION public.get_share_details(TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_share_details(TEXT) TO anon, authenticated;



SELECT
    routine_schema,
    routine_name,
    routine_type
FROM information_schema.routines
WHERE routine_schema = 'public'
AND routine_name = 'get_share_details';



SELECT *
FROM public.get_share_details(
  '0000000000000000000000000000000000000000000000000000000000000000'
);



GRANT USAGE ON SCHEMA public TO service_role;

GRANT EXECUTE
ON FUNCTION public.get_share_details(TEXT)
TO service_role;



SELECT
    file_name,
    created_at,
    expires_at,
    expires_at - created_at AS validity
FROM public.file_shares
ORDER BY created_at DESC
LIMIT 5;



GRANT USAGE ON SCHEMA public TO service_role;

GRANT SELECT, UPDATE ON TABLE public.file_shares TO service_role;

SELECT
  has_table_privilege('service_role', 'public.file_shares', 'SELECT') AS can_select,
  has_table_privilege('service_role', 'public.file_shares', 'UPDATE') AS can_update;





CREATE TABLE IF NOT EXISTS public.activity_logs (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),

    tenant_id UUID NOT NULL
        REFERENCES public.tenants(id) ON DELETE CASCADE,

    user_id UUID REFERENCES auth.users(id) ON DELETE SET NULL,

    file_id UUID REFERENCES public.files(id) ON DELETE SET NULL,

    action TEXT NOT NULL CHECK (
        action IN (
            'upload',
            'download',
            'share',
            'revoke_share',
            'restore',
            'delete'
        )
    ),

    file_name TEXT,

    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_activity_logs_tenant
ON public.activity_logs(tenant_id);

CREATE INDEX IF NOT EXISTS idx_activity_logs_created
ON public.activity_logs(created_at DESC);

ALTER TABLE public.activity_logs ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Workspace members can view activity logs"
ON public.activity_logs
FOR SELECT
TO authenticated
USING (
    EXISTS (
        SELECT 1
        FROM public.memberships m
        WHERE m.tenant_id = activity_logs.tenant_id
        AND m.user_id = (SELECT auth.uid())
    )
);

CREATE POLICY "Workspace members can insert activity logs"
ON public.activity_logs
FOR INSERT
TO authenticated
WITH CHECK (
    user_id = (SELECT auth.uid())
    AND EXISTS (
        SELECT 1
        FROM public.memberships m
        WHERE m.tenant_id = activity_logs.tenant_id
        AND m.user_id = (SELECT auth.uid())
    )
);

GRANT SELECT, INSERT ON public.activity_logs TO authenticated;





SELECT
    id,
    action,
    file_name,
    tenant_id,
    user_id,
    created_at
FROM public.activity_logs
ORDER BY created_at DESC;




CREATE POLICY "Allow authorized users to delete file shares"
ON public.file_shares
FOR DELETE
TO authenticated
USING (
  EXISTS (
    SELECT 1
    FROM public.files f
    WHERE f.id = file_shares.file_id
      AND (
        f.owner_id = (SELECT auth.uid())
        OR EXISTS (
          SELECT 1
          FROM public.memberships m
          WHERE m.tenant_id = f.tenant_id
            AND m.user_id = (SELECT auth.uid())
            AND m.role IN ('owner', 'admin')
        )
      )
  )
);




SELECT
  grantee,
  privilege_type
FROM information_schema.role_table_grants
WHERE table_schema = 'public'
  AND table_name = 'file_shares'
  AND grantee = 'authenticated';



SELECT
  policyname,
  cmd,
  roles,
  qual
FROM pg_policies
WHERE schemaname = 'public'
  AND tablename = 'file_shares';



SELECT
  grantee,
  privilege_type
FROM information_schema.role_table_grants
WHERE table_schema = 'public'
  AND table_name = 'files'
  AND grantee = 'authenticated';




SELECT
    routine_name,
    routine_definition
FROM information_schema.routines
WHERE routine_schema = 'public'
  AND routine_name = 'create_tenant';




SELECT
    trigger_name,
    event_object_table,
    action_statement
FROM information_schema.triggers
WHERE trigger_schema = 'public'
  AND event_object_table = 'tenants';




SELECT
    routine_name,
    routine_definition
FROM information_schema.routines
WHERE routine_schema = 'public'
  AND routine_name = 'generate_tenant_invite_code';




CREATE OR REPLACE FUNCTION public.generate_tenant_invite_code()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  IF NEW.invite_code IS NULL OR NEW.invite_code = '' THEN
    NEW.invite_code :=
      UPPER(SUBSTRING(encode(extensions.gen_random_bytes(8), 'hex'), 1, 12));
  END IF;

  RETURN NEW;
END;
$$;



SELECT
    t.name AS workspace_name,
    f.name AS file_name,
    f.tenant_id
FROM public.files f
JOIN public.tenants t ON t.id = f.tenant_id
ORDER BY t.created_at DESC;




SELECT
    id,
    name,
    slug,
    created_by
FROM public.tenants
ORDER BY created_at DESC;



SELECT
    bucket_id,
    name,
    owner_id
FROM storage.objects
WHERE bucket_id = 'campusdrive-files'
ORDER BY created_at DESC;



SELECT
    name AS storage_path,
    owner_id,
    metadata->>'mimetype' AS file_type,
    metadata->>'size' AS file_size,
    created_at
FROM storage.objects
WHERE bucket_id = 'campusdrive-files'
ORDER BY created_at DESC;