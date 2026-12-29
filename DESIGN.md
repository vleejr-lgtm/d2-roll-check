---
name: D2 Roll Check
description: A personal Destiny 2 gear workbench. Charcoal surfaces, one gold voice, dense and fast.
colors:
  gold: "#E2B74B"
  gold-ink: "#1A1405"
  gold-soft: "rgba(226,183,75,.12)"
  gold-line: "rgba(226,183,75,.45)"
  charcoal-void: "#0A0B0D"
  charcoal-panel: "#121418"
  charcoal-well: "#171A1F"
  charcoal-raised: "#1E2228"
  charcoal-lift: "#252A31"
  hairline: "rgba(255,255,255,.07)"
  hairline-strong: "rgba(255,255,255,.12)"
  hairline-loud: "rgba(255,255,255,.2)"
  bone: "#ECEFF3"
  slate: "#9AA4B2"
  ash: "#687384"
  link-blue: "#9CC6EE"
  verdict-keep: "#3FB37F"
  verdict-close: "#5BA8E6"
  verdict-review: "#E0A23A"
  verdict-trash: "#E5534B"
  verdict-none: "#64748B"
  legacy-amber: "#D98A3A"
  rarity-exotic: "#CEAE33"
  rarity-legendary: "#7A4FD0"
  rarity-rare: "#5076A3"
  rarity-common: "#366F42"
typography:
  headline:
    fontFamily: "Inter, Segoe UI Variable Text, Segoe UI, system-ui, -apple-system, Roboto, sans-serif"
    fontSize: "24px"
    fontWeight: 700
    lineHeight: 1.2
    letterSpacing: "-0.01em"
  title:
    fontFamily: "Inter, Segoe UI Variable Text, Segoe UI, system-ui, -apple-system, Roboto, sans-serif"
    fontSize: "18px"
    fontWeight: 650
    lineHeight: 1.3
    letterSpacing: "-0.01em"
  subtitle:
    fontFamily: "Inter, Segoe UI Variable Text, Segoe UI, system-ui, -apple-system, Roboto, sans-serif"
    fontSize: "15px"
    fontWeight: 650
    lineHeight: 1.35
  body:
    fontFamily: "Inter, Segoe UI Variable Text, Segoe UI, system-ui, -apple-system, Roboto, sans-serif"
    fontSize: "14px"
    fontWeight: 400
    lineHeight: 1.55
    fontFeature: "tnum"
  body-dense:
    fontFamily: "Inter, Segoe UI Variable Text, Segoe UI, system-ui, -apple-system, Roboto, sans-serif"
    fontSize: "13.5px"
    fontWeight: 400
    lineHeight: 1.5
    fontFeature: "tnum"
  label:
    fontFamily: "Inter, Segoe UI Variable Text, Segoe UI, system-ui, -apple-system, Roboto, sans-serif"
    fontSize: "12.5px"
    fontWeight: 500
    lineHeight: 1.4
  micro:
    fontFamily: "Inter, Segoe UI Variable Text, Segoe UI, system-ui, -apple-system, Roboto, sans-serif"
    fontSize: "11px"
    fontWeight: 700
    lineHeight: 1.3
    letterSpacing: "0.04em"
rounded:
  xs: "4px"
  sm: "6px"
  md: "8px"
spacing:
  s1: "4px"
  s2: "8px"
  s3: "12px"
  s4: "16px"
  s5: "20px"
  s6: "24px"
