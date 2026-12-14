"""Local test helpers: serve the app from disk through Playwright routing (no server process)."""
import os, mimetypes

ROOT = "/workspace/qr-studio"
BASE = "http://qrs.local/"

TYPES = {".html": "text/html; charset=utf-8", ".css": "text/css; charset=utf-8",
         ".js": "application/javascript; charset=utf-8", ".json": "application/json",
         ".svg": "image/svg+xml", ".png": "image/png", ".ico": "image/x-icon"}

async def route_site(context):
    async def handler(route):
        url = route.request.url
        path = url.split("qrs.local", 1)[-1].split("?")[0]
        if path in ("", "/"):
            path = "/index.html"
        fp = os.path.join(ROOT, path.lstrip("/"))
        if not os.path.isfile(fp):
            await route.fulfill(status=404, body="not found")
            return
        ext = os.path.splitext(fp)[1].lower()
        ctype = TYPES.get(ext) or mimetypes.guess_type(fp)[0] or "application/octet-stream"
        with open(fp, "rb") as fh:
            body = fh.read()
        await route.fulfill(status=200, body=body, headers={"content-type": ctype,
                            "cache-control": "no-store"})
    await context.route(BASE + "**", handler)
