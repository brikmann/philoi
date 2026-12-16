-- 0336 · spec 24 N2 — grouped chat notifications open the chat.
--
-- notify_message_batches sends type 'chat_batch' with group_id, but notification_route_for had no
-- branch for it, so every "N new messages" bell row was written with route null: a dead tap.
-- Same signature and return shape, so CREATE OR REPLACE keeps the grants. Existing chat_batch rows
-- get the route they should have had (params come from the group_id already in their payload).

CREATE OR REPLACE FUNCTION public.notification_route_for(p_type text, p_data jsonb)
 RETURNS TABLE(route text, params jsonb)
 LANGUAGE sql
 IMMUTABLE
AS $function$
  select
    case p_type
      when 'challenge_invite'            then '/challenge-info/[challengeId]'
      when 'challenge_completed'         then '/challenge-info/[challengeId]'
      when 'challenge_forfeited'         then '/challenge-info/[challengeId]'
      when 'challenge_terms_updated'     then '/challenge-info/[challengeId]'
      when 'challenge_change_request'    then '/challenge-change/[requestId]'
      when 'challenge_change_answered'   then '/challenge-change/[requestId]'
      when 'join_request'                then '/group/[groupId]'
      when 'join_request_approved'       then '/group/[groupId]'
      when 'circle'                      then '/group/[groupId]'
      when 'check_in'                    then '/group/[groupId]'
      when 'message'                     then '/group/[groupId]'
      -- 0336 · the batched group-chat push (notify_message_batches) carries group_id; its bell row
      -- had no route, so tapping it did nothing (spec 24 N2).
      when 'chat_batch'                  then '/group/[groupId]'
      -- 'lockin_still_here' intentionally OMITTED (0224). It carries session_id, never group_id, so
      -- '/group/[groupId]' could never resolve and crashed the app. A null route is correct: the
      -- push's own type-branch handles resume; the bell row is a non-tappable log line.
      else null
    end,
    coalesce(
      case p_type
        when 'challenge_change_request'  then jsonb_build_object('requestId', p_data->>'request_id')
        when 'challenge_change_answered' then jsonb_build_object('requestId', p_data->>'request_id')
        else
          case
            when p_data ? 'challenge_id' then jsonb_build_object('challengeId', p_data->>'challenge_id')
            when p_data ? 'group_id'     then jsonb_build_object('groupId', p_data->>'group_id')
            else null
          end
      end,
      '{}'::jsonb
    );
$function$;

update notification_events
set route = '/group/[groupId]',
    route_params = jsonb_build_object('groupId', payload->>'group_id')
where type = 'chat_batch'
  and route is null
  and nullif(payload->>'group_id', '') is not null;
