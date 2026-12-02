# Recording guide

Goal: a small test set of squat and pushup videos with a known rep count, so the Accuracy page can
measure rep counting and the form rules. We're not training the classifier, so this doesn't need
hundreds of reps.

## Camera setup
- Film from the **side**, phone in landscape, on a stand or propped up. Don't hold it.
- Camera at about hip height, 2 to 3 m away. The whole body, head to feet, stays in frame for the whole set.
  The pose model struggles when the head is cut off.
- Even light, a plain background, nobody walking through. Close-fitting clothes so the knees and hips are visible.
- If you can, film a second person or change the setup once (different room or phone) so the test isn't only on one angle.
- **Pushups are different:** stand the phone **upright (portrait) on the floor**, side-on, with head to feet in frame.
  Pushups tracked poorly with the phone in landscape.

## What to record
- About 6 to 10 videos in all, sets of 5 to 8 reps: roughly half squats and half pushups. Make about a third of the reps bad.
- Bad reps on purpose, a few of each fault: shallow (hips stay above the knees), too much forward lean, bouncing
  back down without standing up. Mix them into sets with good reps; don't only film all-good and all-bad sets.
- A couple of sets with a pause at the bottom, and one slow set and one fast set, since the counter has to cope with both.
- Say the rep count out loud or write it down right after each set. You need the true count for every video.
- A few pushup sets too, with some sagging-hip and half-depth reps mixed in. These are for rep-count accuracy only:
  the Labeler is squat only, so don't label them.

## Files
- MP4 (H.264). Name them `person-set-N.mp4`, e.g. `alex-set-3.mp4`. The Labeler keys its saved labels on the file name,
  so keep names unique and don't rename a video after labeling it.
- Videos go in the shared Google Drive folder, **not** git.
- Keep a list of true rep counts per video; you'll type them into the Accuracy page.

## After recording
1. Labeler (squat videos): pick a video, enter the person's name, Analyze, watch each rep and mark it good or bad (and the fault).
   Use one standard throughout: bad means one of the three flags, or form you'd correct in a gym.
2. Export `labels.csv` and save it as `data/labels.csv`. Commit it.
3. Accuracy page: press **Check against my labels** for the form-rule confusion matrix, then add the videos
   and true counts for rep-count accuracy. Pick the exercise first; run squat and pushup videos separately.
4. If lean or depth flags disagree with what you labeled, look at the numbers in the Labeler and adjust
   `THRESHOLDS` in `web/src/brain/formRules.js`.
