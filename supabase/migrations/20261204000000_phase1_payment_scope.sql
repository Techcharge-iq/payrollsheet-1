-- Forward migration for production database. It does not alter existing transactions.
-- Apply only after the payment-control migration is deployed.

DO $$
BEGIN
  IF to_regclass('public.payroll_payment_transactions') IS NULL THEN
    RAISE EXCEPTION
      'Missing public.payroll_payment_transactions. Apply supabase/migrations/20261124000000_payroll_payment_control.sql first, then rerun this migration.';
  END IF;
END;
$$;

CREATE OR REPLACE FUNCTION public.enforce_payroll_payment_scope()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  line_employee_id BIGINT;
  batch_project_id UUID;
BEGIN
  IF NEW.transaction_status = 'COMPLETED'
     AND public.has_payroll_role(ARRAY['manager'])
     AND NOT public.has_payroll_role(ARRAY['admin','hr']) THEN
    SELECT l.employee_id, b.project_id
      INTO line_employee_id, batch_project_id
    FROM public.payroll_lines l
    JOIN public.payroll_batches b ON b.id=l.batch_id
    WHERE l.id=NEW.payroll_line_id;

    IF line_employee_id IS NULL
       OR batch_project_id IS NULL
       OR NOT public.can_access_employee_project(line_employee_id, batch_project_id) THEN
      RAISE EXCEPTION 'Managers can only record payments for assigned employee and site allocations';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.enforce_payroll_payment_scope() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.enforce_payroll_payment_scope() TO authenticated;

DROP TRIGGER IF EXISTS payroll_payment_scope_trg ON public.payroll_payment_transactions;
CREATE TRIGGER payroll_payment_scope_trg
BEFORE INSERT OR UPDATE ON public.payroll_payment_transactions
FOR EACH ROW EXECUTE FUNCTION public.enforce_payroll_payment_scope();

NOTIFY pgrst, 'reload schema';
