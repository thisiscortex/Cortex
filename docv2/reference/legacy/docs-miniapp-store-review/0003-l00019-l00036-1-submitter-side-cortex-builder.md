## 1. Submitter side (Cortex Builder)

macOS only for now.

1. **Sync:** Builder writes the App Store source into the mini app's `appstore/`
   folder.
2. **Set up release:** turn on **Cortex App Store package**.
3. **Publish:** the release must be on a **public** GitHub repo. Builder does not
   change the repo's visibility itself.
4. **Run Store check:** re-downloads the published files, checks their
   structure, trial-installs both architectures, trial-opens the build for this
   machine, and checks that the app id is still free.
5. **Submit:** enabled only when the latest release has passed the check. The
   submission pins exactly that version.

An ad-hoc signed app can still be submitted, with a note that Apple has not
verified the publisher.

