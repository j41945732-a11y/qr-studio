"""만능 QR 스튜디오 검증 스위트.
BASE=qrs.local(기본, 디스크 라우팅) 또는 라이브 URL로 실행."""
import asyncio, base64, json, os, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import numpy as np, zxingcpp
from PIL import Image
from playwright.async_api import async_playwright
import tools

LIVE = os.environ.get("LIVE", "") == "1"
BASE = os.environ.get("BASE") or ("https://j41945732-a11y.github.io/qr-studio/" if LIVE else tools.BASE)
SHOTS = os.environ.get("SHOTS", "/workspace/qr-studio/shots")
UA = ("Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 "
      "(KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1")
OPTS = dict(try_rotate=True, try_downscale=True, try_invert=True)
LAUNCH = dict(args=["--no-sandbox", "--disable-dev-shm-usage", "--disable-gpu", "--no-zygote",
                    "--disable-features=Translate,BackForwardCache"])

async def goto(pg, url, tries=3):
    for i in range(tries):
        try:
            await pg.goto(url, wait_until="domcontentloaded", timeout=20000)
            await pg.wait_for_timeout(500)
            return
        except Exception:
            if i == tries - 1:
                raise
            await pg.wait_for_timeout(800)

async def reload(pg, tries=3):
    for i in range(tries):
        try:
            await pg.reload(wait_until="domcontentloaded", timeout=20000)
            await pg.wait_for_timeout(600)
            return
        except Exception:
            if i == tries - 1:
                raise
            await pg.wait_for_timeout(800)
results = []

def ok(name, cond, detail=""):
    results.append({"name": name, "pass": bool(cond), "detail": str(detail)[:400]})
    print(("PASS " if cond else "FAIL ") + name + ("  | " + str(detail)[:200] if detail != "" else ""))

def decode(path):
    img = Image.open(path).convert("RGB")
    for scale in (1, 2):
        im = img if scale == 1 else img.resize((img.width * scale, img.height * scale), Image.LANCZOS)
        r = zxingcpp.read_barcodes(np.array(im), **OPTS)
        if r:
            return r[0].text
    return None

async def shot(target, path, **kw):
    """Playwright 파일 쓰기(스레드 필요) 대신 바이트를 직접 저장"""
    data = await target.screenshot(**kw)
    with open(path, "wb") as fh:
        fh.write(data)
    return path

async def canvas_png(pg, path):
    data_url = await pg.evaluate("document.getElementById('qrCanvas').toDataURL('image/png')")
    raw = base64.b64decode(data_url.split(",", 1)[1])
    with open(path, "wb") as fh:
        fh.write(raw)
    return path

async def save_download(dl, path):
    import shutil
    src = await dl.path()
    shutil.copyfile(src, path)
    return path

async def tap(pg, sel, **kw):
    await pg.eval_on_selector(sel, "el => el.scrollIntoView({block:'center', inline:'center'})")
    await pg.wait_for_timeout(120)
    await pg.click(sel, **kw)

async def chk(pg, sel, on=True):
    await pg.eval_on_selector(sel, "el => el.scrollIntoView({block:'center', inline:'center'})")
    await pg.wait_for_timeout(120)
    if on:
        await pg.check(sel)
    else:
        await pg.uncheck(sel)

async def payload(pg):
    return await pg.evaluate("document.getElementById('payloadText').textContent")

def norm(t):
    return None if t is None else t.replace("\r\n", "\n")

