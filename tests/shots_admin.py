"""05J: by-hand screenshots of the redesigned Command Operations page (mock data). python tests/shots_admin.py <label>"""
import sys, os, asyncio
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from playwright.async_api import async_playwright
from admin_view import open_admin
import e2e_admin_redesign as E
