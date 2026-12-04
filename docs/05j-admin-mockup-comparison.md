# Command Operations Home versus the owner's mockup (05J, Dec 2 2026)

Measured at 1648x928 (primary), 1440 and 390 by `tests/e2e_admin_mockup.py`; screenshots `docs/screenshots/05j/admin_home_r7_*.png`. The mockup itself is not committed.

## Matched
Cinematic hero with gold emblem and live metallic wordmark, ADMIN OPERATIONS subtitle, branded sidebar with gold active item and pinned Return to App, search row with Ctrl+K and gold outlined Refresh, 4x2 cards with colored icons, descriptions and chevrons, right rail (System Health, Quick Links, Recent Admin Activity), Operations Overview strip.

## Remaining deviations
1. Emblem and artwork are original, not the mockup's.
2. No "System Actions" button: no authorized privileged action exists.
3. Card names are the owner's eight categories; the mockup's "Users & Accounts" and "Content & Assets" have no matching feature. Cards carry no status line (status is in aria-label).
4. Sidebar is more compact; the other nine of the 20 views sit in a folded "More views"; no Reports/Settings entries.
5. Quick Links are the four real providers, no Documentation link.
6. Metrics are real data or "Not tracked" / "Not available" (no invented uptime or active-user counts).
7. Row 2 cards are taller where "Token & Credential Watch" wraps.
8. System font instead of the mockup typeface.
9. A folded "All 20 views" list sits under the overview.
10. The rail shows a short "Old snapshot" tag and an attention link when data is stale.
