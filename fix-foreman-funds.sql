-- Apply to the external payroll database (SQL editor). Safe to run more than once.
-- Sets up Foreman Funds: tables, release/confirm actions and administrator edit/delete actions.

-- Additive foreman fund accountability. No historical payroll or payment rows are recalculated.

DO $$
BEGIN
  IF to_regclass('public.payroll_payment_transactions') IS NULL THEN
    RAISE EXCEPTION 'Apply payroll payment-control migrations before foreman fund migrations.';
  END IF;
END;
$$;

CREATE TABLE IF NOT EXISTS public.payroll_foreman_funds (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  payroll_batch_id UUID NOT NULL REFERENCES public.payroll_batches(id) ON DELETE RESTRICT,
  site_id UUID REFERENCES public.projects(id) ON DELETE SET NULL,
  foreman_user_id UUID NOT NULL REFERENCES public.users(user_id) ON DELETE RESTRICT,
  transfer_date DATE NOT NULL,
  amount NUMERIC(12,3) NOT NULL CHECK (amount > 0),
  bank_payment_reference TEXT,
  recorded_by UUID NOT NULL REFERENCES auth.users(id) ON DELETE RESTRICT,
  notes TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'PREPARED'
    CHECK (status IN ('PREPARED','RELEASED','PARTIALLY_DISTRIBUTED','FULLY_DISTRIBUTED','RECONCILED')),
  idempotency_key TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS payroll_foreman_funds_idempotency_idx
  ON public.payroll_foreman_funds(payroll_batch_id, foreman_user_id, idempotency_key)
  WHERE idempotency_key IS NOT NULL;
CREATE INDEX IF NOT EXISTS payroll_foreman_funds_site_month_idx
  ON public.payroll_foreman_funds(site_id, transfer_date DESC);

CREATE TABLE IF NOT EXISTS public.payroll_foreman_distributions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  fund_id UUID NOT NULL REFERENCES public.payroll_foreman_funds(id) ON DELETE RESTRICT,
  payroll_line_id UUID NOT NULL REFERENCES public.payroll_lines(id) ON DELETE RESTRICT,
  employee_id BIGINT NOT NULL REFERENCES public.employees(id) ON DELETE RESTRICT,
  payroll_month TEXT NOT NULL,
  site_id UUID REFERENCES public.projects(id) ON DELETE SET NULL,
  distributed_amount NUMERIC(12,3) NOT NULL CHECK (distributed_amount > 0),
  distribution_date DATE NOT NULL,
  confirmation_reference TEXT,
  confirmed_by UUID NOT NULL REFERENCES auth.users(id) ON DELETE RESTRICT,
  notes TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'CONFIRMED'
    CHECK (status IN ('CONFIRMED','REVERSED')),
  idempotency_key TEXT,
  reversed_at TIMESTAMPTZ,
  reversed_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  reversal_reason TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS payroll_foreman_distributions_unique_line_idx
  ON public.payroll_foreman_distributions(fund_id, payroll_line_id)
  WHERE status = 'CONFIRMED';
CREATE UNIQUE INDEX IF NOT EXISTS payroll_foreman_distributions_idempotency_idx
  ON public.payroll_foreman_distributions(fund_id, idempotency_key)
  WHERE idempotency_key IS NOT NULL;
CREATE INDEX IF NOT EXISTS payroll_foreman_distributions_employee_month_idx
  ON public.payroll_foreman_distributions(employee_id, payroll_month);

ALTER TABLE public.payroll_payment_transactions
  DROP CONSTRAINT IF EXISTS payroll_payment_transactions_source_check;
ALTER TABLE public.payroll_payment_transactions
  ADD CONSTRAINT payroll_payment_transactions_source_check
  CHECK (source IN ('MANUAL','LEGACY_IMPORT','REVERSAL','FOREMAN_DISTRIBUTION'));

ALTER TABLE public.payroll_foreman_funds ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.payroll_foreman_distributions ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.payroll_foreman_funds FROM PUBLIC, anon, authenticated;
REVOKE ALL ON public.payroll_foreman_distributions FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.payroll_foreman_funds TO authenticated;
GRANT SELECT ON public.payroll_foreman_distributions TO authenticated;

DROP POLICY IF EXISTS payroll_foreman_funds_staff_read ON public.payroll_foreman_funds;
CREATE POLICY payroll_foreman_funds_staff_read
  ON public.payroll_foreman_funds FOR SELECT TO authenticated
  USING (
    public.has_payroll_role(ARRAY['admin','hr'])
    OR (
      public.has_payroll_role(ARRAY['manager','foreman'])
      AND site_id IS NOT NULL
      AND public.can_access_project(site_id)
    )
  );

DROP POLICY IF EXISTS payroll_foreman_distributions_staff_read ON public.payroll_foreman_distributions;
CREATE POLICY payroll_foreman_distributions_staff_read
  ON public.payroll_foreman_distributions FOR SELECT TO authenticated
  USING (
    public.has_payroll_role(ARRAY['admin','hr'])
    OR (
      public.has_payroll_role(ARRAY['manager','foreman'])
      AND site_id IS NOT NULL
      AND public.can_access_project(site_id)
    )
  );

CREATE OR REPLACE FUNCTION public.release_payroll_foreman_fund(
  p_batch_id UUID,
  p_foreman_user_id UUID,
  p_transfer_date DATE,
  p_amount NUMERIC,
  p_reference TEXT,
  p_notes TEXT,
  p_idempotency_key TEXT
)
RETURNS UUID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  fund_id UUID;
  batch_row RECORD;
BEGIN
  IF auth.uid() IS NULL
     OR NOT public.has_payroll_role(ARRAY['admin','hr']) THEN
    RAISE EXCEPTION 'Only admin or HR can release foreman funds';
  END IF;
  IF p_amount IS NULL OR p_amount <= 0 THEN
    RAISE EXCEPTION 'Fund amount must be greater than zero';
  END IF;
  IF p_idempotency_key IS NULL OR length(btrim(p_idempotency_key)) < 8 THEN
    RAISE EXCEPTION 'A fund release idempotency key is required';
  END IF;

  SELECT * INTO batch_row
  FROM public.payroll_batches
  WHERE id = p_batch_id
  FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Payroll batch not found'; END IF;

  SELECT id INTO fund_id
  FROM public.payroll_foreman_funds
  WHERE payroll_batch_id = p_batch_id
    AND foreman_user_id = p_foreman_user_id
    AND idempotency_key = p_idempotency_key;
  IF FOUND THEN RETURN fund_id; END IF;

  INSERT INTO public.payroll_foreman_funds(
    payroll_batch_id, site_id, foreman_user_id, transfer_date, amount,
    bank_payment_reference, recorded_by, notes, status, idempotency_key
  )
  VALUES(
    p_batch_id, batch_row.project_id, p_foreman_user_id, p_transfer_date,
    round(p_amount,3), NULLIF(btrim(p_reference),''), auth.uid(),
    COALESCE(btrim(p_notes),''), 'RELEASED', p_idempotency_key
  )
  RETURNING id INTO fund_id;
  RETURN fund_id;
END;
$$;
REVOKE ALL ON FUNCTION public.release_payroll_foreman_fund(UUID,UUID,DATE,NUMERIC,TEXT,TEXT,TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.release_payroll_foreman_fund(UUID,UUID,DATE,NUMERIC,TEXT,TEXT,TEXT) TO authenticated;

CREATE OR REPLACE FUNCTION public.confirm_payroll_foreman_distribution(
  p_fund_id UUID,
  p_payroll_line_id UUID,
  p_employee_id BIGINT,
  p_distributed_amount NUMERIC,
  p_distribution_date DATE,
  p_confirmation_reference TEXT,
  p_notes TEXT,
  p_idempotency_key TEXT
)
RETURNS UUID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  fund_row RECORD;
  line_row RECORD;
  net_amount NUMERIC(12,3);
  paid_amount NUMERIC(12,3);
  fund_distributed NUMERIC(12,3);
  distribution_id UUID;
  existing_id UUID;
BEGIN
  IF auth.uid() IS NULL
     OR NOT public.has_payroll_role(ARRAY['admin','hr','foreman','manager']) THEN
    RAISE EXCEPTION 'You cannot confirm foreman distributions';
  END IF;
  IF p_idempotency_key IS NULL OR length(btrim(p_idempotency_key)) < 8 THEN
    RAISE EXCEPTION 'A distribution idempotency key is required';
  END IF;

  SELECT * INTO fund_row
  FROM public.payroll_foreman_funds
  WHERE id = p_fund_id
  FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Foreman fund not found'; END IF;
  IF public.has_payroll_role(ARRAY['foreman'])
     AND NOT public.has_payroll_role(ARRAY['admin','hr','manager'])
     AND fund_row.foreman_user_id IS DISTINCT FROM auth.uid() THEN
    RAISE EXCEPTION 'A foreman can only confirm distributions for their own released fund';
  END IF;

  SELECT id INTO existing_id
  FROM public.payroll_foreman_distributions
  WHERE fund_id = p_fund_id
    AND idempotency_key = p_idempotency_key
    AND status = 'CONFIRMED';
  IF FOUND THEN RETURN existing_id; END IF;

  SELECT l.*, b.status AS batch_status, b.project_id AS batch_project_id,
         b.month AS batch_month, b.site AS batch_site
    INTO line_row
  FROM public.payroll_lines l
  JOIN public.payroll_batches b ON b.id = l.batch_id
  WHERE l.id = p_payroll_line_id
  FOR UPDATE OF l;
  IF NOT FOUND THEN RAISE EXCEPTION 'Payroll line not found'; END IF;
  IF line_row.employee_id IS DISTINCT FROM p_employee_id THEN
    RAISE EXCEPTION 'Employee identity does not match payroll line';
  END IF;
  IF line_row.batch_id IS DISTINCT FROM fund_row.payroll_batch_id THEN
    RAISE EXCEPTION 'Payroll line is outside the funded batch';
  END IF;

  IF p_distributed_amount IS NULL OR p_distributed_amount <= 0 THEN
    RAISE EXCEPTION 'Distribution amount must be greater than zero';
  END IF;
  SELECT coalesce(sum(distributed_amount),0)
    INTO fund_distributed
  FROM public.payroll_foreman_distributions
  WHERE fund_id = p_fund_id AND status = 'CONFIRMED';
  IF fund_distributed + p_distributed_amount > fund_row.amount + 0.0005 THEN
    RAISE EXCEPTION 'Distribution exceeds undistributed foreman funds';
  END IF;

  net_amount := round(coalesce(line_row.net_pay,line_row.net_salary,0),3);
  SELECT coalesce(sum(amount),0)
    INTO paid_amount
  FROM public.payroll_payment_transactions
  WHERE payroll_line_id = p_payroll_line_id
    AND transaction_status = 'COMPLETED';
  IF paid_amount + p_distributed_amount > net_amount + 0.0005 THEN
    RAISE EXCEPTION 'Distribution exceeds the employee remaining salary';
  END IF;
  IF EXISTS (
    SELECT 1 FROM public.payroll_foreman_distributions
    WHERE fund_id = p_fund_id
      AND payroll_line_id = p_payroll_line_id
      AND status = 'CONFIRMED'
  ) THEN
    RAISE EXCEPTION 'The same foreman fund cannot be distributed to this payroll line twice';
  END IF;

  INSERT INTO public.payroll_foreman_distributions(
    fund_id, payroll_line_id, employee_id, payroll_month, site_id,
    distributed_amount, distribution_date, confirmation_reference,
    confirmed_by, notes, idempotency_key
  )
  VALUES(
    p_fund_id, p_payroll_line_id, p_employee_id, line_row.month,
    line_row.batch_project_id, round(p_distributed_amount,3),
    p_distribution_date, NULLIF(btrim(p_confirmation_reference),''),
    auth.uid(), coalesce(btrim(p_notes),''), p_idempotency_key
  )
  RETURNING id INTO distribution_id;

  INSERT INTO public.payroll_payment_transactions(
    payroll_line_id, employee_id, batch_id, payroll_month, site_id, site_name,
    foreman_user_id, foreman_name, payment_date, amount, payment_method,
    reference_number, recorded_by, transaction_status, notes, source, idempotency_key
  )
  VALUES(
    p_payroll_line_id, p_employee_id, line_row.batch_id, line_row.month,
    fund_row.site_id, line_row.batch_site, fund_row.foreman_user_id, '',
    p_distribution_date, round(p_distributed_amount,3), 'CASH',
    NULLIF(btrim(p_confirmation_reference),''), auth.uid(), 'COMPLETED',
    'Confirmed foreman distribution', 'FOREMAN_DISTRIBUTION', p_idempotency_key
  );

  SELECT coalesce(sum(distributed_amount),0)
    INTO fund_distributed
  FROM public.payroll_foreman_distributions
  WHERE fund_id = p_fund_id AND status = 'CONFIRMED';
  UPDATE public.payroll_foreman_funds
  SET status = CASE
        WHEN fund_distributed >= amount - 0.0005 THEN 'FULLY_DISTRIBUTED'
        WHEN fund_distributed > 0 THEN 'PARTIALLY_DISTRIBUTED'
        ELSE status
      END,
      updated_at = now()
  WHERE id = p_fund_id;

  RETURN distribution_id;
END;
$$;
REVOKE ALL ON FUNCTION public.confirm_payroll_foreman_distribution(UUID,UUID,BIGINT,NUMERIC,DATE,TEXT,TEXT,TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.confirm_payroll_foreman_distribution(UUID,UUID,BIGINT,NUMERIC,DATE,TEXT,TEXT,TEXT) TO authenticated;

NOTIFY pgrst, 'reload schema';

-- ---------------------------------------------------------------------------
-- Administrator corrections for foreman payments.
-- Edits and deletions are recorded in audit_logs; employee payments are
-- reversed through the payment ledger, never erased.
-- ---------------------------------------------------------------------------

DO $$
DECLARE
  target_table TEXT;
BEGIN
  IF to_regprocedure('public.capture_audit_log()') IS NOT NULL THEN
    FOREACH target_table IN ARRAY ARRAY['payroll_foreman_funds','payroll_foreman_distributions']
    LOOP
      EXECUTE format('DROP TRIGGER IF EXISTS %I ON public.%I', target_table || '_audit_log_trg', target_table);
      EXECUTE format(
        'CREATE TRIGGER %I AFTER INSERT OR UPDATE OR DELETE ON public.%I FOR EACH ROW EXECUTE FUNCTION public.capture_audit_log()',
        target_table || '_audit_log_trg', target_table
      );
    END LOOP;
  END IF;
END;
$$;

CREATE OR REPLACE FUNCTION public.update_payroll_foreman_fund(
  p_fund_id UUID,
  p_foreman_user_id UUID,
  p_transfer_date DATE,
  p_amount NUMERIC,
  p_reference TEXT,
  p_notes TEXT
)
RETURNS UUID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  fund_row RECORD;
  fund_distributed NUMERIC(12,3);
BEGIN
  IF auth.uid() IS NULL OR NOT public.has_payroll_role(ARRAY['admin']) THEN
    RAISE EXCEPTION 'Only an administrator can edit a foreman payment';
  END IF;
  IF p_amount IS NULL OR p_amount <= 0 THEN
    RAISE EXCEPTION 'Fund amount must be greater than zero';
  END IF;
  IF p_transfer_date IS NULL THEN
    RAISE EXCEPTION 'A transfer date is required';
  END IF;

  SELECT * INTO fund_row
  FROM public.payroll_foreman_funds
  WHERE id = p_fund_id
  FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Foreman fund not found'; END IF;
  IF fund_row.status = 'RECONCILED' THEN
    RAISE EXCEPTION 'A reconciled foreman fund cannot be edited';
  END IF;

  SELECT coalesce(sum(distributed_amount),0)
    INTO fund_distributed
  FROM public.payroll_foreman_distributions
  WHERE fund_id = p_fund_id AND status = 'CONFIRMED';

  IF round(p_amount,3) < fund_distributed - 0.0005 THEN
    RAISE EXCEPTION 'Fund amount cannot be less than the % already paid to employees from it', fund_distributed;
  END IF;
  IF p_foreman_user_id IS DISTINCT FROM fund_row.foreman_user_id AND fund_distributed > 0 THEN
    RAISE EXCEPTION 'The foreman cannot be changed after employee payments were confirmed from this fund';
  END IF;

  UPDATE public.payroll_foreman_funds
  SET foreman_user_id = coalesce(p_foreman_user_id, foreman_user_id),
      transfer_date = p_transfer_date,
      amount = round(p_amount,3),
      bank_payment_reference = NULLIF(btrim(coalesce(p_reference,'')),''),
      notes = coalesce(btrim(p_notes),''),
      status = CASE
        WHEN fund_distributed <= 0 THEN 'RELEASED'
        WHEN fund_distributed >= round(p_amount,3) - 0.0005 THEN 'FULLY_DISTRIBUTED'
        ELSE 'PARTIALLY_DISTRIBUTED'
      END,
      updated_at = now()
  WHERE id = p_fund_id;
  RETURN p_fund_id;
END;
$$;
REVOKE ALL ON FUNCTION public.update_payroll_foreman_fund(UUID,UUID,DATE,NUMERIC,TEXT,TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.update_payroll_foreman_fund(UUID,UUID,DATE,NUMERIC,TEXT,TEXT) TO authenticated;

CREATE OR REPLACE FUNCTION public.delete_payroll_foreman_fund(
  p_fund_id UUID,
  p_reason TEXT
)
RETURNS UUID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  fund_row RECORD;
BEGIN
  IF auth.uid() IS NULL OR NOT public.has_payroll_role(ARRAY['admin']) THEN
    RAISE EXCEPTION 'Only an administrator can delete a foreman payment';
  END IF;
  IF p_reason IS NULL OR length(btrim(p_reason)) = 0 THEN
    RAISE EXCEPTION 'A reason is required to delete a foreman payment';
  END IF;

  SELECT * INTO fund_row
  FROM public.payroll_foreman_funds
  WHERE id = p_fund_id
  FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Foreman fund not found'; END IF;
  IF fund_row.status = 'RECONCILED' THEN
    RAISE EXCEPTION 'A reconciled foreman fund cannot be deleted';
  END IF;
  IF EXISTS (
    SELECT 1 FROM public.payroll_foreman_distributions
    WHERE fund_id = p_fund_id AND status = 'CONFIRMED'
  ) THEN
    RAISE EXCEPTION 'Employee payments were confirmed from this fund. Delete those employee payments first';
  END IF;

  -- Already-reversed employee payments stay in the payment ledger and audit log.
  DELETE FROM public.payroll_foreman_distributions WHERE fund_id = p_fund_id;
  DELETE FROM public.payroll_foreman_funds WHERE id = p_fund_id;
  RETURN p_fund_id;
END;
$$;
REVOKE ALL ON FUNCTION public.delete_payroll_foreman_fund(UUID,TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.delete_payroll_foreman_fund(UUID,TEXT) TO authenticated;

CREATE OR REPLACE FUNCTION public.reverse_payroll_foreman_distribution(
  p_distribution_id UUID,
  p_reason TEXT
)
RETURNS UUID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  dist_row RECORD;
  tx RECORD;
  fund_distributed NUMERIC(12,3);
BEGIN
  IF auth.uid() IS NULL OR NOT public.has_payroll_role(ARRAY['admin']) THEN
    RAISE EXCEPTION 'Only an administrator can delete a foreman employee payment';
  END IF;
  IF p_reason IS NULL OR length(btrim(p_reason)) = 0 THEN
    RAISE EXCEPTION 'A reason is required to delete a foreman employee payment';
  END IF;

  SELECT * INTO dist_row
  FROM public.payroll_foreman_distributions
  WHERE id = p_distribution_id
  FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Foreman employee payment not found'; END IF;
  IF dist_row.status = 'REVERSED' THEN
    RAISE EXCEPTION 'This foreman employee payment was already deleted';
  END IF;

  PERFORM 1 FROM public.payroll_foreman_funds WHERE id = dist_row.fund_id FOR UPDATE;

  -- Take the amount back off the employee's paid balance through the ledger.
  FOR tx IN
    SELECT id FROM public.payroll_payment_transactions
    WHERE payroll_line_id = dist_row.payroll_line_id
      AND source = 'FOREMAN_DISTRIBUTION'
      AND idempotency_key = dist_row.idempotency_key
      AND transaction_status = 'COMPLETED'
    FOR UPDATE
  LOOP
    PERFORM public.reverse_payroll_payment(tx.id, btrim(p_reason));
  END LOOP;

  UPDATE public.payroll_foreman_distributions
  SET status = 'REVERSED',
      reversed_at = now(),
      reversed_by = auth.uid(),
      reversal_reason = btrim(p_reason)
  WHERE id = p_distribution_id;

  SELECT coalesce(sum(distributed_amount),0)
    INTO fund_distributed
  FROM public.payroll_foreman_distributions
  WHERE fund_id = dist_row.fund_id AND status = 'CONFIRMED';
  UPDATE public.payroll_foreman_funds
  SET status = CASE
        WHEN status = 'RECONCILED' THEN status
        WHEN fund_distributed <= 0 THEN 'RELEASED'
        WHEN fund_distributed >= amount - 0.0005 THEN 'FULLY_DISTRIBUTED'
        ELSE 'PARTIALLY_DISTRIBUTED'
      END,
      updated_at = now()
  WHERE id = dist_row.fund_id;
  RETURN p_distribution_id;
END;
$$;
REVOKE ALL ON FUNCTION public.reverse_payroll_foreman_distribution(UUID,TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.reverse_payroll_foreman_distribution(UUID,TEXT) TO authenticated;

CREATE OR REPLACE FUNCTION public.update_payroll_foreman_distribution(
  p_distribution_id UUID,
  p_distributed_amount NUMERIC,
  p_distribution_date DATE,
  p_confirmation_reference TEXT,
  p_notes TEXT,
  p_reason TEXT
)
RETURNS UUID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  dist_row RECORD;
BEGIN
  IF auth.uid() IS NULL OR NOT public.has_payroll_role(ARRAY['admin']) THEN
    RAISE EXCEPTION 'Only an administrator can edit a foreman employee payment';
  END IF;
  IF p_distributed_amount IS NULL OR p_distributed_amount <= 0 THEN
    RAISE EXCEPTION 'Distribution amount must be greater than zero';
  END IF;
  IF p_distribution_date IS NULL THEN
    RAISE EXCEPTION 'A payment date is required';
  END IF;

  SELECT * INTO dist_row
  FROM public.payroll_foreman_distributions
  WHERE id = p_distribution_id
  FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Foreman employee payment not found'; END IF;
  IF dist_row.status <> 'CONFIRMED' THEN
    RAISE EXCEPTION 'A deleted foreman employee payment cannot be edited';
  END IF;

  -- Reference or notes only: correct the record in place.
  IF round(p_distributed_amount,3) = dist_row.distributed_amount
     AND p_distribution_date = dist_row.distribution_date THEN
    UPDATE public.payroll_foreman_distributions
    SET confirmation_reference = NULLIF(btrim(coalesce(p_confirmation_reference,'')),''),
        notes = coalesce(btrim(p_notes),'')
    WHERE id = p_distribution_id;
    RETURN p_distribution_id;
  END IF;

  -- Amount or date: reverse the old payment and confirm the corrected one, with
  -- the same fund and salary limits as a new payment. Both steps succeed or neither.
  IF p_reason IS NULL OR length(btrim(p_reason)) = 0 THEN
    RAISE EXCEPTION 'A reason is required to change the amount or date';
  END IF;
  PERFORM public.reverse_payroll_foreman_distribution(p_distribution_id, 'Corrected: ' || btrim(p_reason));
  RETURN public.confirm_payroll_foreman_distribution(
    dist_row.fund_id, dist_row.payroll_line_id, dist_row.employee_id,
    round(p_distributed_amount,3), p_distribution_date,
    p_confirmation_reference, p_notes,
    'edit-' || gen_random_uuid()::text
  );
END;
$$;
REVOKE ALL ON FUNCTION public.update_payroll_foreman_distribution(UUID,NUMERIC,DATE,TEXT,TEXT,TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.update_payroll_foreman_distribution(UUID,NUMERIC,DATE,TEXT,TEXT,TEXT) TO authenticated;

NOTIFY pgrst, 'reload schema';
