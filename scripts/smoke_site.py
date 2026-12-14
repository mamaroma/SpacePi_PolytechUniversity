"""Verify the frontend and key public API routes after deployment."""
import json
import re
import sys
from html import unescape
from urllib.parse import quote
from urllib.request import Request, urlopen


def fetch(base: str, path: str, expected_type: str) -> bytes:
    request = Request(base + path, headers={"Cache-Control": "no-cache"})
    with urlopen(request, timeout=12) as response:
        content_type = response.headers.get_content_type()
        if response.status != 200 or content_type not in expected_type.split():
            raise RuntimeError(f"{path}: HTTP {response.status}, {content_type}")
        return response.read()


def check(base: str) -> None:
    html = fetch(base, "/", "text/html").decode()
    scripts = re.findall(r'<script\b[^>]*\bsrc="(/assets/[^"]+\.js)"', html)
    if not scripts:
        raise RuntimeError("The home page has no application script")
    for path in scripts:
        if not fetch(base, path, "application/javascript text/javascript").strip():
            raise RuntimeError(f"{path}: empty application script")

    feed = json.loads(fetch(base, "/api/news/feed", "application/json"))
    if not isinstance(feed["items"], list) or not isinstance(feed["total"], int):
        raise RuntimeError("Unexpected response from the news feed")
    if feed["items"]:
        article = feed["items"][0]
        page = fetch(base, "/news/" + quote(article["id"], safe=""), "text/html").decode()
        titles = re.findall(r"<title>(.*?)</title>", page, re.DOTALL)
        if [unescape(title) for title in titles] != [article["title"]]:
            raise RuntimeError("The direct news link has the wrong title")

    catalog = json.loads(fetch(base, "/api/satellites/info", "application/json"))
    if not isinstance(catalog, list) or any("id" not in item or "name" not in item for item in catalog):
        raise RuntimeError("Unexpected response from the satellite catalog")

    telemetry = json.loads(fetch(base, "/api/telemetry/dashboard?days=1", "application/json"))
    if not isinstance(telemetry["buckets"], list) or not isinstance(telemetry["cursor"], int):
        raise RuntimeError("Unexpected response from the telemetry dashboard")


if __name__ == "__main__":
    try:
        check(sys.argv[1].rstrip("/"))
    except Exception as error:
        sys.exit(f"Site check failed: {error}")
    print("Home page, JavaScript, news, satellite catalog and telemetry are available")
