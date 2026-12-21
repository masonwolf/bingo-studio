# Google Cast Custom Message Protocol

- **Application ID:** `1FFED2B5`
- **Namespace:** `urn:x-cast:com.custombingo.game`
- **Transport:** UTF-8 JSON over Google Cast CAF Custom Message Bus
- **Receiver:** `web/cast-receiver/index.html` (Chromecast, Google TV, Android TV, Nest Hub)
- **Sender:** Native Android Caller App (`android/`) and desktop Chrome test harness

## Message Envelope

Every message is a JSON object with `type` (string) and `payload` (object):

```json
{
  "type": "STATE_SYNC",
  "payload": {}
}
```

## Messages: Sender (Phone) -> Receiver (TV)

### 1. `STATE_SYNC`
Sent immediately after `RECEIVER_READY`, on library switch, or after reconnection. Hydrates the complete display state.

```json
{
  "type": "STATE_SYNC",
  "payload": {
    "libraryName": "World Cities",
    "hasFreeSpace": true,
    "columnLabels": ["B", "I", "N", "G", "O"],
    "columnFullNames": ["", "", "", "", ""],
    "columnColors": ["#fca5a5", "#fdba74", "#fef08a", "#86efac", "#93c5fd"],
    "items": [
      { "key": "1|tokyo", "number": 1, "label": "Tokyo", "column": 1, "imageUrl": "" }
    ],
    "drawnKeys": ["1|tokyo"],
    "gameCode": "FKH",
    "joinUrl": "https://example.com/?code=FKH",
    "displaySettings": {
      "theme": "dark",
      "imageFit": "cover",
      "boardFontScale": 1.0,
      "showNumberOnOverlay": true,
      "includeCurrentInHistory": true,
      "enableBingoFlash": true,
      "bingoMessage": "BINGO",
      "bingoColor": "#fbbf24",
      "bingoFlashSpeed": 0.65,
      "noBingoMessage": "No Bingo",
      "noBingoColor": "#f87171"
    }
  }
}
```

### 2. `DRAW_UPDATE`
Sent on every Draw Next, Undo, or New Game reset.

```json
{
  "type": "DRAW_UPDATE",
  "payload": {
    "drawnKeys": ["1|tokyo", "14|paris"],
    "currentKey": "14|paris"
  }
}
```

### 3. `VERIFY_OVERLAY`
Triggered when the caller verifies a card seed (or dismisses the overlay).

```json
{
  "type": "VERIFY_OVERLAY",
  "payload": {
    "status": "bingo",
    "seed": 482917,
    "linesText": "Row 3",
    "detailText": "Card #482917 Verified"
  }
}
```
`status` is `"bingo"`, `"no-bingo"`, or `"clear"`.

### 4. `DISPLAY_SETTINGS`
Live-updates TV theme, flashboard font size, image fit, or overlay preferences from the Android Cast sheet without reloading the library.

### 5. `STANDBY`
Sent when the caller navigates back to the Library Picker while keeping the Cast TV connected (`"Ready for Next Game"` splash).

## Messages: Receiver (TV) -> Sender (Phone)

### `RECEIVER_READY`
Sent once the CAF Receiver finishes booting, prompting the phone to transmit `STATE_SYNC`.

```json
{
  "type": "RECEIVER_READY",
  "payload": {
    "receiverVersion": "1.0.0",
    "viewportWidth": 1920,
    "viewportHeight": 1080
  }
}
```
