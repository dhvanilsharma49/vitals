#!/usr/bin/env python3
"""Give every JS/CSS file a content-based version in index.html, so browsers fetch changed files
immediately instead of serving a cached copy. Run before publishing: python3 tools/stamp.py"""
import hashlib, json, pathlib, re
root = pathlib.Path(__file__).resolve().parent.parent
v = lambda p: hashlib.sha1((root / p).read_bytes()).hexdigest()[:8]
js = sorted(p.relative_to(root).as_posix() for p in (root / 'js').glob('*.js'))
imap = {'imports': {f'./{p}': f'./{p}?v={v(p)}' for p in js}}
html = (root / 'index.html').read_text()
block = f'<script type="importmap" id="versions">{json.dumps(imap, separators=(",", ":"))}</script>'
if 'id="versions"' in html:
    html = re.sub(r'<script type="importmap" id="versions">.*?</script>', lambda _: block, html, flags=re.S)
else:
    html = html.replace('  <link rel="stylesheet"', f'  {block}\n  <link rel="stylesheet"', 1)
html = re.sub(r'href="css/styles\.css(\?v=\w+)?"', f'href="css/styles.css?v={v("css/styles.css")}"', html)
html = re.sub(r'src="js/app\.js(\?v=\w+)?"', f'src="js/app.js?v={v("js/app.js")}"', html)
(root / 'index.html').write_text(html)
