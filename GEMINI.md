# Workspace Rules — Ultimate Bingo (`bingo-studio`)

- **Do NOT auto-rebuild the Android APK** (`gradlew assembleRelease` / `assembleDebug`) after editing Android source files unless the user explicitly asks to build the APK.
- Never modify anything inside the sibling backup workspace `c:\Users\mason\CodingProjects\custom-bingo`.
- Never print or commit secrets from `c:\Users\mason\CodingProjects\env.json`.
