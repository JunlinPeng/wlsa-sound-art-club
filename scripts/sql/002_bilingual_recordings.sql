-- Keep historical catalog fields and make them optional for new submissions.
alter table public.sounds
  alter column category drop not null,
  alter column time_of_day drop not null,
  alter column recorded_on drop not null,
  alter column story_cn drop not null,
  alter column story_en drop not null,
  alter column transcript_cn drop not null,
  alter column recorder_name drop not null,
  alter column license drop not null,
  add column if not exists description_author text,
  add column if not exists narration_cn_path text,
  add column if not exists narration_en_path text;

-- Legacy entries have no narrations. A bilingual submission binds both
-- recordings to this row, its current review state, and the correct language.
alter table public.sounds drop constraint if exists sounds_bilingual_recordings;
alter table public.sounds add constraint sounds_bilingual_recordings check (
  (description_author is null and narration_cn_path is null and narration_en_path is null)
  or (
    nullif(trim(description_author), '') is not null
    and nullif(trim(audio_description_cn), '') is not null
    and nullif(trim(audio_description_en), '') is not null
    and narration_cn_path is not null and narration_en_path is not null
    and narration_cn_path ~ ('^' || split_part(audio_path, '/', 1) || '/' || id::text || '[.]narration_cn[.][0-9a-f-]+[.](m4a|mp3)$')
    and narration_en_path ~ ('^' || split_part(audio_path, '/', 1) || '/' || id::text || '[.]narration_en[.][0-9a-f-]+[.](m4a|mp3)$')
  )
);
notify pgrst, 'reload schema';
