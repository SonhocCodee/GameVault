# GameVault Theme Creation Guide (AI Agent Instructions)

Use this guide with the [GameVault theme skill](../.agents/skills/gamevault-theme/SKILL.md).

---

## 1. Workflow overview

Start with section 3 for every design. For an existing theme, retain its assets, catalog ID and pricing unless changes are requested. For new sets, prepare authorized media under sections 2 and 4 and register the set under section 5. Finish with section 6. Development work stays local unless publication is specifically authorized.

## 2. Removing Watermarks & AI Logos (Mandatory)

AI-generated images and videos (e.g., Gemini Imagen, Veo) often include a small **star/sparkle logo or watermark in the bottom-right (or other) corner**. **Never** ship an asset with a visible watermark.

### 2.1 Images (`wallpaper.webp`, `banner.webp`, `avatar.webp`, `frame.png`)
- Inspect all 4 corners of every source image at full resolution.
- If a watermark is present:
  - **Option A (Crop & Reframe):** Crop slightly inward (preserving exact target aspect ratio, e.g., 16:9 for wallpaper) and upscale/resize cleanly back to `1920x1080` using Lanczos resampling.
  - **Option B (Inpaint / Clean):** If cropping cuts important artwork, cleanly inpaint or clone-patch the corner area so no artifact remains.
- Re-verify the exported `.webp` / `.png` corners visually before proceeding.

### 2.2 Motion Wallpaper Video (`wallpaper.webm`)
- **Always extract and inspect a full-resolution frame** (especially the bottom-right and bottom-left corners) from the source video.
- Remove any corner logo using `ffmpeg`:
  - **Method 1 — Subtle Crop + Scale (cleanest when subject is centered):**
    Trim ~4–6% from the watermarked corner/edges while keeping 16:9 aspect ratio, then scale back to `1920x1080`:
    ```bash
    ffmpeg -y -i input.mp4 -vf "crop=iw*0.92:ih*0.92:iw*0.04:0,scale=1920:1080:flags=lanczos" -an -c:v libvpx-vp9 -crf 32 -b:v 0 -row-mt 1 public/shop/sets/<set-id>/wallpaper.webm
    ```
    *(Adjust `x:y` offset so the watermarked corner—usually bottom-right—is outside the crop box.)*
  - **Method 2 — `delogo` Filter (when cropping is not viable):**
    Locate the exact bounding box `x:y:w:h` of the watermark and blur-interpolate it out:
    ```bash
    ffmpeg -y -i input.mp4 -vf "delogo=x=1810:y=1000:w=95:h=65,scale=1920:1080:flags=lanczos" -an -c:v libvpx-vp9 -crf 32 -b:v 0 -row-mt 1 public/shop/sets/<set-id>/wallpaper.webm
    ```
- **Strip audio (`-an`)** — theme background videos must be silent.
- **Verify the output:** Extract a frame at `t=1s` from the final `wallpaper.webm` and inspect the corner to confirm the logo is completely gone.

### 2.3 Video Caching Note (When Updating an Existing Theme)
- In production, `ThemeMotionVideo.tsx` (`src/renderer/components/ThemeMotionVideo.tsx`) calls `shop:resolveVideo` (`resolveShopThemeVideo` in `src/main/main.ts`), which downloads `https://gametracking.id.vn/community/shop/sets/<set-id>/wallpaper.webm` once and caches it locally at:
  `%APPDATA%\GameVault\shop-cache\sets\<set-id>\wallpaper.webm`
- If you replace `wallpaper.webm` for an existing theme:
  1. Replace `public/shop/sets/<set-id>/wallpaper.webm`.
  2. Deploy the Worker (`npm run deploy:worker` in `GameVault/`) so the CDN serves the new file.
  3. Remind the user to delete `%APPDATA%\GameVault\shop-cache\sets\<set-id>\wallpaper.webm` (or clear `shop-cache`) so the desktop app re-downloads the clean video.

---

## 3. Research the actual UI and map it to GameVault

