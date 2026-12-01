-- Apply ONLY to the existing external payroll database.
-- Additive changes: no payroll amounts, payments or existing attendance allocations are altered.
ALTER TABLE public.timesheets ADD COLUMN IF NOT EXISTS sort_order integer;
ALTER TABLE public.payroll_lines ADD COLUMN IF NOT EXISTS sort_order integer;

-- Legacy insertion order is the best available baseline; exact unsaved historical order cannot be recovered.
WITH ordered AS (
  SELECT id, row_number() OVER (PARTITION BY work_date, project_id, site, foreman ORDER BY created_at, id) - 1 AS position
  FROM public.timesheets
)
UPDATE public.timesheets t SET sort_order = ordered.position
FROM ordered WHERE t.id = ordered.id AND t.sort_order IS NULL;

CREATE OR REPLACE FUNCTION public.attendance_default_sort_order()
RETURNS trigger LANGUAGE plpgsql SET search_path = public AS $$
BEGIN
  IF NEW.sort_order IS NULL THEN
    -- An upsert with omitted order must not move a saved monthly-entry row to the bottom.
    SELECT t.sort_order INTO NEW.sort_order FROM public.timesheets t
    WHERE t.employee_id = NEW.employee_id AND t.work_date = NEW.work_date
      AND t.site = NEW.site AND t.foreman = NEW.foreman;
  END IF;
  IF NEW.sort_order IS NULL THEN
    PERFORM pg_advisory_xact_lock(hashtextextended(NEW.work_date::text || NEW.site || NEW.foreman, 0));
    SELECT COALESCE(MAX(t.sort_order) + 1, 0) INTO NEW.sort_order
    FROM public.timesheets t
    WHERE t.work_date = NEW.work_date AND t.site = NEW.site AND t.foreman = NEW.foreman;
  END IF;
  IF NEW.sort_order < 0 THEN RAISE EXCEPTION 'Attendance row order cannot be negative'; END IF;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS attendance_default_sort_order ON public.timesheets;
CREATE TRIGGER attendance_default_sort_order BEFORE INSERT OR UPDATE ON public.timesheets
FOR EACH ROW EXECUTE FUNCTION public.attendance_default_sort_order();

CREATE OR REPLACE FUNCTION public.link_attendance_site_assignment()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  active_assignment public.employee_site_assignments%ROWTYPE;
  next_date date;
  assignment_project_id uuid;
BEGIN
  -- This is reachable only through a successful timesheet write under existing attendance RLS.
  -- Serialize per employee so concurrent attendance batches cannot overlap deployment inserts.
  PERFORM 1 FROM public.employees WHERE id = NEW.employee_id FOR UPDATE;
  assignment_project_id := NEW.project_id;
  IF assignment_project_id IS NULL THEN
    IF (SELECT COUNT(*) FROM public.projects WHERE lower(trim(name)) = lower(trim(NEW.site))) <> 1 THEN
      RAISE EXCEPTION 'Choose an existing, unambiguous site/project before saving attendance';
    END IF;
    SELECT id INTO assignment_project_id FROM public.projects WHERE lower(trim(name)) = lower(trim(NEW.site));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.projects WHERE id = assignment_project_id AND lower(trim(name)) = lower(trim(NEW.site))) THEN
    RAISE EXCEPTION 'Choose the matching site/project before saving attendance';
  END IF;
  SELECT * INTO active_assignment FROM public.employee_site_assignments
  WHERE employee_id = NEW.employee_id AND effective_from <= NEW.work_date
    AND (effective_to IS NULL OR effective_to >= NEW.work_date)
  ORDER BY effective_from DESC, created_at DESC, id DESC LIMIT 1;

  IF active_assignment.id IS NOT NULL AND active_assignment.project_id = assignment_project_id
    AND lower(trim(active_assignment.site)) = lower(trim(NEW.site)) THEN
    RETURN NEW;
  END IF;

  SELECT MIN(effective_from) INTO next_date FROM public.employee_site_assignments
  WHERE employee_id = NEW.employee_id AND effective_from > NEW.work_date;

  IF active_assignment.id IS NOT NULL AND active_assignment.effective_from = NEW.work_date THEN
    -- Correct only the deployment starting on this date, never a later deployment.
    UPDATE public.employee_site_assignments SET site = NEW.site, project_id = assignment_project_id,
      foreman = NEW.foreman, foreman_user_id = NEW.foreman_user_id
    WHERE id = active_assignment.id;
  ELSE
    IF active_assignment.id IS NOT NULL THEN
      UPDATE public.employee_site_assignments SET effective_to = NEW.work_date - 1
      WHERE id = active_assignment.id;
    END IF;
    INSERT INTO public.employee_site_assignments
      (employee_id, site, project_id, foreman, foreman_user_id, effective_from, effective_to, created_by)
    VALUES (NEW.employee_id, NEW.site, assignment_project_id, NEW.foreman, NEW.foreman_user_id,
      NEW.work_date, LEAST(active_assignment.effective_to, next_date - 1), auth.uid());
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.link_attendance_site_assignment() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS link_attendance_site_assignment ON public.timesheets;
CREATE TRIGGER link_attendance_site_assignment
AFTER INSERT OR UPDATE OF site, project_id, work_date ON public.timesheets
FOR EACH ROW EXECUTE FUNCTION public.link_attendance_site_assignment();

NOTIFY pgrst, 'reload schema';