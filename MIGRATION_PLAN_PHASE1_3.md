# Phase 1.3 Production Migration Plan

## Scope

The external payroll Supabase project is the only operational target. Do not apply or
execute these migrations until staging verification and explicit approval are complete.

## Required order

1. Back up the external database.
2. Apply `20261124000000_payroll_payment_control.sql`.
3. Apply `20261204000000_phase1_payment_scope.sql`.
4. Apply `20261204000100_adjust_approved_payroll_payments.sql`.
5. If the approved-payment wrapper already exists with an unrecognized definition,
   stop and reconcile it before continuing.

`fix-approved-payroll-payment-adjustments.sql` is a prepared external-database repair
and must not be used as the normal migration sequence.

Before migration, verify that no incompatible existing wrapper is installed. The
20261204000100 migration checks structural markers for the payment request table,
primitive RPC calls, employee-project access and approved-batch handling. It will
stop on a different or incomplete function definition rather than silently overwrite it.

## Tables and functions affected

- Creates `public.payroll_payment_transactions`.
- Creates `public.payroll_payment_requests`.
- Adds payment status columns to `public.payroll_lines`.
- Creates payment, reversal, status-sync and approved-payment adjustment functions.
- Creates payment and payroll-line lifecycle triggers.
- Updates the payroll-line lifecycle function and adds payroll-batch delete protection.

The migration does not recalculate gross salary, net salary, deductions, advances or
attendance.

The replacement `enforce_payroll_line_lifecycle` function is installed before the
legacy backfill. Its guarded payment-update mode permits only `paid`,
`payment_status`, and `payment_status_updated_at` reconciliation. It is reinstalled
before the backfill transaction trigger can update existing approved or paid lines.

## Existing paid balance handling

Existing positive `payroll_lines.paid` values are backfilled once as
`LEGACY_IMPORT` transactions only when no transaction history exists. The backfill
requires existing approval or payment metadata. It does not invent original payment
dates or methods.

Approved-payment adjustments reconcile completed ledger totals with `payroll_lines.paid`
before making a top-up or correction. Corrections reverse existing completed
transactions and add replacement history inside the same database transaction.

## Duplicate prevention

- Payment request receipts are keyed by actor and idempotency key.
- Identical payload retries return duplicate status.
- Reused keys with different payloads fail.
- Payroll lines cannot be selected twice in one adjustment operation.
- Advisory transaction locking serializes duplicate submissions.
- Existing transaction and line indexes prevent duplicate legacy import rows.

## RPC grant and revoke summary

- `record_payroll_payments` is owned by `postgres`, and execution is revoked from
  `PUBLIC`, `anon`, and `authenticated` in the base migration.
- `reverse_payroll_payment` is owned by `postgres`, and execution is revoked from
  `PUBLIC`, `anon`, and `authenticated`.
- `adjust_approved_payroll_payments` is the only direct payment adjustment entry point
  granted to authenticated callers.
- The authenticated wrapper executes as `SECURITY DEFINER` and calls the primitive
  functions as the migration owner. Ordinary users cannot call primitives directly.

## Batch status matrix

| Batch status               | ADD/top-up                 | CORRECT       | Reversal      |
| -------------------------- | -------------------------- | ------------- | ------------- |
| APPROVED, unfinalized      | Allowed if balance remains | Admin/HR only | Admin/HR only |
| PAID with outstanding line | Allowed if balance remains | Not allowed   | Admin/HR only |
| PAID and fully paid        | Protected                  | Protected     | Admin/HR only |
| LOCKED / LEGACY            | Denied by wrapper          | Denied        | Admin/HR only |

## Pre-migration verification

Run in staging and record results:

```sql
SELECT count(*) AS transaction_rows
FROM public.payroll_payment_transactions;

SELECT count(*) AS mismatched_lines
FROM public.payroll_lines l
WHERE round(COALESCE(l.paid,0),3) IS DISTINCT FROM (
  SELECT round(COALESCE(sum(t.amount),0),3)
  FROM public.payroll_payment_transactions t
  WHERE t.payroll_line_id=l.id
    AND t.transaction_status='COMPLETED'
);
```

Before migration, a staging snapshot of payroll totals should include:

- Sum of approved net payable.
- Sum of `payroll_lines.paid`.
- Sum of outstanding balances.
- Batch counts by status.
- Existing payment transaction count, if any.

## Post-migration verification

Verify table, RPC and trigger presence:

```sql
SELECT to_regclass('public.payroll_payment_transactions');
SELECT to_regprocedure('public.adjust_approved_payroll_payments(jsonb,text)');
SELECT to_regprocedure('public.record_payroll_payments(jsonb,text)');
SELECT to_regprocedure('public.reverse_payroll_payment(uuid,text)');

SELECT trigger_name
FROM information_schema.triggers
WHERE event_object_schema='public'
  AND event_object_table='payroll_payment_transactions';
```

Re-run the mismatch query above and require zero mismatches for lines that had
previously reconciled balances. Test duplicate submission, partial top-up, correction,
reversal, finalized-batch rejection, manager cross-site denial and foreman denial.

## Backup and rollback

- Take an external Supabase/PostgreSQL backup immediately before migration.
- Record the deployed migration revision and function definitions.
- Rollback should restore from the backup if migration verification fails.
- Do not use SQL `DELETE` or `DROP` statements to repair production payment history.
- Reversals must remain audited and must not delete original transaction rows.