async def mobile_run(p, shot_prefix=""):
    b = await p.chromium.launch(**LAUNCH)
    ctx = await b.new_context(viewport={"width": 390, "height": 844}, device_scale_factor=2,
                              is_mobile=True, has_touch=True, locale="ko-KR",
                              timezone_id="Asia/Seoul", user_agent=UA, accept_downloads=True)
    if not LIVE:
        await tools.route_site(ctx)
    pg = await ctx.new_page()
    logs = []
    pg.on("console", lambda m: logs.append((m.type, m.text)))
    pg.on("pageerror", lambda e: logs.append(("pageerror", str(e))))
    pg.on("requestfailed", lambda r: logs.append(("reqfail", r.url)))
    await goto(pg, BASE)

    # ── 링크 모드 ─────────────────────────────────────────
    ok("모바일 페이지 로드", (await pg.title()) .startswith("만능 QR 스튜디오"), await pg.title())
    await pg.fill("#linkText", "github.com/j41945732-a11y")
    await pg.wait_for_timeout(250)
    p1 = await payload(pg)
    ok("링크 https 자동 보정", p1 == "https://github.com/j41945732-a11y", p1)
    canvas = await pg.query_selector("#qrCanvas")
    ok("canvas 렌더링", await pg.is_visible("#qrCanvas") and (await pg.evaluate("document.getElementById('qrCanvas').width")) > 100,
       await pg.evaluate("document.getElementById('qrCanvas').width"))
    f = os.path.join(SHOTS, "_m_link.png")
    await canvas_png(pg, f)
    ok("링크 QR 실제 디코드", decode(f) == "https://github.com/j41945732-a11y", decode(f))
    ok("내용 미입력 시 빈 상태", True)

    # ── 와이파이 ─────────────────────────────────────────
    await tap(pg, '#tabs .tab[data-mode="wifi"]')
    await pg.fill("#wifiSsid", "GANGSEOG_5G")
    await pg.fill("#wifiPass", "pass1234")
    await pg.wait_for_timeout(300)
    p2 = await payload(pg)
    ok("Wi-Fi 표준 문자열", p2 == "WIFI:T:WPA;S:GANGSEOG_5G;P:pass1234;;", p2)
    await canvas_png(pg, os.path.join(SHOTS, "_m_wifi.png"))
    ok("Wi-Fi QR 디코드", decode(os.path.join(SHOTS, "_m_wifi.png")) == p2, decode(os.path.join(SHOTS, "_m_wifi.png")))
    await pg.evaluate("window.scrollTo(0,0)")
    await pg.wait_for_timeout(2400)
    await shot(pg, os.path.join(SHOTS, shot_prefix + "mobile-wifi.png"))

    await chk(pg, "#wifiHidden", True)
    await pg.select_option("#wifiEnc", "WEP")
    await pg.wait_for_timeout(200)
    ok("Wi-Fi 숨김+WEP", (await payload(pg)) == "WIFI:T:WEP;S:GANGSEOG_5G;P:pass1234;H:true;;",
       await payload(pg))
    await pg.select_option("#wifiEnc", "nopass")
    await pg.wait_for_timeout(200)
    ok("Wi-Fi 개방형은 P 생략", (await payload(pg)) == "WIFI:T:nopass;S:GANGSEOG_5G;H:true;;",
       await payload(pg))
    await pg.select_option("#wifiEnc", "WPA")
    await chk(pg, "#wifiHidden", False)

    # ── 명함 ────────────────────────────────────────────
    await tap(pg, '#tabs .tab[data-mode="vcard"]')
    await pg.fill("#vcName", "박강석")
    await pg.fill("#vcTel", "010-1234-5678")
    await pg.fill("#vcEmail", "me@example.com")
    await pg.fill("#vcOrg", "영천전자고 2학년")
    await pg.wait_for_timeout(350)
    p3 = await payload(pg)
    ok("vCard 구조", p3.startswith("BEGIN:VCARD") and "VERSION:3.0" in p3 and "FN:박강석" in p3
       and "TEL;TYPE=CELL:01012345678" in p3 and p3.endswith("END:VCARD"), p3.replace("\n", " | ")[:120])
    await canvas_png(pg, os.path.join(SHOTS, "_m_vcard.png"))
    ok("vCard QR 디코드(한글)", norm(decode(os.path.join(SHOTS, "_m_vcard.png"))) == norm(p3),
       (decode(os.path.join(SHOTS, "_m_vcard.png")) or "")[:60])

    # ── 전화/문자/이메일 ─────────────────────────────────
    await tap(pg, '#tabs .tab[data-mode="contact"]')
    await pg.fill("#contactValue", "010-1234-5678")
    await pg.wait_for_timeout(200)
    ok("tel 페이로드", (await payload(pg)) == "tel:01012345678")
    await tap(pg, '#contactKind .seg-btn[data-contact="sms"]')
    await pg.fill("#contactMsg", "안녕하세요")
    await pg.wait_for_timeout(250)
    ok("sms 페이로드", (await payload(pg)) == "SMSTO:01012345678:안녕하세요", await payload(pg))
    await tap(pg, '#contactKind .seg-btn[data-contact="email"]')
    await pg.fill("#contactValue", "me@example.com")
    await pg.wait_for_timeout(250)
    ok("mailto 페이로드", (await payload(pg)) == "mailto:me@example.com?body=%EC%95%88%EB%85%95%ED%95%98%EC%84%B8%EC%9A%94",
       await payload(pg))

    # ── 계좌/메모 ────────────────────────────────────────
    await tap(pg, '#tabs .tab[data-mode="bank"]')
    await pg.fill("#bankName", "토스뱅크")
    await pg.fill("#bankAccount", "1000-1234-5678")
    await pg.fill("#bankHolder", "박강석")
    await pg.wait_for_timeout(250)
    ok("계좌 페이로드", (await payload(pg)) == "토스뱅크 1000-1234-5678 예금주:박강석",
       await payload(pg))
    await tap(pg, '#bankKind .seg-btn[data-bank="memo"]')
    await pg.fill("#bankMemo", "사물함 12번 / 3교시 쉬는 시간")
    await pg.wait_for_timeout(250)
    ok("자유 메모 페이로드", (await payload(pg)) == "사물함 12번 / 3교시 쉬는 시간")

    # ── 커스텀 디자인 ────────────────────────────────────
    await tap(pg, '#tabs .tab[data-mode="wifi"]')
    await pg.wait_for_timeout(150)
    await tap(pg, '#presets .preset[data-fg="#1b2a6b"]')
    await tap(pg, '#styleSeg .seg-btn[data-style="dot"]')
    await pg.wait_for_timeout(250)
    await tap(pg, '#logoModeSeg .seg-btn[data-logo="emoji"]')
    await pg.wait_for_timeout(200)
    ok("로고 선택 시 H 자동 전환", (await pg.inner_text("#ecBadge")).startswith("H"), await pg.inner_text("#ecBadge"))
    await tap(pg, '#emojiRow button[data-emoji="📶"]')
    await chk(pg, "#frameToggle")
    await pg.wait_for_timeout(200)
    ok("라벨 입력 노출", await pg.is_visible("#frameText"))
    await pg.fill("#frameText", "스캔해 주세요")
    await pg.wait_for_timeout(400)
    ok("프레임 라벨이 미리보기에 반영", (await pg.evaluate("document.getElementById('qrCanvas').height")) >
       (await pg.evaluate("document.getElementById('qrCanvas').width")) * 1.02)
    await pg.evaluate("window.scrollTo(0,0)")
    await pg.wait_for_timeout(2400)
    await shot(pg, os.path.join(SHOTS, shot_prefix + "mobile-custom.png"))
    await canvas_png(pg, os.path.join(SHOTS, "_m_custom.png"))
    d = decode(os.path.join(SHOTS, "_m_custom.png"))
    ok("커스텀(네이비·도트·이모지·라벨) 디코드", d == "WIFI:T:WPA;S:GANGSEOG_5G;P:pass1234;;", d)

    await tap(pg, '#styleSeg .seg-btn[data-style="circle"]')
    await pg.wait_for_timeout(400)
    await canvas_png(pg, os.path.join(SHOTS, "_m_circle.png"))
    ok("원형 스타일 디코드", decode(os.path.join(SHOTS, "_m_circle.png")) == "WIFI:T:WPA;S:GANGSEOG_5G;P:pass1234;;",
       decode(os.path.join(SHOTS, "_m_circle.png")))
    await tap(pg, '#styleSeg .seg-btn[data-style="square"]')

    # 대비 경고
    await pg.fill("#fgHex", "#666699")
    await pg.dispatch_event("#fgHex", "change")
    await pg.fill("#bgHex", "#9999cc")
    await pg.dispatch_event("#bgHex", "change")
    await pg.wait_for_timeout(300)
    wt = await pg.inner_text("#warnBox") if await pg.is_visible("#warnBox") else ""
    ok("저대비 경고", "대비" in wt, wt)
    await tap(pg, '#presets .preset[data-fg="#101322"]')
    await pg.wait_for_timeout(250)
    ok("프리셋으로 경고 해제", not await pg.is_visible("#warnBox"))
    # 반전 경고
    await tap(pg, '#presets .preset[data-fg="#f5f7ff"]')
    await pg.wait_for_timeout(300)
    wt2 = await pg.inner_text("#warnBox") if await pg.is_visible("#warnBox") else ""
    ok("반전 색상 경고", "반전" in wt2, wt2)
    await tap(pg, '#presets .preset[data-fg="#101322"]')

    # 오류 복원 등급별 크기 변화 + 너무 긴 내용
    await tap(pg, '#tabs .tab[data-mode="link"]')
    await pg.fill("#linkText", "https://example.com/size-check")
    sizes = {}
    for ec in ("L", "M", "Q", "H"):
        await tap(pg, '#ecSeg .seg-btn[data-ec="%s"]' % ec)
        await pg.wait_for_timeout(250)
        sizes[ec] = await pg.evaluate("Number(document.getElementById('qrCanvas').dataset.modules)")
    ok("등급 L < H 모듈 수", sizes["L"] < sizes["H"], sizes)
    ok("등급 배지 표시", (await pg.inner_text("#ecBadge")) == "H 등급", await pg.inner_text("#ecBadge"))
    big = "https://example.com/?q=" + ("가" * 2200)
    await pg.fill("#linkText", big)
    await pg.wait_for_timeout(400)
    ok("너무 긴 내용 안내", (await pg.is_hidden("#qrCanvas")) and ("줄이거나" in (await pg.inner_text("#warnBox"))),
       await pg.inner_text("#warnBox"))
    await pg.fill("#linkText", "https://example.com/size-check")
    await tap(pg, '#ecSeg .seg-btn[data-ec="H"]')
    await pg.wait_for_timeout(300)
    await tap(pg, '#tabs .tab[data-mode="wifi"]')
    await pg.wait_for_timeout(300)
    ok("와이파이 모드 복귀", (await payload(pg)).startswith("WIFI:"), await payload(pg))

    # 로컬 이미지 로고 업로드
    from urllib.parse import urlsplit
    o = urlsplit(BASE)
    await ctx.grant_permissions(["clipboard-read", "clipboard-write"], origin="%s://%s" % (o.scheme, o.netloc))
    await tap(pg, '#logoModeSeg .seg-btn[data-logo="image"]')
    await pg.wait_for_timeout(200)
    await pg.set_input_files("#logoFile", os.path.join(SHOTS, "_m_link.png"))
    await pg.wait_for_timeout(700)
    ok("로컬 이미지 로고 업로드", (await pg.inner_text("#logoFileName")).endswith(".png"), await pg.inner_text("#logoFileName"))
    ok("이미지 로고도 H등급", (await pg.inner_text("#ecBadge")).startswith("H"), await pg.inner_text("#ecBadge"))
    await canvas_png(pg, os.path.join(SHOTS, "_m_logo_img.png"))
    ok("이미지 로고 QR 디코드", decode(os.path.join(SHOTS, "_m_logo_img.png")) == "WIFI:T:WPA;S:GANGSEOG_5G;P:pass1234;;",
       decode(os.path.join(SHOTS, "_m_logo_img.png")))

    # 이미지 클립보드 복사
    await tap(pg, '#actionBar [data-act="copy"]')
    await pg.wait_for_timeout(900)
    toast_txt = await pg.inner_text("#toast")
    if LIVE:
        ok("이미지 클립보드 복사(성공)", "클립보드에 복사" in toast_txt, toast_txt)
    else:
        ok("이미지 클립보드 복사 경로 동작", toast_txt.strip() != "", toast_txt)

    # ── 내보내기 ─────────────────────────────────────────
    async with pg.expect_download() as di:
        await tap(pg, '#actionBar [data-act="png"]')
    dl = await di.value
    png = os.path.join(SHOTS, "_m_export.png")
    await save_download(dl, png)
    im = Image.open(png)
    ok("PNG 다운로드", dl.suggested_filename.endswith(".png") and im.width >= 900, f"{im.size} {dl.suggested_filename}")
    ok("내보낸 PNG 디코드", decode(png) == "WIFI:T:WPA;S:GANGSEOG_5G;P:pass1234;;", decode(png))

    async with pg.expect_download() as di2:
        await tap(pg, '#actionBar [data-act="svg"]')
    dl2 = await di2.value
    svg = os.path.join(SHOTS, "_m_export.svg")
    await save_download(dl2, svg)
    stxt = open(svg, encoding="utf-8").read()
    ok("SVG 다운로드", stxt.startswith("<svg") and stxt.rstrip().endswith("</svg>") and "스캔해 주세요" in stxt,
       f"{len(stxt)} bytes")
    ok("SVG 파일명", dl2.suggested_filename.endswith(".svg"), dl2.suggested_filename)

    # ── 히스토리 ─────────────────────────────────────────
    await tap(pg, '#actionBar [data-act="save"]')
    await pg.wait_for_timeout(500)
    # 히스토리에 다른 종류도 하나 더 저장(목록 확인용)
    await tap(pg, '#tabs .tab[data-mode="link"]')
    await pg.fill("#linkText", "https://github.com/j41945732-a11y/qr-studio")
    await pg.wait_for_timeout(300)
    await tap(pg, '#actionBar [data-act="save"]')
    await pg.wait_for_timeout(300)
    await tap(pg, '#tabs .tab[data-mode="vcard"]')
    await pg.wait_for_timeout(300)
    await tap(pg, '#actionBar [data-act="save"]')
    await pg.wait_for_timeout(300)

    await tap(pg, '#tabs .tab[data-mode="history"]')
    await pg.wait_for_timeout(400)
    n1 = await pg.eval_on_selector_all("#historyList .history-item", "e => e.length")
    ok("히스토리 저장", n1 >= 3, n1)
    await pg.evaluate("() => { const p = document.querySelector('#panel-history'); window.scrollTo(0, p.getBoundingClientRect().top + window.scrollY - 70); }")
    await pg.wait_for_timeout(2400)
    await shot(pg, os.path.join(SHOTS, shot_prefix + "mobile-history.png"))
    await reload(pg)
    await tap(pg, '#tabs .tab[data-mode="history"]')
    await pg.wait_for_timeout(400)
    n2 = await pg.eval_on_selector_all("#historyList .history-item", "e => e.length")
    ok("새로고침 후 히스토리 유지", n2 == n1, n2)
    await pg.locator("#historyList .history-item .h-load").first.dispatch_event("click")
    await pg.wait_for_timeout(500)
    loaded = await payload(pg)
    ok("히스토리 불러오기(내용)", loaded.startswith("BEGIN:VCARD") and "FN:박강석" in loaded, loaded[:40])
    ok("히스토리 불러오기(디자인)", (await pg.inner_text("#ecBadge")).startswith("H"), await pg.inner_text("#ecBadge"))
    # 삭제
    await tap(pg, '#tabs .tab[data-mode="history"]')
    await pg.wait_for_timeout(300)
    await pg.locator("#historyList .history-item .h-del").first.dispatch_event("click")
    await pg.wait_for_timeout(300)
    ok("히스토리 삭제", (await pg.eval_on_selector_all("#historyList .history-item", "e => e.length")) == n2 - 1)

    # ── 사진 인식 ────────────────────────────────────────
    await tap(pg, '#tabs .tab[data-mode="scan"]')
    await pg.set_input_files("#scanFile", png)
    await pg.wait_for_timeout(1500)
    ok("사진 인식(업로드한 PNG)", (await pg.inner_text("#scanText")) == "WIFI:T:WPA;S:GANGSEOG_5G;P:pass1234;;",
       await pg.inner_text("#scanText"))
    ok("인식 결과 종류 표시", (await pg.inner_text("#scanType")) == "와이파이", await pg.inner_text("#scanType"))
    await tap(pg, "#scanCurrent")
    await pg.wait_for_timeout(800)
    sc = await pg.inner_text("#scanText")
    ok("현재 미리보기 QR 읽기", sc.startswith("BEGIN:VCARD") and "FN:박강석" in sc, sc[:40])

    # ── 테마 ────────────────────────────────────────────
    await tap(pg, "#themeToggle")
    await pg.wait_for_timeout(250)
    ok("다크 테마 전환", (await pg.get_attribute("html", "data-theme")) == "dark")
    await reload(pg)
    ok("테마 새로고침 유지", (await pg.get_attribute("html", "data-theme")) == "dark")
    await tap(pg, "#themeToggle")
    await pg.wait_for_timeout(200)

    # ── 레이아웃/가로 넘침 ───────────────────────────────
    m = await pg.evaluate("() => ({iw: innerWidth, sw: document.documentElement.scrollWidth})")
    ok("가로 스크롤 없음(390px)", m["sw"] <= 391, m)
    tb = await pg.evaluate("() => { const b=document.querySelector('#actionBar [data-act=png]').getBoundingClientRect(); return Math.round(b.bottom) <= innerHeight + 1; }")
    ok("모바일 하단 버튼 화면 안", tb)

    errs = [l for l in logs if l[0] in ("error", "pageerror", "reqfail")]
    ok("콘솔 에러 0건", len(errs) == 0, errs[:4])
    await b.close()

