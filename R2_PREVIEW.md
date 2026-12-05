# Test R2 audio on DropDeck Preview

## Release Preview playback

Use `rinkbeats-r2-release-preview` to test playback on the launch build. Scope the four `R2_*` values, `SUPABASE_SERVICE_ROLE_KEY`, and the existing Supabase browser settings to that Preview branch. Leave `VITE_R2_AUDIO_UPLOADS` unset for playback-only testing. Add the release Preview origin to the bucket CORS policy alongside the payment Preview origin.

When the Preview uses the existing Supabase project where migration 016 and the follow-up `service_role` SELECT grant were already applied, reuse that database as configured. Test playback and seeking on one known Supabase track and one verified R2 track.

## Payment Preview upload testing

1. Confirm the Preview branch uses a separate Supabase test project. In that project's SQL Editor, apply migration `20261205_016_r2_audio.sql` after migrations 013–015.
2. In Vercel, target Preview on `rinkbeats-payment-preview`. Keep the four existing `R2_*` variables and add `SUPABASE_SERVICE_ROLE_KEY` as a **Secret**, using the test project's legacy `service_role` JWT key. The server uses it to mark audio ready after checking the R2 object. Keep this credential out of browser variables.
3. Set `VITE_R2_AUDIO_UPLOADS` to `true` on the same branch to opt new uploads into R2. Existing Supabase audio continues to use its original URLs.
4. Under the private R2 bucket's Settings → CORS Policy, add the exact stable Preview origin. If Vercel redirects you to a different preview hostname, use the final origin shown in your browser.

```json
[
  {
    "AllowedOrigins": ["https://YOUR-PREVIEW-HOST"],
    "AllowedMethods": ["GET", "HEAD", "PUT"],
    "AllowedHeaders": ["Content-Type", "If-None-Match", "Range"],
    "ExposeHeaders": ["Accept-Ranges", "Content-Range", "ETag"],
    "MaxAgeSeconds": 3600
  }
]
```

5. Deploy the code to Preview. On the exact allowed origin, upload and play a test track and drag to a cue point. Reload and play an older Supabase track. Check an unrelated team cannot open the new private track. With a test shared-library source and receiving team, import a new R2 track, verify its cues and full-library setlist copy, then delete the disposable copy and confirm its object is gone.

For an interrupted upload, try playing the track after reloading. If it is unavailable, delete the incomplete song and upload it again. Returning new uploads to Supabase only requires disabling the upload flag and redeploying. Keep the R2 credentials to play tracks already written to R2. Existing files need a separate migration and verification before cleanup can reduce Supabase storage.
