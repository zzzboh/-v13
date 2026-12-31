/* 云窗自习 · 移动版扫码签到
   摄像头取景 + BarcodeDetector / jsQR 解码，识别桌面座位二维码后确认签到。
   相册图片识别与手动编号作为无摄像头 / file:// 环境的兜底。 */
(function () {
  'use strict';
  var YC = window.YC = window.YC || {};
  if (YC.initShell) YC.initShell();

  function $(id) { return document.getElementById(id); }
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function tag(s) { return '<span class="m-tag" data-s="' + esc(s) + '">' + esc(s) + '</span>'; }
  function toast(msg, kind) { if (YC.toast) YC.toast(msg, kind); }

  var video = $('m-video'), canvas = $('m-canvas');
  var mask = $('m-view-mask'), tip = $('m-view-tip');
  var actions = $('m-view-actions'), torchBtn = $('m-torch');
  var startBtn = $('m-start'), stopBtn = $('m-stop'), fileInput = $('m-file');
  var resultBox = $('m-result');

  var stream = null, raf = 0, detecting = false, lastCode = '', lastAt = 0, torchOn = false;
  var detector = null;
  var DetectorCtor = window.BarcodeDetector;
  if (DetectorCtor) {
    try { detector = new DetectorCtor({ formats: ['qr_code'] }); } catch (e) { detector = null; }
  }

  function setMask(show, text) {
    if (text) tip.textContent = text;
    mask.hidden = !show;
    actions.hidden = show;
  }
  function showMaskButton(show) { startBtn.hidden = !show; }

  /* ---- 解码：优先原生 BarcodeDetector，其次本地 jsQR ---- */
  function drawFrame(source, w, h, maxSide) {
    var scale = Math.min(1, maxSide / Math.max(w, h));
    canvas.width = Math.max(1, Math.round(w * scale));
    canvas.height = Math.max(1, Math.round(h * scale));
    canvas.getContext('2d', { willReadFrequently: true }).drawImage(source, 0, 0, canvas.width, canvas.height);
  }
  function decodeCanvas() {
    var w = canvas.width, h = canvas.height;
    if (detector) {
      return detector.detect(canvas).then(function (list) {
        return list && list.length ? list[0].rawValue : null;
      }).catch(function () { return null; });
    }
    var data = canvas.getContext('2d', { willReadFrequently: true }).getImageData(0, 0, w, h);
    var qr = window.jsQR ? window.jsQR(data.data, w, h, { inversionAttempts: 'attemptBoth' }) : null;
    return Promise.resolve(qr ? qr.data : null);
  }

  function stopCamera() {
    cancelAnimationFrame(raf); raf = 0; detecting = false;
    if (stream) {
      stream.getTracks().forEach(function (t) { t.stop(); });
      stream = null;
    }
    video.srcObject = null;
    torchOn = false; torchBtn.hidden = true;
    setMask(true, '点击下方按钮开启摄像头');
    showMaskButton(true);
  }

  function tick() {
    if (!stream) return;
    raf = requestAnimationFrame(tick);
    if (detecting || video.readyState < 2) return;
    detecting = true;
    try {
      drawFrame(video, video.videoWidth || 640, video.videoHeight || 480, 640);
      decodeCanvas().then(function (text) {
        detecting = false;
        if (text) {
          var now = Date.now();
          if (text === lastCode && now - lastAt < 3000) return;
          lastCode = text; lastAt = now;
          stopCamera();
          handleCode(text);
        }
      }).catch(function () { detecting = false; });
    } catch (e) { detecting = false; }
  }

  function startCamera() {
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      setMask(true, '当前环境不支持摄像头，请使用相册识别或手动输入编号');
      return;
    }
    setMask(false);
    tip.textContent = '正在开启摄像头…';
    navigator.mediaDevices.getUserMedia({
      video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 }, height: { ideal: 720 } },
      audio: false
    }).then(function (s) {
      stream = s;
      video.srcObject = s;
      return video.play();
    }).then(function () {
      setMask(false);
      var track = stream.getVideoTracks()[0];
      var caps = track && track.getCapabilities ? track.getCapabilities() : null;
      torchBtn.hidden = !(caps && caps.torch);
      raf = requestAnimationFrame(tick);
    }).catch(function (err) {
      stream = null;
      var reason = err && (err.name === 'NotAllowedError' || err.name === 'PermissionDeniedError')
        ? '摄像头权限未开启，请在浏览器设置中允许后重试'
        : '无法调用摄像头（需 HTTPS 或 localhost 环境），请改用相册识别或手动输入编号';
      setMask(true, reason);
      showMaskButton(true);
    });
  }

  function toggleTorch() {
    if (!stream) return;
    var track = stream.getVideoTracks()[0];
    if (!track || !track.applyConstraints) return;
    torchOn = !torchOn;
    track.applyConstraints({ advanced: [{ torch: torchOn }] }).then(function () {
      torchBtn.textContent = torchOn ? '☀' : '☾';
      torchBtn.classList.toggle('is-on', torchOn);
    }).catch(function () { torchOn = false; toast('设备不支持手电筒', 'warning'); });
  }

  function decodeImage(file) {
    if (!file) return;
    if (!window.jsQR && !detector) { toast('当前浏览器不支持图片二维码识别', 'error'); return; }
    var url = URL.createObjectURL(file);
    var img = new Image();
    img.onload = function () {
      try {
        drawFrame(img, img.naturalWidth, img.naturalHeight, 1200);
        decodeCanvas().then(function (text) {
          URL.revokeObjectURL(url);
          if (text) handleCode(text);
          else toast('未识别到二维码，请换一张清晰的二维码图片', 'warning');
        });
      } catch (e) { URL.revokeObjectURL(url); toast('图片解析失败', 'error'); }
    };
    img.onerror = function () { URL.revokeObjectURL(url); toast('图片加载失败', 'error'); };
    img.src = url;
  }

  /* ---- 解析二维码内容：支持座位/分区链接，也兼容纯座位编号 ---- */
  function parseCode(raw) {
    var text = String(raw || '').trim();
    try {
      var u = new URL(text);
      var seat = u.searchParams.get('seat');
      var zone = u.searchParams.get('zone');
      if (seat) return { type: 'seat', id: seat };
      if (zone) return { type: 'zone', id: zone };
      return { type: 'unknown', raw: text };
    } catch (e) {
      if (text.indexOf('?') >= 0 && /[?&](seat|zone)=/.test(text)) {
        var q = new URLSearchParams(text.split('?')[1]);
        if (q.get('seat')) return { type: 'seat', id: q.get('seat') };
        if (q.get('zone')) return { type: 'zone', id: q.get('zone') };
      }
      if (YC.getSeat(text)) return { type: 'seat', id: text };
      return { type: 'unknown', raw: text };
    }
  }
  function findZone(zid) {
    var SV = window.YC_SURVEY || { buildings: [] };
    for (var i = 0; i < SV.buildings.length; i++) {
      var b = SV.buildings[i];
      for (var f = 0; f < (b.floors || []).length; f++) {
        for (var z = 0; z < b.floors[f].zones.length; z++) {
          if (b.floors[f].zones[z].id === zid) return { b: b, floor: b.floors[f], zone: b.floors[f].zones[z] };
        }
      }
    }
    return null;
  }

  function showResult(html) {
    resultBox.innerHTML = '<div class="m-card m-result">' + html + '</div>';
    resultBox.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  }
  function rescanBtn() {
    return '<div class="m-row" style="margin-top:10px"><button class="m-btn m-btn--sm" id="m-rescan">◎ 继续扫码</button>' +
      '<a class="m-btn m-btn--sm" href="seat.html">查看我的座位</a></div>';
  }
  function bindRescan() {
    var b = $('m-rescan');
    if (b) b.addEventListener('click', function () { resultBox.innerHTML = ''; startCamera(); });
  }

  function handleCode(raw) {
    var parsed = parseCode(raw);
    if (parsed.type === 'seat') {
      var s = YC.getSeat(parsed.id);
      if (s) return showSeat(s);
    }
    if (parsed.type === 'zone') {
      var z = findZone(parsed.id);
      if (z) return showZone(z);
    }
    showResult('<div class="m-h">未识别到本系统座位</div>' +
      '<p class="m-sub">扫码内容：' + esc(parsed.raw.slice(0, 120)) + '</p>' +
      '<p class="m-note">请扫描桌面贴纸上的「云窗自习」座位二维码，或使用下方手动输入编号。</p>' + rescanBtn());
    bindRescan();
  }

  function showSeat(s) {
    var sp = YC.getSpace(s.space_code);
    var rec = YC.read(YC.STORE_KEYS.CHECKIN, null);
    var mine = rec && rec.seat_id === s.seat_id;
    var ok = s.status === '空闲' || s.status === '已预约';
    var action = '';
    if (mine) {
      action = '<div class="m-note">你已签到此座位，当前为「' + esc(rec.state === 'away' ? '临时离座' : '使用中') + '」。</div>' +
        '<div class="m-row"><a class="m-btn m-btn--primary" href="seat.html?seat=' + encodeURIComponent(s.seat_id) + '">查看座位操作 →</a></div>';
    } else if (rec) {
      action = '<div class="m-note">你当前正在使用 ' + esc(rec.seat_id) + '，请先结束使用再签到本座。</div>' +
        '<div class="m-row"><a class="m-btn" href="seat.html?seat=' + encodeURIComponent(rec.seat_id) + '">查看正在使用的座位</a></div>';
    } else if (ok) {
      action = '<div class="m-row"><button class="m-btn m-btn--primary" id="m-do-checkin">签到使用</button></div>';
    } else {
      action = '<div class="m-note">该座位当前为「' + esc(s.status) + '」，仅空闲 / 已预约可签到。</div>';
    }
    showResult('<div class="m-h">识别到座位 ' + esc(s.seat_id) + ' ' + tag(s.status) + '</div>' +
      '<p class="m-sub">' + esc((sp ? sp.name : s.space_name) + ' · ' + s.parent_name) + '</p>' +
      '<dl class="m-kv"><dt>位置</dt><dd>' + esc(s.position || '—') + ' · ' + esc(s.row) + ' ' + esc(s.row_index) + '</dd>' +
      '<dt>桌型</dt><dd>' + esc(s.type) + '</dd></dl>' + action + rescanBtn());
    var btn = $('m-do-checkin');
    if (btn) btn.addEventListener('click', function () {
      YC.checkin(s.seat_id);
      toast('签到成功：' + s.seat_id, 'success');
      showResult('<div class="m-h">签到成功 ' + tag('使用中') + '</div>' +
        '<p class="m-sub">' + esc(s.seat_id) + ' · ' + esc((sp ? sp.name : s.space_name) + ' · ' + s.parent_name) + '</p>' +
        '<div class="m-note">座位已转为「使用中」，与桌面版同步。临时离座、结束使用请到「我的座位」操作。</div>' +
        '<div class="m-row"><a class="m-btn m-btn--primary" href="seat.html?seat=' + encodeURIComponent(s.seat_id) + '">查看我的座位 →</a></div>' + rescanBtn());
      bindRescan();
    });
    bindRescan();
  }

  function showZone(z) {
    showResult('<div class="m-h">识别到分区 ' + esc(z.zone.name) + '</div>' +
      '<p class="m-sub">' + esc(z.b.short + ' · ' + z.floor.label) + '</p>' +
      '<p class="m-note">该二维码为分区入口（约 ' + z.zone.est + ' 座），请在分区页选择具体座位后签到。</p>' +
      '<div class="m-row"><a class="m-btn m-btn--primary" href="seat.html?zone=' + encodeURIComponent(z.zone.id) + '">进入分区 →</a></div>' + rescanBtn());
    bindRescan();
  }

  /* ---- 事件绑定 ---- */
  startBtn.addEventListener('click', startCamera);
  stopBtn.addEventListener('click', function () { stopCamera(); resultBox.innerHTML = ''; });
  torchBtn.addEventListener('click', toggleTorch);
  fileInput.addEventListener('change', function () { decodeImage(this.files && this.files[0]); this.value = ''; });

  var manual = $('m-manual'), manualToggle = $('m-manual-toggle'), manualErr = $('m-manual-err');
  manualToggle.addEventListener('click', function () {
    manual.hidden = !manual.hidden;
    manualToggle.textContent = manual.hidden ? '⌨ 手动输入编号' : '⌨ 收起手动输入';
  });
  $('m-manual-go').addEventListener('click', function () {
    var v = $('m-manual-input').value.trim();
    var s = YC.getSeat(v);
    if (!s) { manualErr.textContent = '编号「' + v + '」不存在，请核对（示例 J1-104-R1-01）。'; return; }
    manualErr.textContent = '';
    handleCode(v);
  });
  $('m-manual-input').addEventListener('keydown', function (e) { if (e.key === 'Enter') $('m-manual-go').click(); });

  window.addEventListener('beforeunload', function () {
    if (stream) stream.getTracks().forEach(function (t) { t.stop(); });
  });
})();
