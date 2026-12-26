# Ultimate Bingo Party Pack Archive Format (`.zip`)

Official Catalog Packs can be imported and exported from **Admin → Catalogs** as `.zip` archives.

## 1. Archive Layouts

### Single-Pack Archive
```
classic-75-ball-bingo.zip
├── manifest.json
├── items.csv
└── images/
    ├── B1.png
    ├── B2.png
    └── ...
```

### Multi-Pack Bundle Archive
```
bingo-packs-export.zip
├── classic-75-ball-bingo/
│   ├── manifest.json
│   ├── items.csv
│   └── images/
│       └── B1.png
└── world-geography/
    ├── manifest.json
    ├── items.csv
    └── images/
        └── ...
```

The importer also accepts a `.zip` that wraps one or more nested `.zip` pack archives.

---

## 2. `manifest.json` Schema

```json
{
  "schemaVersion": 1,
  "slug": "classic-75-ball-bingo",
  "name": "Classic 75-Ball Bingo",
  "description": "Traditional B-1–O-75 bingo with color-matched bingo ball graphics.",
  "accessTier": "published",
  "priceCents": null,
  "proPriceCents": null,
  "defaultColumns": {
    "labels": ["B", "I", "N", "G", "O"],
    "fullNames": ["", "", "", "", ""],
    "colors": ["#fca5a5", "#fdba74", "#fef08a", "#86efac", "#93c5fd"]
  }
}
```

| Field | Required | Notes |
| --- | --- | --- |
| `schemaVersion` | No | Defaults to `1`. |
| `slug` | Yes | Lowercase alphanumeric and hyphens only (`^[a-z0-9-]+$`). |
| `name` | Yes | Display name (max 160 chars). |
| `description` | No | Short summary (max 1000 chars). |
| `accessTier` | No | One of `draft`, `published`, `pro`, `licensed`. Defaults to `draft`. |
| `priceCents` | No | Reserved for Storefront packs (`INT UNSIGNED` or `null`). |
| `proPriceCents` | No | Reserved for Storefront Pro discount pricing (`INT UNSIGNED` or `null`). |
| `defaultColumns` | No | 5 column `labels`, `fullNames`, and hex `colors`. |

---

## 3. `items.csv` Format

UTF-8 CSV with a header row:

```csv
number,label,image,column
1,B-1,images/B1.png,1
2,B-2,images/B2.png,1
```

| Column | Required | Notes |
| --- | --- | --- |
| `number` | Yes | Numeric item identifier (integer). |
| `label` | Yes | Item display text (max 200 chars). |
| `image` | No | Relative path inside archive (e.g. `images/B1.png`), bare filename (`B1.png`), or public `https://` URL. |
| `column` | No | Pinned column `1`–`5`, or blank for automatic quintile assignment. |

When imported, local archive images are validated (extension + MIME) and stored under `web/assets/curated/{finalSlug}/<filename>`, with `image_ref` rewritten to `assets/curated/{finalSlug}/<filename>`.

---

## 4. Security & Conflict Resolution

- **Zip-Slip Protection:** Archive entries containing `..`, absolute paths, or backslashes escaping the staging root are rejected.
- **Allowed Extensions:** Only `.json`, `.csv`, `.png`, `.jpg`, `.jpeg`, `.webp` are extracted.
- **Atomic Staging:** Archives extract into `assets/curated/.tmp_{uuid}/`, validate completely, move into place, and remove the temp folder in `finally{}`.
- **Slug Conflicts (`conflictMode`):**
  - `ask` (default): Returns HTTP `409` with `needsConflictResolution: true` and a `conflicts` array listing existing packs and distinct user counts.
  - `overwrite`: Replaces metadata, items, and curated images for the matching slug.
  - `copy`: Imports under a new unique slug (e.g. `{slug}-copy-2`) and appends `(Copy)` to the name.
  - `skip`: Leaves conflicting packs untouched and imports only non-conflicting packs.
