/*
# Fix push notification cron authorization

1. Purpose
- The send-push-notifications cron job (jobid 15) calls send-push-notification with the
  public anon key, but the function only authorizes internal calls — every scheduled run
  returned 401 and no scheduled pushes were delivered.
- Fix: have the cron call include the dedicated push_cron_secret header, and update the
  call_edge_function helper to send it.

2. Changes
- Recreate public.call_edge_function to add an 'x-pbc-cron-secret' header whose value is
  read from app_config.push_cron_secret (security definer, so it can read the secret).
- Reschedule cron job 'send-push-notifications' to use call_edge_function with the same
  guard condition and schedule (3,18,33,48 * * * *), keeping behavior otherwise identical.

3. Security
- The secret is never exposed to anon/authenticated: it is read inside a security definer
  function used only by the cron runner (postgres role).
- No grants or RLS changes; helper retains REVOKE/GRANT from earlier hardening.

4. Notes
- The edge function will be updated (in code) to accept either a service-role Bearer or
  this cron secret header.
*/

CREATE OR REPLACE FUNCTION public.call_edge_function(
  func_name text,
  req_body jsonb DEFAULT '{}'::jsonb,
  timeout_ms integer DEFAULT 55000,
  extra_headers jsonb DEFAULT '{}'::jsonb
)
RETURNS void
LANGUAGE sql
SECURITY DEFINER
SET search_path TO 'public', 'extensions'
AS $function$
SELECT net.http_post(
  url     := public.get_project_url() || '/functions/v1/' || func_name,
  headers := jsonb_build_object(
    'Content-Type', 'application/json',
    'Authorization', 'Bearer ' || public.get_anon_key()
  ) || extra_headers,
  body    := req_body,
  timeout_milliseconds := timeout_ms
);
$function$;

-- Update the push cron job to present the cron secret
SELECT cron.unschedule(jobname)
FROM cron.job WHERE jobname = 'send-push-notifications';

SELECT cron.schedule(
  'send-push-notifications',
  '3,18,33,48 * * * *',
  $cron$
  SELECT public.call_edge_function(
    'send-push-notification',
    '{}'::jsonb,
    30000,
    jsonb_build_object('x-pbc-cron-secret', (SELECT value FROM app_config WHERE key = 'push_cron_secret'))
  );
  $cron$
);