### 3.1 Collect evidence before styling

- Search for the exact game title plus `settings menu PC screenshot`, `system options UI`, `pause menu gameplay` and the equivalent terms in the game's original language. Try publisher gameplay footage, an interface archive, platform captures or a walkthrough showing navigation. Check the edition and platform. Skip fan redesigns, mods, promotional art and mislabeled results.
- Open the image at readable size or pause the video. Inspect both the selected and resting states. Look for a second screen with a different control, such as a slider or a confirmation prompt. Use motion evidence for animation timing. A still only establishes appearance.
- Record a direct source link, screen, timestamp if relevant, observable feature, target component and any adaptation in the preview notes or task summary. If no trustworthy screen is available, describe the gap and use a provisional direction. Ask for a capture when exact matching depends on it. Never claim an exact typeface from visual resemblance.
- Use game media for visual analysis. Bundle only permitted artwork and redistributable fonts with their licenses. Do not send repository files or private screenshots to external search services.

For example, the [Phantom Blade Zero language settings capture](https://allthings.how/phantom-blade-zero-change-voice-language/) shows a serif heading, narrow labels, a thin horizontal rule and dark text over a pale textured selection with value chevrons. In GameVault, apply that hierarchy to settings titles, labels, dividers and the selected row. Keep a native picker for long lists. Spectral, Asap Condensed and IBM Plex Sans are local substitutes. The bronze frames and red ribbons are GameVault adaptations. Research each new title independently.

### 3.2 Inspect and implement each surface

| Surface and implementation hook | What to change and how to verify |
| --- | --- |
| Renderer theme and backdrop | Trace `shop-theme.ts` and `ThemeBackdrop.tsx`. Define base, ink, muted, accent, surface, hover and border colors. Set panel opacity against the brightest wallpaper frame. Retain the focal area, static fallback and existing pause behavior. |
| Typography | Compare letter proportions, weight, tracking, casing and baseline. Assign display, control, body and numeric families separately. Bundle local WOFF2 subsets including Vietnamese and Latin with licenses. Check “Điện năng”, “Đã phá đảo”, “Tạm dừng”, “1.923 đ”, “0,641 kWh” and long names. Use lining tabular figures for changing values. Measure digits 0–9 after fonts load in the DOM. |
| Panels and navigation | Map frame corners, insets, separators, tab spacing, active markers and selection materials to header, sidebars and nested cards. Use a nine-slice texture for irregular edges. Keep icon hit targets intact. Inspect selected, hover, pressed, disabled and keyboard focus states independently. |
| Library in `App.tsx` | Style `.gv-library-heading` and `.gv-library-tools` as one group. Align input, placeholder, magnifier, clear action, filter, sort and both scan buttons. Let controls wrap without truncating long options. Check empty results and recovery. |
| Dropdowns | Style the closed select, arrow, popup surface, options and checkmark. In supporting Electron versions use `@supports (appearance: base-select)` with `appearance: base-select` on both single selects and `::picker(select)`. Exclude multi-selects and list boxes. Set explicit fallback option background and text. Keep the selected color pair intact when hovered or focused. Test arrows, Enter, Escape, typeahead and opening near viewport edges. |
| `GameCard.tsx` | Use `.gv-library-game`, `.gv-game-status` and `.gv-game-caption`. Match poster frame, status emblem, score, playtime and action icons. Keep artwork legible and retain distinct running, selected, missing-cover and delete states. |
| `AuthBadge.tsx` | Style `.gv-account-menu`, identity, icon palette, separators, group captions, scrollbar and `[aria-pressed]`. Preserve the actual theme swatches. Mark the equipped item with a check or shape. Test long menus, dismissal and scrolling. |
| `SettingsModal.tsx` and dialogs | Review `.gv-settings`, bars, cards, rows, active navigation, steppers, switches, range tracks, text fields, checkboxes, shortcuts, close and footer controls. Check hard-coded fills outside main and portals. Preserve error, warning and destructive button meanings. |
| `PowerStatsView.tsx` | Frame `.gv-power-summary`, align values and units, and match icons, split bar, dots and legend. Preserve precision and calculations. Test 0%, 100%, large costs and live changes. Check the two-column layout and four-column layout. |
| Community, profile and shop | Match search, feeds, segmented filters, editor forms, rankings, dialogs, tooltips, loading, empty states and toasts. Mirror font, surfaces, action and navigation in `ThemePreview.tsx`. Confirm a preview of another game stays independent of the active theme. |

### 3.3 Preview and integrate

For a new direction, offer three distinct interactive studies by default unless the user specifies a count or already chose a direction. Show library controls, an open picker, a selected item, settings, an account menu and live-style metrics alongside navigation and actions. Use synthetic data and preserve the app's real labels. Save review files under `docs/theme-previews/<set-id>/`. Explicitly identify simulated actions.

For a design review, present the studies and wait for the user's selection. For an authorized implementation, carry the chosen design into the renderer and shop. Preserve business logic and the user's current theme preference. Reuse the Phantom Blade Zero component hooks, choosing visual values from the target game. Hide the wallpaper and compare the controls to the reference again. A recognizable theme should survive that test.

## 4. Asset Specifications & Folder Layout

Place all media for a new set under:
```
GameVault/public/shop/sets/<set-id>/
├── avatar.webp       # Square portrait (recommended 512x512, WebP)
├── frame.png         # Square avatar frame with TRANSPARENT center (recommended 512x512 RGBA PNG)
├── banner.webp       # Wide profile banner (recommended ~1600x500 or 16:5, WebP)
├── wallpaper.webp    # Static fallback & poster (1920x1080, WebP)
└── wallpaper.webm    # Motion background (1920x1080, VP9/VP8, muted -an, loopable, ~5-10 MB)
```

- **Important:** Check `src/shared/shop.ts` (`ShopItem`, `GAME_SETS`). If you omit `media` in `shop-game-sets.json`, GameVault assumes all 5 files (`avatar.webp`, `frame.png`, `banner.webp`, `wallpaper.webp`, `wallpaper.webm`) exist. If any file is missing, `tests/shop.test.js` will fail!

---

## 5. Registering & Styling the Theme in Code

### 5.1 `src/shared/shop-game-sets.json`
Add a new object to the JSON array:
```json
{
  "id": "<set-id>",
  "title": "<Game Title>",
  "steamAppId": 123456,
  "sourceUrl": "https://shared.fastly.steamstatic.com/store_item_assets/steam/apps/123456/library_hero.jpg",
  "colors": [
    "#base",
    "#surface",
    "#hover",
    "#accent",
    "#border",
    "#muted",
    "#ink"
  ],
  "items": {
    "avatar": { "name": "<Avatar Name>", "price": 0, "description": "..." },
    "frame": { "name": "<Frame Name>", "price": 0, "description": "..." },
    "banner": { "name": "<Banner Name>", "price": 0, "description": "..." },
    "theme": { "name": "<Game Title>", "price": 0, "description": "..." }
  }
}
```
- The 7 `colors` map in order to `--gv-app-base`, `--gv-app-surface`, `--gv-app-hover`, `--gv-app-accent`, `--gv-app-border`, `--gv-app-muted`, `--gv-app-ink` (see `src/renderer/shop-theme.ts`).
- Ensure high contrast between `base`/`surface` and `ink`/`muted`, and between `accent` and button text.

### 5.2 `src/renderer/game-themes.css`
1. **Token Block** (used by both the desktop app and the Shop preview stage):
   ```css
   :is(:root[data-gamevault-theme='theme-<set-id>'], .gv-theme-preview-stage[data-theme='theme-<set-id>']) {
     --finish-control: ...;
     --finish-hover: ...;
     --finish-primary: ...;
     --finish-primary-2: ...;
     --finish-primary-ink: ...;
     --finish-line: ...;
     --finish-line-strong: ...;
     --finish-radius: ...;
     --finish-panel-radius: ...;
     --finish-panel: ...;
     --finish-panel-edge: ...;
     --finish-cut: none; /* or clip-path polygon(...) */
     --finish-shadow: ...;
     --finish-glow: ...;
     --finish-font: ...;
     --finish-case: uppercase; /* or none */
     --finish-tracking: .08em;
     --finish-active-bar: 0 0 #0000; /* NEVER use `none` here */
     --finish-launch: ...;
     --finish-loader: ...;
   }
   ```
2. **Complete component styling and animation** (based on the user's chosen HTML preview):
   - For larger themes, import a dedicated stylesheet from `src/renderer/index.css` after `game-themes.css`. See `src/renderer/phantom-blade-zero.css` and `src/renderer/assets/pbz/fonts.css`. Prefer stable class names and semantic attributes over utility-class substring matches.
   - Scope desktop app overrides under:
     `:root[data-gamevault-theme='theme-<set-id>'][data-gv-finish='game']`
   - Cover all interactive surfaces consistently:
     - Top header nav: `.gv-app-shell > header nav button`
     - Sub-nav & shop controls: `.gv-nav-bar button`, `.gv-shop-filters button`, `.gv-shop-views button`
     - Profile editor & modals: `.gv-profile-mode-tab`, `.gv-profile-slot-tabs button`, `.gv-profile-segmented button`, `.gv-profile-reset-btn`, `.gv-modal-actions button`, `SettingsModal` (`nav button`, `[aria-current='page']`)
     - Primary CTAs: `.gv-primary`, `button.bg-amd-red`, `button.bg-gv-accent-deep`
   - Also style `.gv-theme-preview-stage[data-theme='theme-<set-id>'][data-finish='game']` so the Shop preview matches.
3. **Performance, Visual Fidelity & Accessibility Rules (Strict):**
   - **Real Textures vs. Procedural SVG Filters:** When a game's UI relies on real organic materials (e.g., hand-torn rice paper, weathered parchment, brushed metal grain), **prefer a 9-slice PNG texture (`border-image` from `src/renderer/assets/`)** rather than procedural SVG `feDisplacementMap` filters — `feDisplacementMap` warps all 4 edges into generic wavy blotches, whereas a 9-slice PNG preserves crisp edges, real paper grain, and exact torn-edge geometry without stretching.
   - **Never** add `filter: blur(...)` to `<video>` (`.gv-theme-motion-video`) or heavy `backdrop-filter` to cards/headers — it causes severe GPU/RAM overhead in Electron.
   - **Always** pause infinite CSS animations under `@media (prefers-reduced-motion: reduce)` and `:root[data-gamevault-theme='theme-<set-id>'][data-gv-finish='game'][data-gv-gaming='true']`.

---

## 6. Verification and delivery

1. Use the existing dev server when available. Otherwise run `rtk npm run dev`. Equip the theme in a test profile through the shop or quick switcher. Confirm the document has the correct game theme ID and finish. Open each surface in section 3, including the expanded dropdown. Compare screenshots against the reference at 1280×720 and 1440×900, at normal and increased scaling.
2. Check dark and bright frames, reduced motion, gaming pause, static fallback, tab order, active and disabled states. Aim for 4.5 to 1 contrast on normal text. Check adjacent controls for overflow and verify the selected option remains readable with keyboard focus. Switch to another theme and back. Verify the shop preview independently.
3. Run `rtk npx tsc --noEmit`, `rtk npm test` and `rtk npm run build:renderer`. For changes to the catalog, check price and set assertions in `tests/shop.test.js`. For shared or Worker changes, also run `rtk npx tsc --noEmit -p worker/tsconfig.json`. Run `rtk npm run build` for full desktop builds.
4. Record the actual test environment, screenshot paths, source links, fallback fonts and any unverified states. Update the pending handoff for local changes. Dev-only changes stop here. For separately authorized releases, follow the repository release procedure and verify the exact Cloudflare account and target before remote operations.
