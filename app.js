/* 만능 QR 스튜디오 — QR STUDIO
   모든 처리는 브라우저 안에서만. 외부 API/CDN 없음. */
(function () {
  'use strict';

  // QR 인코더: UTF-8 바이트 모드 (한글 지원)
  if (window.qrcode) qrcode.stringToBytes = qrcode.stringToBytesFuncs['UTF-8'];

  var $ = function (s, r) { return (r || document).querySelector(s); };
  var $$ = function (s, r) { return Array.prototype.slice.call((r || document).querySelectorAll(s)); };

  var EC_HELP = { L: 'L · 7%', M: 'M · 15%', Q: 'Q · 25%', H: 'H · 30%' };
  var TITLES = {
    link: '링크 QR', wifi: '와이파이 QR', vcard: '명함 QR',
    tel: '전화 QR', sms: '문자 QR', email: '이메일 QR',
    account: '계좌 QR', memo: '메모 QR'
  };
  var HIST_KEY = 'qrs.history.v1';
  var THEME_KEY = 'qrs.theme.v1';

  var state = {
    mode: 'link',
    contactKind: 'tel',
    bankKind: 'account',
    design: {
      fg: '#101322', bg: '#ffffff', ec: 'M', style: 'square',
      logoMode: 'none', logoEmoji: '😀', logoImg: null,
      frame: false, frameText: '스캔해 주세요'
    }
  };

  var lastQr = null;
  var logoImgEl = null;
  var toastTimer = null;

  var el = {
    canvas: $('#qrCanvas'),
    empty: $('#previewEmpty'),
    warn: $('#warnBox'),
    payload: $('#payloadText'),
    title: $('#previewTitle'),
    ecBadge: $('#ecBadge'),
    toast: $('#toast')
  };

  /* ─────────── helpers ─────────── */
  function toast(msg) {
    el.toast.textContent = msg;
    el.toast.classList.add('is-on');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { el.toast.classList.remove('is-on'); }, 2100);
  }

  function escWifi(v) { return String(v == null ? '' : v).replace(/([\\;,:"])/g, '\\$1'); }
  function escXml(v) {
    return String(v == null ? '' : v)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&apos;');
  }
  function parseHex(h) {
    h = String(h || '').trim().replace(/^#/, '');
    if (h.length === 3) h = h[0] + h[0] + h[1] + h[1] + h[2] + h[2];
    if (!/^[0-9a-fA-F]{6}$/.test(h)) return null;
    return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)];
  }
  function relLum(rgb) {
    var c = rgb.map(function (v) {
      v /= 255;
      return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
    });
    return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
  }
  function contrastRatio(a, b) {
    var ca = parseHex(a), cb = parseHex(b);
    if (!ca || !cb) return 21;
    var la = relLum(ca), lb = relLum(cb);
    var hi = Math.max(la, lb), lo = Math.min(la, lb);
    return (hi + 0.05) / (lo + 0.05);
  }
  function looksLikeUrl(t) {
    if (/\s/.test(t)) return false;
    if (/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(t)) return false; // 이미 스킴이 있음
    return /^[\w-]+(\.[\w-]+)+(\/[^\s]*)?$|^localhost(:\d+)?(\/.*)?$/.test(t);
  }
  function digitsOnly(t) {
    var s = String(t || '').trim();
    var plus = s.charAt(0) === '+';
    var d = s.replace(/[^\d]/g, '');
    return (plus ? '+' : '') + d;
  }
  function roundRect(ctx, x, y, w, h, r) {
    r = Math.min(r, w / 2, h / 2);
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.lineTo(x + w - r, y);
    ctx.arcTo(x + w, y, x + w, y + r, r);
    ctx.lineTo(x + w, y + h - r);
    ctx.arcTo(x + w, y + h, x + w - r, y + h, r);
    ctx.lineTo(x + r, y + h);
    ctx.arcTo(x, y + h, x, y + h - r, r);
    ctx.lineTo(x, y + r);
    ctx.arcTo(x, y, x + r, y, r);
    ctx.closePath();
  }

  /* ─────────── form <-> state ─────────── */
  function snapshotForm() {
    return {
      link: $('#linkText').value,
      linkHttps: $('#linkHttps').checked,
      wifiSsid: $('#wifiSsid').value,
      wifiPass: $('#wifiPass').value,
      wifiEnc: $('#wifiEnc').value,
      wifiHidden: $('#wifiHidden').checked,
      vcName: $('#vcName').value,
      vcTel: $('#vcTel').value,
      vcEmail: $('#vcEmail').value,
      vcOrg: $('#vcOrg').value,
      contactKind: state.contactKind,
      contactValue: $('#contactValue').value,
      contactMsg: $('#contactMsg').value,
      bankKind: state.bankKind,
      bankName: $('#bankName').value,
      bankAccount: $('#bankAccount').value,
      bankHolder: $('#bankHolder').value,
      bankMemo: $('#bankMemo').value
    };
  }

  function applyForm(f) {
    if (!f) return;
    var setVal = function (id, v) { var n = $('#' + id); if (n && v != null) n.value = v; };
    var setChk = function (id, v) { var n = $('#' + id); if (n && typeof v === 'boolean') n.checked = v; };
    setVal('linkText', f.link); setChk('linkHttps', f.linkHttps);
    setVal('wifiSsid', f.wifiSsid); setVal('wifiPass', f.wifiPass);
    setVal('wifiEnc', f.wifiEnc); setChk('wifiHidden', f.wifiHidden);
    setVal('vcName', f.vcName); setVal('vcTel', f.vcTel); setVal('vcEmail', f.vcEmail); setVal('vcOrg', f.vcOrg);
    setVal('contactValue', f.contactValue); setVal('contactMsg', f.contactMsg);
    setVal('bankName', f.bankName); setVal('bankAccount', f.bankAccount);
    setVal('bankHolder', f.bankHolder); setVal('bankMemo', f.bankMemo);
    if (f.contactKind) setContactKind(f.contactKind, false);
    if (f.bankKind) setBankKind(f.bankKind, false);
  }

  /* ─────────── payload builders ─────────── */
  function buildPayload() {
    var m = state.mode;

    if (m === 'link') {
      var t = $('#linkText').value.trim();
      if (!t) return { ok: false, hint: '링크나 문구를 입력하면\n여기에 QR이 나타납니다' };
      if ($('#linkHttps').checked && looksLikeUrl(t)) t = 'https://' + t;
      return { ok: true, text: t, title: TITLES.link };
    }

    if (m === 'wifi') {
      var ssid = $('#wifiSsid').value.trim();
      var pass = $('#wifiPass').value;
      var enc = $('#wifiEnc').value;
      if (!ssid) return { ok: false, hint: '와이파이 이름(SSID)을\n입력해 주세요' };
      var s = 'WIFI:T:' + (enc === 'nopass' ? 'nopass' : enc) + ';S:' + escWifi(ssid) + ';';
      if (enc !== 'nopass') s += 'P:' + escWifi(pass) + ';';
      if ($('#wifiHidden').checked) s += 'H:true;';
      s += ';';
      return { ok: true, text: s, title: TITLES.wifi };
    }

    if (m === 'vcard') {
      var name = $('#vcName').value.trim();
      var tel = $('#vcTel').value.trim();
      var mail = $('#vcEmail').value.trim();
      var org = $('#vcOrg').value.trim();
      if (!name && !tel && !mail) return { ok: false, hint: '이름이나 전화번호를\n입력해 주세요' };
      var v = ['BEGIN:VCARD', 'VERSION:3.0', 'N:' + name + ';;;', 'FN:' + name];
      if (org) v.push('ORG:' + org);
      if (tel) v.push('TEL;TYPE=CELL:' + digitsOnly(tel));
      if (mail) v.push('EMAIL:' + mail);
      if (org) v.push('NOTE:' + org);
      v.push('END:VCARD');
      return { ok: true, text: v.join('\r\n'), title: TITLES.vcard };
    }

    if (m === 'contact') {
      var val = $('#contactValue').value.trim();
      var msg = $('#contactMsg').value.trim();
      if (!val) return { ok: false, hint: (state.contactKind === 'email' ? '이메일 주소를' : '받는 번호를') + '\n입력해 주세요' };
      if (state.contactKind === 'tel') {
        return { ok: true, text: 'tel:' + digitsOnly(val), title: TITLES.tel };
      }
      if (state.contactKind === 'sms') {
        return { ok: true, text: 'SMSTO:' + digitsOnly(val) + ':' + msg, title: TITLES.sms };
      }
      var q = [];
      if (msg) q.push('body=' + encodeURIComponent(msg));
      return { ok: true, text: 'mailto:' + val + (q.length ? '?' + q.join('&') : ''), title: TITLES.email };
    }

    if (m === 'bank') {
      if (state.bankKind === 'memo') {
        var memo = $('#bankMemo').value.trim();
        if (!memo) return { ok: false, hint: '메모 내용을\n입력해 주세요' };
        return { ok: true, text: memo, title: TITLES.memo };
      }
      var bank = $('#bankName').value.trim();
      var acct = $('#bankAccount').value.trim();
      var holder = $('#bankHolder').value.trim();
      if (!acct) return { ok: false, hint: '계좌번호를\n입력해 주세요' };
      var out = [bank, acct].filter(Boolean).join(' ');
      if (holder) out += ' 예금주:' + holder;
      return { ok: true, text: out, title: TITLES.account };
    }

    return { ok: false, hint: '내용을 입력해 주세요' };
  }

  /* ─────────── rendering ─────────── */
  function makeQr(text, ec) {
    var qr = qrcode(0, ec);
    qr.addData(text);
    qr.make();
    return qr;
  }

  function isEyeModule(r, c, n) {
    return (r < 7 && c < 7) || (r < 7 && c >= n - 7) || (r >= n - 7 && c < 7);
  }

  function drawModule(ctx, x, y, cell, style, color) {
    if (style === 'circle') {
      ctx.beginPath();
      ctx.arc(x + cell / 2, y + cell / 2, cell * 0.5, 0, Math.PI * 2);
      ctx.fillStyle = color;
      ctx.fill();
    } else if (style === 'dot') {
      roundRect(ctx, x, y, cell, cell, cell * 0.3);
      ctx.fillStyle = color;
      ctx.fill();
    } else {
      ctx.fillStyle = color;
      ctx.fillRect(x, y, cell, cell);
    }
  }

  function drawLogo(ctx, ox, oy, qrPx, d) {
    var size = Math.round(qrPx * 0.24);
    var cx = ox + qrPx / 2, cy = oy + qrPx / 2;
    var x = cx - size / 2, y = cy - size / 2;
    ctx.save();
    roundRect(ctx, x, y, size, size, size * 0.2);
    ctx.fillStyle = d.bg;
    ctx.fill();
    if (d.logoMode === 'emoji') {
      ctx.fillStyle = d.fg;
      ctx.font = Math.round(size * 0.62) + 'px "Apple Color Emoji","Segoe UI Emoji","Noto Color Emoji",system-ui,sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(d.logoEmoji || '😀', cx, cy + size * 0.04);
    } else if (d.logoMode === 'image' && logoImgEl && logoImgEl.complete) {
      var pad = size * 0.1;
      var iw = logoImgEl.naturalWidth || logoImgEl.width;
      var ih = logoImgEl.naturalHeight || logoImgEl.height;
      if (iw && ih) {
        var s = Math.min((size - 2 * pad) / iw, (size - 2 * pad) / ih);
        var w = iw * s, h = ih * s;
        roundRect(ctx, x + pad, y + pad, size - 2 * pad, size - 2 * pad, size * 0.12);
        ctx.clip();
        ctx.drawImage(logoImgEl, cx - w / 2, cy - h / 2, w, h);
      }
    }
    ctx.restore();
  }

  function drawQr(canvas, qr, d, targetWidth) {
    var n = qr.getModuleCount();
    var margin = 4;
    var cell = Math.max(2, Math.round((targetWidth || 300) / (n + margin * 2)));
    var qrPx = (n + margin * 2) * cell;
    var labelOn = !!(d.frame && String(d.frameText || '').trim());
    var labelH = labelOn ? Math.max(Math.round(qrPx * 0.085), cell * 3) : 0;
    var W = qrPx, H = qrPx + labelH;

    canvas.width = W;
    canvas.height = H;
    var ctx = canvas.getContext('2d');
    ctx.clearRect(0, 0, W, H);
    ctx.fillStyle = d.bg;
    ctx.fillRect(0, 0, W, H);

    var ox = margin * cell, oy = margin * cell;
    for (var r = 0; r < n; r++) {
      for (var c = 0; c < n; c++) {
        if (!qr.isDark(r, c)) continue;
        // 인식률을 위해 세 모서리 눈(finder)은 항상 사각으로 그립니다.
        var st = (d.style !== 'square' && isEyeModule(r, c, n)) ? 'square' : d.style;
        drawModule(ctx, ox + c * cell, oy + r * cell, cell, st, d.fg);
      }
    }

    if (d.logoMode !== 'none') drawLogo(ctx, ox, oy, n * cell, d);

    if (labelOn) {
      ctx.fillStyle = d.fg;
      ctx.font = '700 ' + Math.round(labelH * 0.46) + 'px -apple-system,"Apple SD Gothic Neo","Noto Sans KR",system-ui,sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(String(d.frameText).trim(), W / 2, qrPx + labelH / 2);
    }
    return { W: W, H: H, qrPx: qrPx, labelH: labelH };
  }

  function renderPreview() {
    if (!lastQr) return;
    var wrap = el.canvas.parentElement;
    var avail = (wrap ? wrap.clientWidth : 300) - 26;
    var cssW = Math.max(180, Math.min(avail, 300));
    var dpr = Math.min(window.devicePixelRatio || 1, 3);
    var dims = drawQr(el.canvas, lastQr, state.design, Math.round(cssW * dpr));
    var s = cssW / dims.W;
    el.canvas.style.width = Math.round(dims.W * s) + 'px';
    el.canvas.style.height = Math.round(dims.H * s) + 'px';
  }

  function buildSvg(qr, d) {
    var n = qr.getModuleCount();
    var margin = 4, cell = 10;
    var qrPx = (n + margin * 2) * cell;
    var labelOn = !!(d.frame && String(d.frameText || '').trim());
    var labelH = labelOn ? Math.max(Math.round(qrPx * 0.085), 30) : 0;
    var W = qrPx, H = qrPx + labelH;
    var ox = margin * cell, oy = margin * cell;
    var out = [];
    out.push('<svg xmlns="http://www.w3.org/2000/svg" width="' + W + '" height="' + H + '" viewBox="0 0 ' + W + ' ' + H + '" role="img" aria-label="QR 코드">');
    out.push('<rect width="' + W + '" height="' + H + '" fill="' + d.bg + '"/>');
    out.push('<g fill="' + d.fg + '">');

    if (d.style === 'square') {
      var path = [];
      for (var r = 0; r < n; r++) {
        for (var c = 0; c < n; c++) {
          if (!qr.isDark(r, c)) continue;
          path.push('M' + (ox + c * cell) + ' ' + (oy + r * cell) + 'h' + cell + 'v' + cell + 'h-' + cell + 'z');
        }
      }
      out.push('<path d="' + path.join('') + '"/>');
    } else {
      // 눈(finder)은 사각, 나머지는 선택한 모양
      var sq = [];
      for (var r1 = 0; r1 < n; r1++) {
        for (var c1 = 0; c1 < n; c1++) {
          if (!qr.isDark(r1, c1) || !isEyeModule(r1, c1, n)) continue;
          sq.push('M' + (ox + c1 * cell) + ' ' + (oy + r1 * cell) + 'h' + cell + 'v' + cell + 'h-' + cell + 'z');
        }
      }
      if (sq.length) out.push('<path d="' + sq.join('') + '"/>');
      var rnd = [];
      for (var r2 = 0; r2 < n; r2++) {
        for (var c2 = 0; c2 < n; c2++) {
          if (!qr.isDark(r2, c2) || isEyeModule(r2, c2, n)) continue;
          if (d.style === 'dot') {
            rnd.push('<rect x="' + (ox + c2 * cell) + '" y="' + (oy + r2 * cell) + '" width="' + cell +
              '" height="' + cell + '" rx="' + (cell * 0.3).toFixed(2) + '"/>');
          } else {
            rnd.push('<circle cx="' + (ox + c2 * cell + cell / 2) + '" cy="' + (oy + r2 * cell + cell / 2) +
              '" r="' + (cell * 0.5).toFixed(2) + '"/>');
          }
        }
      }
      out.push(rnd.join(''));
    }
    out.push('</g>');

    if (d.logoMode !== 'none') {
      var size = Math.round(n * cell * 0.24);
      var cx = ox + (n * cell) / 2, cy = oy + (n * cell) / 2;
      var lx = cx - size / 2, ly = cy - size / 2;
      out.push('<rect x="' + lx + '" y="' + ly + '" width="' + size + '" height="' + size +
        '" rx="' + Math.round(size * 0.2) + '" fill="' + d.bg + '"/>');
      if (d.logoMode === 'emoji') {
        out.push('<text x="' + cx + '" y="' + (cy + size * 0.04) + '" text-anchor="middle" dominant-baseline="central"' +
          ' font-size="' + Math.round(size * 0.62) + '" font-family="Apple Color Emoji,Segoe UI Emoji,Noto Color Emoji,sans-serif">' +
          escXml(d.logoEmoji || '😀') + '</text>');
      } else if (d.logoMode === 'image' && d.logoImg) {
        var pad = Math.round(size * 0.1);
        out.push('<image x="' + (lx + pad) + '" y="' + (ly + pad) + '" width="' + (size - 2 * pad) +
          '" height="' + (size - 2 * pad) + '" preserveAspectRatio="xMidYMid meet" href="' + escXml(d.logoImg) + '"/>');
      }
    }

    if (labelOn) {
      out.push('<text x="' + W / 2 + '" y="' + (qrPx + labelH / 2) + '" text-anchor="middle" dominant-baseline="central"' +
        ' font-size="' + Math.round(labelH * 0.46) + '" font-weight="700" fill="' + d.fg +
        '" font-family="-apple-system,Apple SD Gothic Neo,Noto Sans KR,system-ui,sans-serif">' +
        escXml(String(d.frameText).trim()) + '</text>');
    }
    out.push('</svg>');
    return out.join('');
  }

  /* ─────────── update pipeline ─────────── */
  function setActionsEnabled(on) {
    $$('[data-act]').forEach(function (b) { b.disabled = !on; });
  }

  function update() {
    // 히스토리·사진 인식 탭에서는 마지막 QR 미리보기를 그대로 둡니다.
    if ((state.mode === 'history' || state.mode === 'scan') && lastQr) {
      el.title.textContent = '내 QR 미리보기';
      el.ecBadge.textContent = state.design.ec + ' 등급';
      return;
    }
    var p = buildPayload();
    el.title.textContent = p.title || (state.mode === 'contact' ? '연락 QR' : 'QR 미리보기');
    el.ecBadge.textContent = state.design.ec + ' 등급';

    // warnings
    var warns = [];
    var ratio = contrastRatio(state.design.fg, state.design.bg);
    var lf = parseHex(state.design.fg), lb = parseHex(state.design.bg);
    if (lf && lb && relLum(lf) > relLum(lb)) {
      warns.push('전경이 배경보다 밝은 반전 색상입니다. 일부 카메라·앱은 이런 QR을 읽지 못합니다.');
    }
    if (ratio < 3) {
      warns.push('색 대비가 낮습니다(대비 ' + ratio.toFixed(1) + ':1). 인식이 안 될 수 있으니 더 진한 색을 쓰세요.');
    }
    if (state.design.logoMode !== 'none' && state.design.ec !== 'H') {
      warns.push('가운데 로고를 넣으면 H 등급이 안전합니다.');
    }

    if (!p.ok) {
      lastQr = null;
      el.canvas.hidden = true;
      el.empty.hidden = false;
      el.empty.innerHTML = String(p.hint || '내용을 입력해 주세요').split('\n').join('<br>');
      el.payload.textContent = '';
      el.warn.hidden = warns.length === 0;
      el.warn.textContent = warns.join(' ');
      setActionsEnabled(false);
      return;
    }

    var qr;
    try {
      qr = makeQr(p.text, state.design.ec);
    } catch (e) {
      lastQr = null;
      el.canvas.hidden = true;
      el.empty.hidden = false;
      el.empty.innerHTML = '내용이 너무 길어<br>하나의 QR에 담을 수 없습니다';
      el.payload.textContent = '';
      el.warn.hidden = false;
      el.warn.textContent = '입력한 내용을 줄이거나 오류 복원 등급을 낮춰 보세요. (현재 ' + state.design.ec + ' 등급)';
      setActionsEnabled(false);
      return;
    }

    lastQr = qr;
    el.empty.hidden = true;
    el.canvas.hidden = false;
    el.canvas.dataset.modules = String(qr.getModuleCount());
    el.canvas.dataset.ec = state.design.ec;
    renderPreview();
    el.payload.textContent = p.text;
    el.warn.hidden = warns.length === 0;
    el.warn.textContent = warns.join(' ');
    setActionsEnabled(true);
  }

  /* ─────────── exports ─────────── */
  function fileName(ext) {
    var t = (buildPayload().title || 'QR').replace(/\s+/g, '-').replace('QR', 'QR');
    var d = new Date();
    var stamp = d.getFullYear() + ('0' + (d.getMonth() + 1)).slice(-2) + ('0' + d.getDate()).slice(-2) +
      '-' + ('0' + d.getHours()).slice(-2) + ('0' + d.getMinutes()).slice(-2);
    return 'qr-studio-' + stamp + '.' + ext;
  }

  function downloadBlob(blob, name) {
    var url = URL.createObjectURL(blob);
    var a = document.createElement('a');
    a.href = url;
    a.download = name;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(function () { URL.revokeObjectURL(url); }, 3000);
  }

  function exportPng(cb) {
    if (!lastQr) return;
    var n = lastQr.getModuleCount();
    var target = 1024;
    var c = document.createElement('canvas');
    drawQr(c, lastQr, state.design, target);
    c.toBlob(function (blob) {
      downloadBlob(blob, fileName('png'));
      toast('PNG로 저장했습니다');
      if (cb) cb();
    }, 'image/png');
  }

  function exportSvg() {
    if (!lastQr) return;
    var svg = buildSvg(lastQr, state.design);
    downloadBlob(new Blob([svg], { type: 'image/svg+xml;charset=utf-8' }), fileName('svg'));
    toast('SVG로 저장했습니다');
  }

  function copyImage() {
    if (!lastQr) return;
    var c = document.createElement('canvas');
    drawQr(c, lastQr, state.design, 600);
    if (!navigator.clipboard || !window.ClipboardItem) {
      toast('이 브라우저는 이미지 복사를 지원하지 않습니다');
      return;
    }
    c.toBlob(function (blob) {
      navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]).then(function () {
        toast('이미지를 클립보드에 복사했습니다');
        saveHistory(true);
      }).catch(function () {
        toast('복사 권한이 없습니다. PNG 저장을 이용해 주세요');
      });
    }, 'image/png');
  }

  /* ─────────── history ─────────── */
  function loadHistory() {
    try {
      var raw = localStorage.getItem(HIST_KEY);
      var arr = raw ? JSON.parse(raw) : [];
      return Array.isArray(arr) ? arr : [];
    } catch (e) { return []; }
  }
  function storeHistory(list) {
    try {
      localStorage.setItem(HIST_KEY, JSON.stringify(list));
    } catch (e) {
      // 용량 초과: 오래된 항목부터 버리고 재시도
      try { localStorage.setItem(HIST_KEY, JSON.stringify(list.slice(0, 6))); } catch (e2) {}
    }
  }

  function thumbDataUrl() {
    try {
      var c = document.createElement('canvas');
      c.width = 92;
      c.height = Math.max(92, Math.round(92 * el.canvas.height / el.canvas.width));
      var ctx = c.getContext('2d');
      ctx.fillStyle = state.design.bg;
      ctx.fillRect(0, 0, c.width, c.height);
      ctx.drawImage(el.canvas, 0, 0, c.width, c.height);
      return c.toDataURL('image/jpeg', 0.72);
    } catch (e) { return ''; }
  }

  function saveHistory(silent) {
    var p = buildPayload();
    if (!p.ok) { if (!silent) toast('먼저 내용을 입력해 주세요'); return; }
    var d = state.design;
    var list = loadHistory();
    list = list.filter(function (e) {
      return !(e.payload === p.text && e.mode === state.mode && e.design.fg === d.fg &&
        e.design.bg === d.bg && e.design.style === d.style && e.design.ec === d.ec &&
        e.design.logoMode === d.logoMode);
    });
    list.unshift({
      id: 'h' + Date.now().toString(36),
      ts: Date.now(),
      mode: state.mode,
      title: p.title,
      payload: p.text,
      form: snapshotForm(),
      design: JSON.parse(JSON.stringify(d)),
      thumb: thumbDataUrl()
    });
    storeHistory(list.slice(0, 24));
    renderHistory();
    if (!silent) toast('히스토리에 저장했습니다');
  }

  function timeAgo(ts) {
    var diff = Math.floor((Date.now() - ts) / 1000);
    if (diff < 60) return '방금';
    if (diff < 3600) return Math.floor(diff / 60) + '분 전';
    if (diff < 86400) return Math.floor(diff / 3600) + '시간 전';
    var d = new Date(ts);
    return (d.getMonth() + 1) + '월 ' + d.getDate() + '일';
  }

  function renderHistory() {
    var list = loadHistory();
    var box = $('#historyList');
    box.innerHTML = '';
    if (!list.length) {
      var p = document.createElement('p');
      p.className = 'history-empty';
      p.textContent = '아직 저장한 QR이 없습니다. 미리보기 아래 「히스토리 저장」을 눌러 보세요.';
      box.appendChild(p);
      return;
    }
    list.forEach(function (e) {
      var row = document.createElement('div');
      row.className = 'history-item';
      row.setAttribute('data-id', e.id);

      var img = document.createElement('img');
      img.className = 'history-thumb';
      img.alt = '';
      if (e.thumb) img.src = e.thumb;
      row.appendChild(img);

      var meta = document.createElement('div');
      meta.className = 'history-meta';
      var strong = document.createElement('strong');
      strong.textContent = e.title + ' · ' + String(e.payload).slice(0, 40);
      var small = document.createElement('small');
      small.textContent = timeAgo(e.ts) + ' · ' + e.design.ec + ' · ' + e.design.style;
      meta.appendChild(strong);
      meta.appendChild(small);
      row.appendChild(meta);

      var load = document.createElement('button');
      load.type = 'button';
      load.className = 'h-load';
      load.textContent = '불러오기';
      load.setAttribute('data-load', e.id);
      row.appendChild(load);

      var del = document.createElement('button');
      del.type = 'button';
      del.className = 'h-del';
      del.textContent = '✕';
      del.setAttribute('aria-label', '삭제');
      del.setAttribute('data-del', e.id);
      row.appendChild(del);

      box.appendChild(row);
    });
  }

  function loadEntry(id) {
    var e = loadHistory().filter(function (x) { return x.id === id; })[0];
    if (!e) return;
    state.design = Object.assign({}, state.design, e.design);
    applyDesignToUi();
    applyForm(e.form);
    switchMode(e.mode);
    update();
    toast('불러왔습니다');
  }

  /* ─────────── decoder ─────────── */
  function loadImageEl(src) {
    return new Promise(function (res, rej) {
      var img = new Image();
      img.onload = function () { res(img); };
      img.onerror = rej;
      img.src = src;
    });
  }

  function decodeCanvas(cv) {
    var scales = [1, 2, 3];
    for (var i = 0; i < scales.length; i++) {
      var s = scales[i];
      var w = Math.round(cv.width * s), h = Math.round(cv.height * s);
      if (w * h > 5000000) break;
      var c = document.createElement('canvas');
      c.width = w;
      c.height = h;
      var cx = c.getContext('2d');
      cx.imageSmoothingEnabled = s === 1;
      cx.drawImage(cv, 0, 0, w, h);
      var img = cx.getImageData(0, 0, w, h);
      var r = null;
      try {
        r = jsQR(img.data, w, h, { inversionAttempts: 'attemptBoth' });
      } catch (e) { r = null; }
      if (r && r.data) return r;
    }
    return null;
  }

  function showScan(res) {
    var box = $('#scanResult');
    if (!res) {
      box.hidden = false;
      $('#scanType').textContent = '인식 실패';
      $('#scanText').textContent = 'QR을 찾지 못했습니다. QR 부분이 크고 선명하게 나온 사진으로 다시 시도해 주세요.';
      return;
    }
    var t = res.data;
    var type = '텍스트';
    if (/^WIFI:/i.test(t)) type = '와이파이';
    else if (/^BEGIN:VCARD/i.test(t)) type = '명함 (vCard)';
    else if (/^tel:/i.test(t)) type = '전화';
    else if (/^(SMSTO|sms):/i.test(t)) type = '문자';
    else if (/^mailto:/i.test(t)) type = '이메일';
    else if (/^https?:\/\//i.test(t)) type = '링크';
    box.hidden = false;
    $('#scanType').textContent = type;
    $('#scanText').textContent = t;
  }

  function decodeFile(file) {
    if (!file) return;
    loadImageEl(URL.createObjectURL(file)).then(function (img) {
      var maxSide = 1280;
      var sc = Math.min(1, maxSide / Math.max(img.width, img.height));
      var cv = $('#scanCanvas');
      cv.width = Math.max(1, Math.round(img.width * sc));
      cv.height = Math.max(1, Math.round(img.height * sc));
      var ctx = cv.getContext('2d');
      ctx.clearRect(0, 0, cv.width, cv.height);
      ctx.drawImage(img, 0, 0, cv.width, cv.height);
      showScan(decodeCanvas(cv));
    }).catch(function () {
      showScan(null);
    });
  }

  /* ─────────── design UI sync ─────────── */
  function applyDesignToUi() {
    var d = state.design;
    $('#fgColor').value = d.fg;
    $('#fgHex').value = d.fg;
    $('#bgColor').value = d.bg;
    $('#bgHex').value = d.bg;
    $$('#presets .preset').forEach(function (b) {
      b.classList.toggle('is-active', b.getAttribute('data-fg') === d.fg && b.getAttribute('data-bg') === d.bg);
    });
    $$('#styleSeg .seg-btn').forEach(function (b) { b.classList.toggle('is-active', b.getAttribute('data-style') === d.style); });
    $$('#ecSeg .seg-btn').forEach(function (b) { b.classList.toggle('is-active', b.getAttribute('data-ec') === d.ec); });
    $$('#logoModeSeg .seg-btn').forEach(function (b) { b.classList.toggle('is-active', b.getAttribute('data-logo') === d.logoMode); });
    $('#ecHelp').textContent = EC_HELP[d.ec];
    $('#logoEmojiBlock').hidden = d.logoMode !== 'emoji';
    $('#logoImageBlock').hidden = d.logoMode !== 'image';
    if (d.logoEmoji) $('#logoEmoji').value = d.logoEmoji;
    $('#frameToggle').checked = !!d.frame;
    $('#frameTextField').hidden = !d.frame;
    if (d.frameText != null) $('#frameText').value = d.frameText;
  }

  function setContactKind(kind, sync) {
    state.contactKind = kind;
    $$('#contactKind .seg-btn').forEach(function (b) { b.classList.toggle('is-active', b.getAttribute('data-contact') === kind); });
    var isEmail = kind === 'email';
    $('#contactValueLabel').textContent = isEmail ? '받는 이메일' : '받는 번호';
    $('#contactValue').placeholder = isEmail ? '예: me@example.com' : '예: 010-1234-5678';
    $('#contactMsgField').hidden = kind === 'tel';
    $('#contactMsg').placeholder = kind === 'sms' ? '예: 단체방 초대 링크 보내드릴게요' : '예: 문의드립니다';
    if (sync !== false) update();
  }

  function setBankKind(kind, sync) {
    state.bankKind = kind;
    $$('#bankKind .seg-btn').forEach(function (b) { b.classList.toggle('is-active', b.getAttribute('data-bank') === kind); });
    $('#bankAccountBlock').hidden = kind !== 'account';
    $('#bankMemoBlock').hidden = kind !== 'memo';
    if (sync !== false) update();
  }

  function defaultFrameText(mode) {
    return {
      link: '스캔해 주세요', wifi: '와이파이 연결', vcard: '명함 교환',
      tel: '전화 걸기', sms: '문자 보내기', email: '메일 보내기',
      account: '계좌 안내', memo: '메모'
    }[mode] || '스캔해 주세요';
  }

  function switchMode(mode) {
    state.mode = mode;
    $$('#tabs .tab').forEach(function (b) {
      var on = b.getAttribute('data-mode') === mode;
      b.classList.toggle('is-active', on);
      b.setAttribute('aria-selected', on ? 'true' : 'false');
    });
    ['link', 'wifi', 'vcard', 'contact', 'bank', 'scan', 'history'].forEach(function (m) {
      var p = $('#panel-' + m);
      var on = m === mode;
      p.classList.toggle('is-active', on);
      p.hidden = !on;
    });
    if (mode === 'history') renderHistory();
    update();
  }

  /* ─────────── theme ─────────── */
  function setTheme(t) {
    document.documentElement.setAttribute('data-theme', t);
    $('#themeIcon').textContent = t === 'dark' ? '☀️' : '🌙';
    $('#themeToggle').setAttribute('aria-label', t === 'dark' ? '라이트 모드로 바꾸기' : '다크 모드로 바꾸기');
    try { localStorage.setItem(THEME_KEY, t); } catch (e) {}
  }

  /* ─────────── events ─────────── */
  function init() {
    var storedTheme = null;
    try { storedTheme = localStorage.getItem(THEME_KEY); } catch (e) {}
    var prefersDark = window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches;
    setTheme(storedTheme || (prefersDark ? 'dark' : 'light'));

    $('#themeToggle').addEventListener('click', function () {
      setTheme(document.documentElement.getAttribute('data-theme') === 'dark' ? 'light' : 'dark');
      setTimeout(renderPreview, 60);
    });

    var rzTimer;
    window.addEventListener('resize', function () {
      clearTimeout(rzTimer);
      rzTimer = setTimeout(renderPreview, 160);
    });

    $$('#tabs .tab').forEach(function (b) {
      b.addEventListener('click', function () { switchMode(b.getAttribute('data-mode')); });
    });

    // form inputs
    $('.form-col').addEventListener('input', function (ev) {
      if (ev.target && ev.target.id === 'fgHex') return;
      update();
    });
    $('.form-col').addEventListener('change', function (ev) {
      if (ev.target && ev.target.id === 'logoFile') return;
      update();
    });

    $$('[data-link-sample]').forEach(function (b) {
      b.addEventListener('click', function () {
        $('#linkText').value = b.getAttribute('data-link-sample');
        update();
      });
    });

    $$('#contactKind .seg-btn').forEach(function (b) {
      b.addEventListener('click', function () { setContactKind(b.getAttribute('data-contact')); });
    });
    $$('#bankKind .seg-btn').forEach(function (b) {
      b.addEventListener('click', function () { setBankKind(b.getAttribute('data-bank')); });
    });

    // design: presets
    $$('#presets .preset').forEach(function (b) {
      b.addEventListener('click', function () {
        state.design.fg = b.getAttribute('data-fg');
        state.design.bg = b.getAttribute('data-bg');
        applyDesignToUi();
        update();
      });
    });

    $('#fgColor').addEventListener('input', function () {
      state.design.fg = $('#fgColor').value;
      $('#fgHex').value = state.design.fg;
      applyDesignToUi();
      update();
    });
    $('#bgColor').addEventListener('input', function () {
      state.design.bg = $('#bgColor').value;
      $('#bgHex').value = state.design.bg;
      applyDesignToUi();
      update();
    });
    $('#fgHex').addEventListener('change', function () {
      var v = parseHex($('#fgHex').value);
      if (v) { state.design.fg = '#' + $('#fgHex').value.trim().replace(/^#/, '').toLowerCase(); }
      applyDesignToUi(); update();
    });
    $('#bgHex').addEventListener('change', function () {
      var v = parseHex($('#bgHex').value);
      if (v) { state.design.bg = '#' + $('#bgHex').value.trim().replace(/^#/, '').toLowerCase(); }
      applyDesignToUi(); update();
    });

    $$('#styleSeg .seg-btn').forEach(function (b) {
      b.addEventListener('click', function () {
        state.design.style = b.getAttribute('data-style');
        applyDesignToUi(); update();
      });
    });

    $$('#ecSeg .seg-btn').forEach(function (b) {
      b.addEventListener('click', function () {
        state.design.ec = b.getAttribute('data-ec');
        applyDesignToUi(); update();
      });
    });

    $$('#logoModeSeg .seg-btn').forEach(function (b) {
      b.addEventListener('click', function () {
        var mode = b.getAttribute('data-logo');
        state.design.logoMode = mode;
        if (mode !== 'none' && state.design.ec !== 'H') {
          state.design.ec = 'H';
          toast('로고를 넣으면 인식률을 위해 H 등급으로 올립니다');
        }
        applyDesignToUi(); update();
      });
    });

    $('#logoEmoji').addEventListener('input', function () {
      state.design.logoEmoji = $('#logoEmoji').value || '😀';
      update();
    });
    $$('#emojiRow button').forEach(function (b) {
      b.addEventListener('click', function () {
        state.design.logoEmoji = b.getAttribute('data-emoji');
        $('#logoEmoji').value = state.design.logoEmoji;
        update();
      });
    });

    $('#logoFile').addEventListener('change', function (ev) {
      var f = ev.target.files && ev.target.files[0];
      if (!f) return;
      $('#logoFileName').textContent = f.name;
      var reader = new FileReader();
      reader.onload = function () {
        loadImageEl(reader.result).then(function (img) {
          // 저장·SVG 용량을 위해 256px로 축소해 보관
          var maxSide = 256;
          var sc = Math.min(1, maxSide / Math.max(img.width, img.height));
          var c = document.createElement('canvas');
          c.width = Math.max(1, Math.round(img.width * sc));
          c.height = Math.max(1, Math.round(img.height * sc));
          c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
          var dataUrl = c.toDataURL('image/png');
          state.design.logoImg = dataUrl;
          state.design.logoMode = 'image';
          if (state.design.ec !== 'H') state.design.ec = 'H';
          logoImgEl = new Image();
          logoImgEl.onload = function () { applyDesignToUi(); update(); };
          logoImgEl.src = dataUrl;
        });
      };
      reader.readAsDataURL(f);
    });

    $('#frameToggle').addEventListener('change', function () {
      state.design.frame = $('#frameToggle').checked;
      if (state.design.frame && !String($('#frameText').value).trim()) {
        state.design.frameText = defaultFrameText(state.mode);
      }
      applyDesignToUi();
      update();
    });
    $('#frameText').addEventListener('input', function () {
      state.design.frameText = $('#frameText').value;
      update();
    });

    // actions (both desktop row and mobile bar)
    document.addEventListener('click', function (ev) {
      var b = ev.target.closest ? ev.target.closest('[data-act]') : null;
      if (!b || b.disabled) return;
      var act = b.getAttribute('data-act');
      if (act === 'png') { saveHistory(true); exportPng(); }
      else if (act === 'svg') { saveHistory(true); exportSvg(); }
      else if (act === 'copy') { copyImage(); }
      else if (act === 'save') { saveHistory(false); }
    });

    $('#copyPayload').addEventListener('click', function () {
      var t = el.payload.textContent;
      if (!t) return;
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(t).then(function () { toast('내용을 복사했습니다'); })
          .catch(function () { toast('복사하지 못했습니다'); });
      } else { toast('복사할 수 없는 브라우저입니다'); }
    });

    // history
    $('#historyList').addEventListener('click', function (ev) {
      var t = ev.target;
      var loadId = t.getAttribute && t.getAttribute('data-load');
      var delId = t.getAttribute && t.getAttribute('data-del');
      if (loadId) loadEntry(loadId);
      if (delId) {
        storeHistory(loadHistory().filter(function (e) { return e.id !== delId; }));
        renderHistory();
        toast('삭제했습니다');
      }
    });
    $('#historyClear').addEventListener('click', function () {
      storeHistory([]);
      renderHistory();
      toast('히스토리를 비웠습니다');
    });

    // scan
    $('#scanFile').addEventListener('change', function (ev) {
      decodeFile(ev.target.files && ev.target.files[0]);
    });
    $('#scanCurrent').addEventListener('click', function () {
      if (!lastQr) { toast('먼저 QR을 만들어 주세요'); return; }
      var n = lastQr.getModuleCount();
      var c = document.createElement('canvas');
      drawQr(c, lastQr, state.design, Math.max(900, (n + 8) * 12));
      showScan(decodeCanvas(c));
    });
    $('#scanCopy').addEventListener('click', function () {
      var t = $('#scanText').textContent;
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(t).then(function () { toast('복사했습니다'); })
          .catch(function () { toast('복사하지 못했습니다'); });
      }
    });
    $('#scanToEditor').addEventListener('click', function () {
      var t = $('#scanText').textContent;
      if (!t) return;
      switchMode('link');
      $('#linkText').value = t;
      $('#linkHttps').checked = false;
      update();
      window.scrollTo({ top: 0, behavior: 'smooth' });
    });

    setContactKind('tel', false);
    setBankKind('account', false);
    applyDesignToUi();
    renderHistory();
    update();
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
