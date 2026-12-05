"""Which host a request really goes to, for test routing and the live smoke check.

A substring test ("bungie.net" in url) also matches evilbungie.net, bungie.net.example.com and a query string that
merely mentions it. These read the host the URL names instead."""
from urllib.parse import urlsplit

LOCAL_HOSTS = ('127.0.0.1', 'localhost', '::1')


def host_of(url):
    try:
        return (urlsplit(url).hostname or '').rstrip('.').lower()
    except ValueError:
        return ''


def on_host(url, *domains):
    """True when the URL's host is one of the domains or a subdomain of one."""
    host = host_of(url)
    return bool(host) and any(host == d or host.endswith('.' + d) for d in domains)


def is_local(url):
    """True for what never leaves this machine: files, in page data and this machine's own servers."""
    scheme = url.split(':', 1)[0].lower()
    if scheme in ('file', 'data', 'blob', 'about'):
        return True
    return scheme in ('http', 'https', 'ws', 'wss') and host_of(url) in LOCAL_HOSTS


async def local_only(route):
    """The last step of a Playwright route in a test: only what stays on this machine goes through."""
    return await (route.continue_() if is_local(route.request.url) else route.abort())
