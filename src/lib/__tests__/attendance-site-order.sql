-- Isolated PostgreSQL integration fixture; never run this setup in the payroll database.
CREATE ROLE anon;
CREATE ROLE authenticated;
CREATE SCHEMA auth;
CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql AS $$ SELECT NULL::uuid $$;
CREATE TABLE public.employees(id bigint PRIMARY KEY);
CREATE TABLE public.projects(id uuid PRIMARY KEY, name text);
CREATE TABLE public.payroll_lines(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), paid numeric DEFAULT 0);
CREATE TABLE public.timesheets(
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), employee_id bigint,
  project_id uuid, site text, foreman text, foreman_user_id uuid,
  work_date date, created_at timestamptz DEFAULT now(), UNIQUE(employee_id,work_date)
);
CREATE TABLE public.employee_site_assignments(
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), employee_id bigint,
  site text, project_id uuid, foreman text, foreman_user_id uuid,
  effective_from date, effective_to date, created_by uuid, created_at timestamptz DEFAULT now()
);
\i fix-attendance-site-order.sql
INSERT INTO employees VALUES (393),(7),(8);
INSERT INTO projects VALUES ('00000000-0000-4000-8000-000000000001','Adam'),('00000000-0000-4000-8000-000000000002','T-61');
INSERT INTO timesheets(employee_id,project_id,site,foreman,work_date)
VALUES (393,'00000000-0000-4000-8000-000000000001','Adam','Samir','2026-11-10');
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM employee_site_assignments WHERE employee_id=393 AND site='Adam' AND effective_from='2026-11-10') THEN
    RAISE EXCEPTION 'Attendance did not automatically assign an unassigned employee';
  END IF;
END $$;
INSERT INTO timesheets(employee_id,site,foreman,work_date)
VALUES (8,'Adam','Samir','2026-11-11');
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM employee_site_assignments WHERE employee_id=8 AND project_id='00000000-0000-4000-8000-000000000001' AND site='Adam') THEN
    RAISE EXCEPTION 'Legacy site-only attendance did not link the matching project';
  END IF;
END $$;
INSERT INTO timesheets(employee_id,project_id,site,foreman,work_date)
VALUES (393,'00000000-0000-4000-8000-000000000002','T-61','Samir','2026-11-16');
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM employee_site_assignments WHERE employee_id=393 AND site='Adam' AND effective_to='2026-11-15') THEN
    RAISE EXCEPTION 'Transfer did not close the old deployment on day 15';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM employee_site_assignments WHERE employee_id=393 AND site='T-61' AND effective_from='2026-11-16' AND effective_to IS NULL) THEN
    RAISE EXCEPTION 'Transfer did not establish the new site from day 16';
  END IF;
END $$;
INSERT INTO timesheets(employee_id,project_id,site,foreman,work_date)
VALUES (393,'00000000-0000-4000-8000-000000000001','Adam','Samir','2026-11-05');
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM employee_site_assignments WHERE employee_id=393 AND site='Adam' AND effective_from='2026-11-05' AND effective_to='2026-11-09') THEN
    RAISE EXCEPTION 'Backdated attendance did not preserve the later deployment';
  END IF;
END $$;
INSERT INTO timesheets(employee_id,project_id,site,foreman,work_date)
VALUES (7,'00000000-0000-4000-8000-000000000001','Adam','Samir','2026-11-10');
DO $$ BEGIN
  IF (SELECT sort_order FROM timesheets WHERE employee_id=393 AND work_date='2026-11-10') <> 0 OR
     (SELECT sort_order FROM timesheets WHERE employee_id=7 AND work_date='2026-11-10') <> 1 THEN
    RAISE EXCEPTION 'Insertion order was not preserved';
  END IF;
END $$;
UPDATE timesheets SET sort_order = CASE employee_id WHEN 7 THEN 0 ELSE 1 END WHERE work_date='2026-11-10';
INSERT INTO timesheets(employee_id,project_id,site,foreman,work_date)
VALUES (7,'00000000-0000-4000-8000-000000000001','Adam','Samir','2026-11-10')
ON CONFLICT(employee_id,work_date) DO UPDATE SET sort_order=EXCLUDED.sort_order;
DO $$ BEGIN
  IF (SELECT sort_order FROM timesheets WHERE employee_id=7 AND work_date='2026-11-10') <> 0 THEN
    RAISE EXCEPTION 'Monthly-entry upsert lost the saved manual order';
  END IF;
  IF (SELECT COUNT(*) FROM employee_site_assignments WHERE employee_id=7) <> 1 THEN
    RAISE EXCEPTION 'Repeated attendance created a duplicate deployment';
  END IF;
END $$;