components:
  button-primary:
    backgroundColor: "{colors.gold}"
    textColor: "{colors.gold-ink}"
    rounded: "{rounded.sm}"
    height: "36px"
    padding: "0 18px"
  button-ghost:
    backgroundColor: "transparent"
    textColor: "{colors.bone}"
    rounded: "{rounded.sm}"
    height: "32px"
    padding: "0 12px"
  chip:
    backgroundColor: "transparent"
    textColor: "{colors.slate}"
    rounded: "{rounded.sm}"
    padding: "4px 10px"
  chip-on:
    backgroundColor: "{colors.gold-soft}"
    textColor: "{colors.bone}"
  input:
    backgroundColor: "{colors.charcoal-well}"
    textColor: "{colors.bone}"
    rounded: "{rounded.sm}"
    height: "36px"
    padding: "0 12px"
  panel:
    backgroundColor: "{colors.charcoal-panel}"
    rounded: "{rounded.md}"
    padding: "20px"
  item-tile:
    backgroundColor: "{colors.charcoal-raised}"
    rounded: "{rounded.xs}"
    size: "48px"
  selection-sheet:
    backgroundColor: "{colors.charcoal-panel}"
    rounded: "{rounded.md}"
    width: "min(720px, 100vw)"
---

# Design System: D2 Roll Check

## Overview

**Creative North Star: "The Quartermaster's Bench"**