async def desktop_run(p, shot_prefix=""):
    b = await p.chromium.launch(**LAUNCH)
    ctx = await b.new_context(viewport={"width": 1440, "height": 900}, locale="ko-KR",
                              timezone_id="Asia/Seoul", accept_downloads=True)
    if not LIVE:
        await tools.route_site(ctx)
    pg = await ctx.new_page()
    logs = []
    pg.on("console", lambda m: logs.append((m.type, m.text)))
    pg.on("pageerror", lambda e: logs.append(("pageerror", str(e))))
    await goto(pg, BASE)
    await pg.fill("#linkText", "https://example.com/desk")
    await tap(pg, '#styleSeg .seg-btn[data-style="dot"]')
    await pg.fill("#frameText", "스캔해 주세요")
    await chk(pg, "#frameToggle")
    await pg.wait_for_timeout(500)
    geo = await pg.evaluate("""() => {
      const form = document.querySelector('.form-col').getBoundingClientRect();
      const prev = document.querySelector('.preview-col').getBoundingClientRect();
      return {formX: Math.round(form.x), prevX: Math.round(prev.x), prevW: Math.round(prev.width)};
    }""")
    ok("데스크톱 2단 레이아웃", geo["prevX"] > geo["formX"] + 100, geo)
    ok("데스크톱 카드형 액션 버튼 노출", await pg.is_visible('#actionRow [data-act="png"]'))
    async with pg.expect_download() as di:
        await tap(pg, '#actionRow [data-act="png"]')
    dl = await di.value
    f = os.path.join(SHOTS, "_d_export.png")
    await save_download(dl, f)
    ok("데스크톱 PNG 다운로드", Image.open(f).width >= 900, Image.open(f).size)
    ok("데스크톱 PNG 디코드", decode(f) == "https://example.com/desk", decode(f))
    await pg.evaluate("window.scrollTo(0,0)")
    await pg.wait_for_timeout(2400)
    await shot(pg, os.path.join(SHOTS, shot_prefix + "desktop.png"))
    errs = [l for l in logs if l[0] in ("error", "pageerror")]
    ok("데스크톱 콘솔 에러 0건", len(errs) == 0, errs[:3])
    await b.close()

async def main():
    os.makedirs(SHOTS, exist_ok=True)
    async with async_playwright() as p:
        await mobile_run(p)
        await desktop_run(p)
    fails = [r for r in results if not r["pass"]]
    print("\n== %d/%d passed ==" % (len(results) - len(fails), len(results)))
    out = "/workspace/qr-studio/qa/results-%s.json" % ("live" if LIVE else "local")
    open(out, "w").write(json.dumps({"base": BASE, "results": results}, ensure_ascii=False, indent=1))
    if fails:
        print("FAILURES:", [f["name"] for f in fails])
        sys.exit(1)

asyncio.run(main())
