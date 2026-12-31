-- Share of the picture (in %, from the top) that the game covers: the strip with the date and the track of a recorded race.
ALTER TABLE greyhound_videos ADD COLUMN IF NOT EXISTS cover_top INTEGER NOT NULL DEFAULT 14;