D2 Roll Check is a workbench, not a showroom. A player comes here between activities to sort gear, plan a build and act on it, usually on a desktop next to the game and sometimes on a phone in the queue. The surface is charcoal so item art (Bungie's own icons, rarity colors, tier diamonds) carries the color, and a single gold voice marks what to do next. Density is a feature: many items, many stats, many states, all readable at a glance with tabular numbers.

The 05H priorities set the bar for every new screen. Controls should be as simple and obvious as DIM's. The optimizer can be as powerful as D2ArmorPicker's, but that power sits behind progressive disclosure instead of a wall of fields. Presentation should be as calm and clean as godroll.tv's: one thing per line, generous separation between groups, no decorative chrome. The look stays D2 Roll Check's own: charcoal, gold and fast. It is never a clone of any of those tools.

Confirmed rejections: no light theme, no second accent color, no decorative gradients or glass, no emoji or unicode stand-ins where a Bungie icon exists, no hover-only actions, and no global overflow masking to hide layout bugs.

**Key Characteristics:**
- Charcoal tonal layering, almost no shadows.
- Gold only for the primary action, the active state and key numbers.
- Real manifest icons with the text label always next to them.
- Tabular numerals everywhere; stats line up across rows.
- Progressive disclosure: summary first, details on request, and active constraints always summarized even when collapsed.
- Draft first: picking or previewing never writes anything. Writes go through a reviewed, named confirmation.

## Colors

A near-black charcoal ramp with one warm gold accent and a small semantic set that always travels with a text label.

### Primary
- **Workbench Gold** (gold): the single primary button per view, the active tab or selected chip, the selected tile ring, focus rings and key numbers such as a reached stat goal. Its tints (gold-soft for selected fills, gold-line for selected borders) are the only other places it appears.
- **Gold Ink** (gold-ink): text on a gold fill.

### Neutral
- **Charcoal Void** (charcoal-void): the page background behind everything.
- **Charcoal Panel** (charcoal-panel): sections, cards, dialogs and the selection sheet.
- **Charcoal Well** (charcoal-well): inputs, selects, nested rows inside a panel.
- **Charcoal Raised** (charcoal-raised): item tile backgrounds, segmented control tracks, hovered rows.
- **Charcoal Lift** (charcoal-lift): the pressed or highest layer (the active segment, a dragged row).
- **Hairlines** (hairline, hairline-strong, hairline-loud): 1px borders by importance: resting, hover or grouped, focused or empty-slot dashed.
- **Bone** (bone): primary text. **Slate** (slate): secondary text, labels, hints. **Ash** (ash): placeholders, disabled text, decorative glyphs only (never body copy: below 4.5:1 on panels).
- **Link Blue** (link-blue): inline links only.

### Semantic (always with a word)
- **Keep green** (verdict-keep): Keep, Ready, OK, capacity left.
- **Close blue** (verdict-close): Close, informational.
- **Review amber** (verdict-review): Review, Needs changes, warnings, over capacity.
- **Trash red** (verdict-trash): Trash, blocked, errors, destructive confirmations.
- **Not rated gray** (verdict-none): unknown, unavailable, not read.
- **Legacy amber** (legacy-amber): Get newer, legacy gear.
- **Rarity** (rarity-exotic, rarity-legendary, rarity-rare, rarity-common): the 2px tile frame and the left edge of rows for an item of that rarity. Never used for state.

### Named Rules
**The One Voice Rule.** Gold appears on at most one filled button per view. Everything else that is clickable is a ghost button or a chip. If two things look primary, one is wrong.

**The Label Travels Rule.** No color carries meaning alone. Every verdict, readiness or capacity color sits next to its word (Ready, Needs changes, 9/10 energy, Unknown).

**The Unknown Is Gray Rule.** Missing or unread data is drawn in gray with the word Unknown or Not read. It is never zero-filled, never green, and never hidden.

## Typography

**Body Font:** Inter (with Segoe UI Variable Text, Segoe UI, system-ui, Roboto)

**Character:** one well-tuned product sans carries everything, from headings to stat numbers. No display face: this is an Operate surface and familiarity beats flourish. Tabular figures are global so columns of stats, timers and counts align without extra work.

### Hierarchy
- **Headline** (700, 24px, 1.2): the page title inside a view, rarely more than one per page.
- **Title** (650, 18px, 1.3): section headings (My builds, Armor Optimizer, Loadout Studio).
- **Subtitle** (650, 15px, 1.35): card names, Studio section titles (Subclass, Weapons, Armor, Mods, Fashion, Artifact, Notes).
- **Body** (400, 14px, 1.55): descriptions, notes, perk text. Notes and descriptions are capped at 72ch.
- **Body dense** (400, 13.5px, 1.5): rows in lists, inputs, selects, picker rows.
- **Label** (500, 12.5px, 1.4): hints, meta lines, chip text, stat names under icons.
- **Micro** (700, 11px, 0.04em tracking, uppercase only for verdict badges): badges, counts on tiles, energy costs.

### Named Rules
**The Five Sizes Rule.** A screen uses at most five of the sizes above. New screens pick from this scale; they do not add 13px or 16px.

**The Number First Rule.** Stat values are bold and tabular; the stat name is a label beside an icon. A row of six stats reads as six numbers, not six sentences.

## Layout

The app shell is a sticky 52px header plus a left sidebar (232px with labels, 60px icons only, a drawer under 1024px). Pages live in `main` with a 2400px max width and a 20px gutter (16px under 640px). Sections are separated by 20 to 28px; items inside a group by 8 to 12px. Spacing comes only from the 4px scale (s1 to s6).

**Responsive model.** Layout responds to its container, not just the viewport: the Armor Optimizer and the Loadout Studio use container queries on their own root so a pinned Activity panel (330 to 390px) narrows them correctly.
- At 1280px and wider: two columns. Settings or the editing sections on the left (about 420 to 480px), results or the summary on the right.
- From 940 to 1279px: two columns with a narrower controls column, secondary detail folded.
- Under 940px: one column. The summary first, then sections stacked, then a sticky action bar at the bottom of the viewport (Save, Save as new, Cancel, Undo).
- Under 640px: selection opens as a full-height sheet. Item grids drop to 4 or 5 tiles per row (48px tiles with an 8px gap); stat strips wrap to 3 per row.

**Widths that must work:** 1920, 1440, 1280, 1024, 768, 430, 390 and 375px, with the Activity panel pinned and unpinned, short windows (700px tall) and browser zoom. Nothing may overflow the page horizontally; long names and warnings wrap.

**Sticky things.** Only action rows stick (the optimizer toolbar row, the Studio action bar). Details and notes scroll with the page. A sticky row never covers the primary action of anything beneath it.

### Named Rules
**The Summary Stays Rule.** While editing, the six-stat summary and the build readiness stay visible: at the top of the right column on desktop, and in the sticky bar on phones.

**The No Jump Rule.** A selection, a background refresh or a redraw never moves the scroll position, closes an open section, or steals focus from where the user is typing.

## Elevation & Depth

Depth comes from tonal layering, not shadows: void, then panel, then well or raised, then lift. A 1px hairline separates layers. Shadows exist in exactly two places: floating layers that sit over content (the selection sheet, popovers, the pinned Activity panel on narrow screens) use one soft ambient shadow, and nothing else does.

### Shadow Vocabulary
- **Float** (`box-shadow: 0 12px 32px rgba(0,0,0,.45)`): the selection sheet, menus and popovers.
- **Side float** (`box-shadow: -10px 0 30px rgba(0,0,0,.6)`): the Activity panel when it floats over a narrow page.

### Named Rules
**The Flat At Rest Rule.** Cards, rows and tiles have no shadow. Hover changes the border and background one step lighter, never lifts.

## Shapes

Gently rounded rectangles: 8px for panels, cards, dialogs and the sheet; 6px for buttons, inputs, chips and segmented controls; 4px for item tiles, badges and stat icons. Item tiles are square. Empty slots are dashed 1px hairline-loud boxes of the same size as a filled tile, so a build's shape reads before its contents. No pills except the circular perk and plug sockets that mirror the game.

## Components

### Buttons
- **Shape:** gently rounded (6px).
- **Primary:** gold fill, gold ink text, 36px high, 0 18px padding, 650 weight. One per view.
- **Ghost:** transparent with a hairline-strong border, bone text, 32px high. Hover: a 5% white wash and a stronger border. Disabled: 45% opacity, and the reason is in its title or a line next to it.
- **Focus:** a 2px gold outline, 2px offset, on keyboard focus only.
- **Icon buttons** (close, clear, move up/down): 32px square minimum, 40px on coarse pointers, always with an aria-label.

### Chips
- **Style:** transparent, hairline border, slate label text, 6px radius.
- **State:** selected chips get a gold-soft fill, a gold-line border and bone text, plus `aria-pressed`. Constraint chips (an active pin, a set goal, a required mod) carry a small clear button inside.

### Segmented control (05H)
- A charcoal-raised track with equal segments. The selected segment is charcoal-lift with bone text and a gold-line border. Used where there are 2 to 4 mutually exclusive modes that all fit (exotic mode, masterwork, tuning). It is a radio group underneath (`role="radiogroup"`, arrow keys move). When the choices do not fit the width it wraps to two rows; it never truncates a label.

### Cards / Containers
- **Corner Style:** 8px.
- **Background:** charcoal-panel on the void; rows inside use charcoal-well.
- **Shadow Strategy:** none (see Elevation).
- **Border:** 1px hairline; hover hairline-strong.
- **Internal Padding:** 12 to 20px; compact build cards 12px.
- Never nest a card inside a card. Inside a panel, group with spacing, a heading and a hairline divider instead.

### Inputs / Fields
- **Style:** charcoal-well fill, 1px hairline, 6px radius, 36px high (32px in dense rows).
- **Focus:** gold border plus a 3px gold-soft ring.
- **Error / Disabled:** an error names the problem and the fix in a line under the field in trash red with an icon; disabled fields are 45% opacity and say why.

### Navigation
- The sidebar groups pages; the active item has a gold bar and `aria-current="page"`. Tabs inside a page (character tabs, Studio sections on phones) are chips or underlined tabs with a gold active underline.

### Item tile (signature)
A 48px square with the manifest icon, a 2px rarity frame, tier diamonds down the left edge, and small overlays: power (bottom right, micro), a lock (top right) with a note mark beside it, in one row and never over each other, Equipped (a gold corner). States: selected (gold ring), needs review (an amber Needs review band over the real definition icon when the exact copy is unknown, never a question mark when the definition is known), missing (dashed empty frame with the slot name), unavailable (40% opacity with the reason in its title), waiting for Bungie (dashed amber outline), Blocked after a change Bungie never confirmed (solid red outline, a red no entry sign in the middle and the word Blocked in the title; on cards and rows the word stands beside the sign).

### Selection sheet (signature, 05H)
One reusable chooser for gear, exotics, subclass abilities, aspects, fragments, mods, shaders, ornaments and artifact perks.
- **Desktop:** a right-side sheet (min(720px, 100vw) wide, full height below the header) over the page with the Float shadow. **Under 640px:** full screen.
- **Anatomy:** a header (title, the slot or socket it fills, a clear Close button), a search field that is focused on open, filter chips, a grid or list of options, and a footer with the current selection, Clear and Done.
- **Options** show the icon, name, one short description line, cost or count on the right, and state: selected (gold ring and a check), unavailable (dimmed with the reason), unknown (gray Unknown). Long descriptions are a details line, not a tooltip only.
- **Behavior:** opening never fetches the manifest again (indexes are cached); search filters the full list and renders in chunks; Escape or Close returns focus to the control that opened it; arrow keys move through options and Enter picks; scrolling inside never closes it; picking edits the draft only and never sends anything. A background refresh keeps the search text, scroll and selection.

### Dual-range stat row (05H)
- One row per stat: a drag handle (the only thing that reorders), the Bungie stat icon and name, the minimum field, a single track with two thumbs (minimum and maximum), the maximum field, and Ignore. Current and reachable values sit under the track as labels.
- Thumbs and fields can never reorder the row. The minimum cannot pass the maximum; coincident thumbs stay grabbable (the last moved thumb is on top). Arrow keys move a focused thumb by 1 (Shift by 10). Values commit on release or on a completed numeric edit, which triggers at most one search.

### Stat strip
Six stat cells in the fixed order Weapons, Health, Class, Grenade, Super, Melee: icon, bold number, and a small difference (+/-) when comparing. Planned, current and theoretical values are labelled, never mixed.

## Player visual system (05K.1, awaiting owner approval)

Where this section differs from the rules above, it wins.

- Surfaces use the `--surface` gradient with a faint lit top edge; the panel radius is 10px. Gold hairlines mark overlays, open build cards and sticky action bars.
- **Page heads:** `.phead` (gold eyebrow, title, one line) on functional pages. **Banners** (`.cine`) only on landing pages, decorative art with real text over it.
- **Icons:** original line drawings shared by navigation and Home; Guardian class symbols next to the class name. Bungie manifest images stay for items, stats and vendors.
- **Filters:** search first, the common choices visible, the rest under More filters (a bottom sheet on phones), removable active filters, Clear all, a way out of every empty result.
- **Action rows on a card:** one lead action with a gold edge, a few bordered, the rest quiet text, destructive last in red.
- **Dual-range row:** one divided list rather than a box per stat; 3px track, 14px thumbs (24px on touch). Text input rules never apply to range inputs.
- **Notices** sit above any sticky bottom or action bar.

## Do's and Don'ts

### Do:
- **Do** use real Bungie manifest icons for items, stats, plugs, shaders, ornaments and artifact perks, with the text name next to them.
- **Do** keep exactly one gold primary action per view, and keep Save, Save as new, Cancel and Undo reachable while editing.
- **Do** show unknown, unavailable and unsupported states in words (Unknown, Not read, Saved for planning, Apply manually).
- **Do** keep every interactive control at least 32px (40px on touch) with a visible gold focus ring.
- **Do** honor `prefers-reduced-motion`: transitions are 140 to 200ms opacity or transform changes, and they turn off entirely under reduced motion.
- **Do** wrap long build names, warnings and descriptions; never clip a control.

### Don't:
- **Don't** add a second accent color, gradients, glass or decorative shadows.
- **Don't** put an action behind hover only; every hover tooltip has a tap or focus equivalent.
- **Don't** nest popups: one selection sheet at a time, no menus inside the sheet that close while you scroll.
- **Don't** zero-fill unknown stats or show an inferred unlock as owned.
- **Don't** use emoji or unicode glyphs where a Bungie icon exists. The few existing glyphs (pin, chevrons, ▲ ▼) are labelled controls and stay until they are replaced by drawn icons.
- **Don't** mask layout bugs with `overflow: hidden` on html, body or main; `overflow-x: clip` on html and body is the only allowed page-level clipping.
