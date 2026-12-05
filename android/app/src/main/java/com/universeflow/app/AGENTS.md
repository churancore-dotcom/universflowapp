# APK crash capture

- Install the fatal Java/Kotlin handler in Application, before activity/service creation; persist only exception class and frames, then delegate to Android's existing handler. This preserves fatal handling and avoids recording private messages. Native signals and ANRs require a separate crash SDK.