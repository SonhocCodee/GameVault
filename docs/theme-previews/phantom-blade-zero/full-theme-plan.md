# Phantom Blade Zero · GameVault UI plan

The [interactive study](full-theme.html) combines the library and power summary to review both in one viewport. Keep their existing routes in the application. Sample games, playtime, profile and power readings are fictional. Scans, backups and account actions open a demonstration dialog only.

## Visual direction

Use the existing wallpaper as the main illustration. Keep the face clear of controls, fade the lower edge into ink and avoid competing highlights behind labels. The [State of Play visual breakdown](https://kungfupunk.com/phantom-blade-zero-state-of-play-breakdown) provides context for the illustrated world and tabbed map. This proposal uses original GameVault layouts and replacement fonts.

| Element | Specification |
| --- | --- |
| Typography | Local Spectral 600 for titles and card names. IBM Plex Sans 600 with lining tabular figures for live readings. Be Vietnam Pro 400 for Vietnamese controls, labels and details. Use 14 px for actions and at least 12 px for secondary copy. Verify tabular digits for live values and fall back to a fixed-width number column if necessary. |
| Materials | Ink #110F0E for opaque surfaces, parchment #EFE5D1 for text, bronze #C9A572 for rules and icons, cinnabar #91261C for status ribbons. Reserve the existing torn paper for selected tabs and primary actions. |
| Frames | Square corners, 1 px bronze rules, inset keyline and two opposing corner marks. Use one outer frame around the four metrics. Leave dense lists free of repeated corner marks. |
| Controls | Align search, sort, filter and primary action at 46 px. Use a strong bottom edge, 2 px focus outline, dark popup, paper selection with check, red hover with readable text. Disabled items retain labels and suppress hover. |
| Library | Keep cover art unchanged. Place a text ribbon over the image and title and hours on opaque ink. Allow two lines for long names. Preserve existing actions and metadata. |
| Account | Separate identity, tools and themes with etched lines. Use bronze icons, a check and red wash for the current theme. Keep all existing entries, keyboard access and scrolling in production. |
| Energy | Preserve units, precision and live calculations. Use bronze icons and large light values. Pair the two-color bar with labels and percentages. Test both 0% and 100%. |

## Implementation order

1. Scope typography, colors, surfaces and shared states in `src/renderer/game-themes.css` to `:root[data-gamevault-theme='theme-phantom-blade-zero'][data-gv-finish='game']`. Map the same variables to the shop preview. Bundle the font subsets and licenses in assets. Keep other themes and finishes unchanged.
2. Add stable component classes in `src/renderer/App.tsx` for library tools and cards. Preserve current filter values, sorting options and callbacks. Test `appearance: base-select` and `::picker(select)` in the packaged Electron runtime first. If unavailable, implement an accessible select-only combobox with listbox, typeahead, arrows, Home, End, Enter, Escape, outside click and focus restoration. Verify popup positioning near viewport edges.
3. Apply the shared menu surface to `src/renderer/components/AuthBadge.tsx` and the framed summary to `src/renderer/components/PowerStatsView.tsx`. Check portals inherit the theme. Keep destructive actions distinct from selected rows.
4. Extend the same rules to settings, dialogs, tabs, tooltips, checkboxes, switches, sliders, progress bars, notifications and scrollbars. Review loading, empty, error, disabled, hover and focus states. Match the shop preview to the installed theme.
5. Compare screenshots at 1280×720, 1440×900 and 1920×1080, with 100% and 125% scaling. Verify Vietnamese accents, long labels, keyboard-only navigation, IME input, empty search recovery, reduced motion, static and moving backgrounds. Check normal text contrast of at least 4.5 to 1. Switch away and back to catch leaked styles. Run project type checks, tests and build before release.

## Dev renderer check

The [language menu reference](https://allthings.how/phantom-blade-zero-change-voice-language/) shows a serif heading, narrow labels, a pale textured row, a thin divider and chevrons. The [Electron settings capture](dev-settings.png) uses the real SettingsModal in an isolated Vite test session. Asap Condensed 500 handles control labels, Spectral handles headings, Be Vietnam Pro handles descriptions and IBM Plex Sans handles live figures. The earlier standalone preview illustrates the composition.

## Review images

[Overview](full-main.png) · [Open filter](full-select.png) · [Account menu](full-menu.png)

Open the HTML in current Chrome for the styled picker. It uses relative paths to repository artwork and the renderer font folder. The prototype does not modify application settings or data.