---
name: gamevault-theme
description: Design, implement or audit GameVault desktop themes and shop previews from in-game Settings, System or Pause menus. Use for adding game sets, matching game typography and controls, or completing a partial theme across the app. Exclude unrelated web styling and wallpaper-only requests.
---

# GameVault desktop themes

Read the [project guide](../../../docs/THEME_CREATION_GUIDE.md). Use sections 3 and 5 for screen mappings and section 6 for verification. Use asset and catalog steps when those files are in scope.

1. Identify the game, edition, set ID and requested deliverable. Respect any approved direction and number of variants. For dev-only work, leave installed copies, production services, publishing and user preferences untouched.
2. Search online for the game's Settings, System, Pause or inventory UI before choosing a visual direction. Inspect actual images or video frames, verify the game and screen and record source links and timestamps. Prefer user captures for the requested edition. When browsing is excluded or unavailable, use supplied material and mark unverified details. Separate observations from adaptations, including substitute fonts.
3. Map the selected row, unselected row, value control, typography and panel treatment to the component checklist in the guide. Include search, open dropdowns, settings, account actions, game cards and live metrics. Check the interface with the wallpaper hidden.
4. For implementation, follow the theme from catalog to root attributes, renderer CSS and shop preview. Scope rules to the requested set. Preserve Vietnamese readability, numerical alignment and destructive action semantics. Verify in Electron with synthetic data and switch away to detect style leaks.
5. Report source links, visual decisions, checks and limitations in Vietnamese. Write Markdown files in English. Distinguish standalone previews, dev renderer checks, packaged builds and deployments.
