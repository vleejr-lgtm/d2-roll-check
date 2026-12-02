"""05J by-hand screenshots of the Command Operations console (mock data): python tests/shots_admin.py <label>"""
import sys, os, asyncio
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from playwright.async_api import async_playwright
from admin_view import open_admin, view
NOW = '2026-12-02T08:41:00.000Z'
OPS = {"schema": 1, "ops": "1.0.0", "at": NOW, "overall": "operational", "label": "Operational", "versions": {"app": "abc12345", "main": "def67890", "manifest": "245114-x", "bungieManifest": "245114-x"},
       "components": [{"name": "Website", "status": "operational", "label": "Operational", "summary": "ok"}, {"name": "Bungie API", "status": "operational", "label": "Operational", "summary": "ok"}, {"name": "Sync schedule", "status": "degraded", "label": "Degraded", "origin": "internal", "summary": "Sync missed its schedule"}],
       "incidents": [{"id": "i1", "component": "Sync schedule", "status": "degraded", "label": "Degraded", "severity": "warning", "firstSeen": NOW, "count": 3, "summary": "missed", "cause": "x"}], "maintenance": [], "resolved": [{"component": "Website", "resolvedAt": NOW, "summary": "ok"}], "recovery": [{"what": "Started the missed sync", "ok": True, "at": NOW}], "notifications": {"recent": []}}
lab = sys.argv[1] if len(sys.argv) > 1 else 'x'
async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch(args=['--disable-web-security'])
        for w, h in ((1648, 928), (1440, 900), (390, 844)):
            pg = await open_admin(b, {'ops-data/ops/status.json': OPS, 'intel-data/intel/state.json': {"lastSuccess": "2026-12-02T04:00:00.000Z", "sources": {}}}, [], viewport={'width': w, 'height': h})
            await pg.wait_for_timeout(400)
            await pg.screenshot(path='../docs/screenshots/05j/admin_home_%s_%d.png' % (lab, w), full_page=(w < 500))
            if w < 500:
                await pg.click('#burger'); await pg.wait_for_timeout(300); await pg.screenshot(path='../docs/screenshots/05j/admin_drawer_%s_%d.png' % (lab, w))
            await pg.context.close()
        await b.close()
asyncio.run(main())
