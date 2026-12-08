-- Consolidated employee-month allocations with finalized-record protection.

ALTER TABLE public.payroll_site_allocations
  DROP CONSTRAINT IF EXISTS payroll_site_allocations_allocation_basis_check;
ALTER TABLE public.payroll_site_allocations
  ADD CONSTRAINT payroll_site_allocations_allocation_basis_check
  CHECK (allocation_basis IN ('ATTENDANCE_HOURS','LEGACY_ESTIMATED','UNALLOCATED','MANUAL_ADJUSTMENT'));

CREATE OR REPLACE FUNCTION public.refresh_payroll_site_allocations()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  batch_row RECORD;
  allocation_row RECORD;
  total_regular NUMERIC(12,3);
  total_overtime NUMERIC(12,3);
  total_hours NUMERIC(12,3);
  row_count INTEGER;
  allocated_before NUMERIC(12,3) := 0;
  reg_cost NUMERIC(12,3);
  ot_cost NUMERIC(12,3);
  allowance_cost NUMERIC(12,3);
  gross_cost NUMERIC(12,3);
  reg_hours NUMERIC(12,3);
  ot_hours NUMERIC(12,3);
BEGIN
  SELECT * INTO batch_row
  FROM public.payroll_batches
  WHERE id = NEW.batch_id;

  IF batch_row.status IN ('APPROVED','LOCKED','PAID','LEGACY')
     OR COALESCE(NEW.paid,0) > 0
     OR EXISTS (
       SELECT 1 FROM public.payroll_payment_transactions
       WHERE payroll_line_id = NEW.id
         AND transaction_status = 'COMPLETED'
     ) THEN
    RETURN NEW;
  END IF;

  DELETE FROM public.payroll_site_allocations
  WHERE payroll_line_id = NEW.id;

  IF NEW.calculation_version IS NULL OR NEW.gross_pay IS NULL THEN
    RETURN NEW;
  END IF;

  SELECT
    coalesce(sum(regular_hours),0),
    coalesce(sum(overtime_hours),0),
    coalesce(sum(regular_hours + overtime_hours),0),
    count(*)
  INTO total_regular, total_overtime, total_hours, row_count
  FROM (
    SELECT
      CASE
        WHEN project_id IS NULL
          AND lower(btrim(coalesce(site,''))) IN ('','unassigned','unallocated')
        THEN 'UNALLOCATED'
        ELSE site
      END AS allocation_site,
      CASE
        WHEN project_id IS NULL
          AND lower(btrim(coalesce(site,''))) IN ('','unassigned','unallocated')
        THEN NULL
        ELSE project_id
      END AS allocation_project_id,
      coalesce(foreman,'Unassigned') AS allocation_foreman,
      sum(regular_hours) AS regular_hours,
      sum(overtime_hours) AS overtime_hours
    FROM public.timesheets
    WHERE employee_id = NEW.employee_id
      AND work_date >= (NEW.month || '-01')::date
      AND work_date < ((NEW.month || '-01')::date + interval '1 month')
      AND regular_hours + overtime_hours > 0
    GROUP BY 1,2,3
  ) grouped;

  IF coalesce(row_count,0) = 0 THEN
    reg_hours := coalesce(
      NEW.regular_hours,
      greatest(coalesce(NEW.hours,0)-coalesce(NEW.overtime_hours,0),0)
    );
    ot_hours := coalesce(NEW.overtime_hours,0);
    INSERT INTO public.payroll_site_allocations(
      payroll_line_id,employee_id,month,site,foreman,project_id,
      regular_hours,overtime_hours,
      allocated_regular_pay,allocated_overtime_pay,allocated_allowances,
      allocated_gross_cost,allocation_basis,calculation_version
    )
    VALUES(
      NEW.id,NEW.employee_id,NEW.month,'UNALLOCATED','Unassigned',NULL,
      reg_hours,ot_hours,
      coalesce(NEW.regular_pay,reg_hours*coalesce(NEW.rate,0),0),
      coalesce(NEW.overtime_pay,0),
      coalesce(NEW.allowances,0),
      coalesce(NEW.gross_pay,0),
      'UNALLOCATED',NEW.calculation_version
    );
    RETURN NEW;
  END IF;

  FOR allocation_row IN
    SELECT
      allocation_site,
      allocation_project_id,
      allocation_foreman,
      sum(regular_hours) AS regular_hours,
      sum(overtime_hours) AS overtime_hours
    FROM (
      SELECT
        CASE
          WHEN project_id IS NULL
            AND lower(btrim(coalesce(site,''))) IN ('','unassigned','unallocated')
          THEN 'UNALLOCATED'
          ELSE site
        END AS allocation_site,
        CASE
          WHEN project_id IS NULL
            AND lower(btrim(coalesce(site,''))) IN ('','unassigned','unallocated')
          THEN NULL
          ELSE project_id
        END AS allocation_project_id,
        coalesce(foreman,'Unassigned') AS allocation_foreman,
        regular_hours,
        overtime_hours
      FROM public.timesheets
      WHERE employee_id = NEW.employee_id
        AND work_date >= (NEW.month || '-01')::date
        AND work_date < ((NEW.month || '-01')::date + interval '1 month')
        AND regular_hours + overtime_hours > 0
    ) grouped
    GROUP BY allocation_site,allocation_project_id,allocation_foreman
    ORDER BY allocation_site,allocation_foreman
  LOOP
    reg_cost := CASE WHEN total_regular > 0
      THEN round(coalesce(NEW.regular_pay,0)*allocation_row.regular_hours/total_regular,3)
      ELSE 0 END;
    ot_cost := CASE WHEN total_overtime > 0
      THEN round(coalesce(NEW.overtime_pay,0)*allocation_row.overtime_hours/total_overtime,3)
      ELSE 0 END;
    allowance_cost := CASE WHEN total_hours > 0
      THEN round(coalesce(NEW.allowances,0)*(allocation_row.regular_hours+allocation_row.overtime_hours)/total_hours,3)
      ELSE 0 END;
    gross_cost := reg_cost + ot_cost + allowance_cost;
    allocated_before := allocated_before + gross_cost;

    INSERT INTO public.payroll_site_allocations(
      payroll_line_id,employee_id,month,site,foreman,project_id,
      regular_hours,overtime_hours,
      allocated_regular_pay,allocated_overtime_pay,allocated_allowances,
      allocated_gross_cost,allocation_basis,calculation_version
    )
    VALUES(
      NEW.id,NEW.employee_id,NEW.month,allocation_row.allocation_site,
      allocation_row.allocation_foreman,allocation_row.allocation_project_id,
      allocation_row.regular_hours,allocation_row.overtime_hours,
      reg_cost,ot_cost,allowance_cost,gross_cost,
      CASE WHEN allocation_row.allocation_site = 'UNALLOCATED'
           THEN 'UNALLOCATED' ELSE 'ATTENDANCE_HOURS' END,
      NEW.calculation_version
    );
  END LOOP;

  UPDATE public.payroll_site_allocations allocation
  SET allocated_gross_cost = round(coalesce(NEW.gross_pay,0) - (
    SELECT coalesce(sum(allocated_gross_cost),0)
    FROM public.payroll_site_allocations
    WHERE payroll_line_id=NEW.id
      AND id<>allocation.id
  ),3)
  WHERE allocation.id = (
    SELECT id FROM public.payroll_site_allocations
    WHERE payroll_line_id=NEW.id
    ORDER BY site,foreman
    DESC LIMIT 1
  );

  RETURN NEW;
END;
$$;

NOTIFY pgrst, 'reload schema';
