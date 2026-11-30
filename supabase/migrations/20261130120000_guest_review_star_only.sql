-- Star-only guest reviews (owner, 30 Nov 2026). The review-request email now has one-tap stars that
-- open the form with the rating chosen; the comment was the last required step, and only 11% of
-- invites were ever used. A guest may now send the rating with no comment.
--
-- A star-only review is stored as body = '' (never NULL), so every reader that parses body as a
-- string keeps working whatever order the SQL and the web code reach production in. A comment, when
-- given, still needs 5+ characters. Approval mirrors '' into reviews.text as NULL (that column has
-- always allowed NULL: signed-in reviews may be rating-only). Star-only reviews count in the ratings
-- and the activity's rating_avg/rating_count, but the /reviews page lists only reviews with words.
--
-- Both function bodies are copied from 20260822000000_guest_reviews.sql (verified identical to
-- production by md5 on 30 Nov 2026) with only the lines marked below changed. CREATE OR REPLACE keeps
-- the existing grants. Re-runnable: the constraint is dropped before it is re-added.

alter table guest_reviews drop constraint if exists guest_reviews_body_check;
alter table guest_reviews
  add constraint guest_reviews_body_check check (body = '' or char_length(body) >= 5);

-- Changed: v_body defaults to '' and the length check applies only to a non-empty comment.
create or replace function api_submit_guest_review(p jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_token text := nullif(p ->> 'token', '');
  v_rating int := (p ->> 'rating')::int;
  v_name text := nullif(btrim(p ->> 'name'), '');
  -- '' = stars only (no comment). Never NULL: readers built before this change parse body as a
  -- string, and the moderation mirror turns '' into reviews.text = NULL.
  v_body text := coalesce(btrim(p ->> 'body'), '');
  v_invite review_invites;
  v_review guest_reviews;
begin
  if v_token is null then
    raise exception 'invalid_or_expired_token';
  end if;
  if v_rating is null or v_rating < 1 or v_rating > 5 then
    raise exception 'invalid_request: rating must be 1..5';
  end if;
  if v_name is null then
    raise exception 'invalid_request: name is required';
  end if;
  if v_body <> '' and char_length(v_body) < 5 then
    raise exception 'invalid_request: body must be empty or at least 5 characters';
  end if;

  select * into v_invite from review_invites where token = v_token for update;
  if v_invite is null or v_invite.used_at is not null or v_invite.expires_at < now() then
    raise exception 'invalid_or_expired_token';
  end if;

  insert into guest_reviews (booking_id, activity_id, customer_name, rating, body)
  values (v_invite.booking_id, v_invite.activity_id, v_name, v_rating, v_body)
  returning * into v_review;

  update review_invites set used_at = now() where id = v_invite.id;

  return jsonb_build_object(
    'id', v_review.id, 'status', v_review.status, 'submittedAt', v_review.submitted_at
  );
end;
$$;

-- Changed: the mirror into reviews stores a star-only review's text as NULL.
create or replace function api_moderate_guest_review(p jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_id uuid := nullif(p ->> 'id', '')::uuid;
  v_action text := p ->> 'action';
  v_review guest_reviews;
begin
  if not is_staff() then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if v_action not in ('approve', 'reject') then
    raise exception 'invalid_request: action must be approve or reject';
  end if;

  select * into v_review from guest_reviews where id = v_id for update;
  if v_review is null then
    raise exception 'not_found';
  end if;
  if v_review.status <> 'pending' then
    raise exception 'invalid_request: review is not pending';
  end if;

  update guest_reviews
     set status = case when v_action = 'approve' then 'approved' else 'rejected' end,
         moderated_at = now(),
         moderated_by = auth.uid()
   where id = v_id
  returning * into v_review;

  if v_action = 'approve' then
    insert into reviews (activity_id, user_id, author, rating, text, created_at)
    values (v_review.activity_id, null, v_review.customer_name, v_review.rating, nullif(v_review.body, ''), v_review.submitted_at);

    update activities a
       set rating_count = sub.cnt,
           rating_avg = case when sub.cnt = 0 then null else round(sub.avg, 1) end
      from (select count(*)::int cnt, avg(rating)::numeric avg from reviews where activity_id = v_review.activity_id) sub
     where a.id = v_review.activity_id;
  end if;

  return jsonb_build_object('id', v_review.id, 'status', v_review.status);
end;
$$;
