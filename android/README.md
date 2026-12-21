# Bingo Studio — Native Android Caller App (Milestone 5)

Built with **Kotlin**, **Jetpack Compose (Material 3)**, and the first-party **Google Cast SDK** (`play-services-cast-framework`).

- `debug` build flavor points to the staging API URL.
- `release` build flavor uses a single `BuildConfig.API_BASE_URL` constant locked to the production domain.
- See [`../docs/CAST-PROTOCOL.md`](../docs/CAST-PROTOCOL.md) for the Google Cast message contract.
