-- Re-import once more: one heart-rate window that crossed the Nov 1 clock change was rejected.
update public.google_connections set backfilled_to = null;
