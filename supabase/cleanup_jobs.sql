-- Daily cleanup of old rows (30-day retention), run by pg_cron.
-- Approved by the owner on 2026-12-19. Applied to the live database the same day.
--
-- What is deleted, every day at 03:17 UTC:
--   * notifications older than 30 days (read or unread)
--   * payments still PENDING after 30 days (abandoned checkouts). The webhook
--     only matches PENDING rows from the last 2 days, and the return page only
--     checks the latest one, so nothing reads rows this old.
--   * rate_limits windows older than 30 days (hit_rate_limit already trims
--     most of them after a day; this is a safety net)
--   * pg_cron's own run log older than 30 days
--
-- Not deleted on purpose:
--   * affiliate_clicks: the affiliate and admin dashboards show lifetime click
--     totals, so deleting old clicks would change those numbers.
--   * search_queries: holds one row per search term (not a log), and powers
--     the popular-search suggestions.
--
-- Deletes are small (a few rows a day), so they add almost no disk IO.

CREATE EXTENSION IF NOT EXISTS pg_cron;

-- Replace the job if it already exists.
SELECT cron.unschedule(jobid) FROM cron.job WHERE jobname = 'daily-cleanup-30d';

SELECT cron.schedule(
  'daily-cleanup-30d',
  '17 3 * * *',
  $job$
    DELETE FROM public.notifications WHERE created_at < now() - interval '30 days';
    DELETE FROM public.payments WHERE status = 'PENDING' AND created_at < now() - interval '30 days';
    DELETE FROM public.rate_limits WHERE window_start < now() - interval '30 days';
    DELETE FROM cron.job_run_details WHERE end_time < now() - interval '30 days';
  $job$
);
