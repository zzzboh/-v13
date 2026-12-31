/* 云窗自习 · 移动版 共享脚本（到座首页 / 我的座位 / 管理者二维码打印）
   复用 ../js/data.js 的本地状态（与桌面版同域共享 localStorage），
   但不加载桌面 core.js，保持移动端轻量外壳。
   v13：整合组员扫码签到外壳（scan.js / 管理者二维码）与小组实地考察数据口径。 */
(function () {
  'use strict';
  var YC = window.YC = window.YC || {};
  YC.STATUS = YC.STATUS || ['空闲', '已预约', '使用中', '临时保留', '暂停使用'];

  /* 站点根动态推导：mobile/ 与 pages/ 的上一级即站点根，部署到任意域名/子路径都自动生效 */
  var SITE = (function () {
    try { return new URL('../', location.href).href; }
    catch (e) { return location.href.split('/').slice(0, -2).join('/') + '/'; }
  })();
  var IS_FILE = location.protocol === 'file:';
  var QR_FILE_TIP = IS_FILE ? '（本地预览，二维码需部署到线上后扫码生效）' : '';
  /* 管理者身份判定：与桌面版共用 localStorage.yc-user，未登录或非管理者一律看不到二维码 */
  function isAdmin() {
    try {
      var u = JSON.parse(localStorage.getItem('yc-user') || 'null');
      return !!(u && u.loggedIn && u.role === 'admin');
    } catch (e) { return false; }
  }
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function param(k) { return new URLSearchParams(location.search).get(k); }
  function el(id) { return document.getElementById(id); }

  /* toast */
  var toastTimer = null;
  function toast(msg, kind) {
    var t = el('m-toast');
    if (!t) { t = document.createElement('div'); t.id = 'm-toast'; t.className = 'm-toast'; document.body.appendChild(t); }
    t.textContent = msg; t.setAttribute('data-k', kind || 'info');
    t.classList.add('is-on');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { t.classList.remove('is-on'); }, 2400);
  }
  YC.toast = YC.toast || toast;
  function tag(s) { return '<span class="m-tag" data-s="' + esc(s) + '">' + esc(s) + '</span>'; }

  /* theme */
  function applyTheme(t) {
    document.documentElement.setAttribute('data-theme', t);
    var b = el('m-theme'); if (b) b.textContent = t === 'dark' ? '☀' : '☾';
  }
  function initTheme() {
    var t = 'light';
    try { t = localStorage.getItem('yc-theme') || 'light'; } catch (e) {}
    applyTheme(t);
    var b = el('m-theme');
    if (b && !b.getAttribute('data-yc-bound')) {
      b.setAttribute('data-yc-bound', '1');
      b.addEventListener('click', function () {
        var cur = document.documentElement.getAttribute('data-theme') === 'dark' ? 'light' : 'dark';
        try { localStorage.setItem('yc-theme', cur); } catch (e) {}
        applyTheme(cur);
      });
    }
  }
  function initTab() {
    var page = (location.pathname.split('/').pop() || 'index.html');
    document.querySelectorAll('.m-tab a[data-tab]').forEach(function (a) {
      if (a.getAttribute('data-tab') === page.replace('.html', '')) a.classList.add('is-on');
    });
  }

  /* survey lookup */
  var SV = window.YC_SURVEY || { buildings: [] };
  function buildings() { return SV.buildings; }
  /* 估算席数可能为区间（如二教3F南1区手写 41–50 待复核），按上下限分别累加 */
  function estNums(est) {
    if (typeof est === 'number') return [est, est];
    var m = String(est).match(/(\d+)\s*[–—-]\s*(\d+)/);
    if (m) return [+m[1], +m[2]];
    var n = parseFloat(est);
    return isNaN(n) ? [0, 0] : [n, n];
  }
  function fmtEst(lo, hi) { return lo === hi ? String(lo) : lo + '–' + hi; }
  /* 真实考察估算席位（分区级），区别于 seats.json 的代表座位 */
  function surveySeats(b) {
    var lo = 0, hi = 0;
    (b.floors || []).forEach(function (f) {
      (f.zones || []).forEach(function (z) {
        var r = estNums(z.est); lo += r[0]; hi += r[1];
      });
    });
    return [lo, hi];
  }
  function realTotalSeats() {
    var lo = 0, hi = 0;
    buildings().forEach(function (b) { var r = surveySeats(b); lo += r[0]; hi += r[1]; });
    return [lo, hi];
  }
  function findZone(zid) {
    for (var i = 0; i < SV.buildings.length; i++) {
      var b = SV.buildings[i];
      for (var f = 0; f < b.floors.length; f++) {
        for (var z = 0; z < b.floors[f].zones.length; z++) {
          if (b.floors[f].zones[z].id === zid) return { b: b, floor: b.floors[f], zone: b.floors[f].zones[z] };
        }
      }
    }
    return null;
  }
  function seatsOfZone(zid) { return YC.getSeats().filter(function (s) { return s.parent_id === zid; }); }
  function freeOf(list) { return list.filter(function (s) { return s.status === '空闲'; }).length; }
  function planFigs(photos) {
    return (photos || []).map(function (p) {
      return '<figure class="m-plan"><img src="' + p.src + '" alt="' + esc(p.cap) + '" loading="lazy">' +
        '<figcaption>' + esc(p.cap) + '</figcaption></figure>';
    }).join('');
  }
  function floorPhotos(f, b) {
    return f.photos || (f.photo ? [{ src: f.photo, cap: b.short + f.label + '建筑平面图 · 实地考察图纸' }] : []);
  }

  /* real QR */
  function qrSVG(text, label) {
    if (typeof window.qrcode !== 'function') return '<div class="m-empty">二维码组件未加载</div>';
    var qr = window.qrcode(0, 'M');
    qr.addData(text); qr.make();
    var n = qr.getModuleCount(), q = 4, dim = n + q * 2, d = '';
    for (var r = 0; r < n; r++) for (var c = 0; c < n; c++) if (qr.isDark(r, c)) d += 'M' + (c + q) + ' ' + (r + q) + 'h1v1h-1z';
    return '<svg viewBox="0 0 ' + dim + ' ' + dim + '" role="img" aria-label="' + esc(label || text) + '" shape-rendering="crispEdges">' +
      '<rect width="' + dim + '" height="' + dim + '" fill="#ffffff"/><path d="' + d + '" fill="#101418"/></svg>';
  }
  function seatURL(id) { return SITE + 'mobile/seat.html?seat=' + encodeURIComponent(id); }
  function zoneURL(zid) { return SITE + 'mobile/seat.html?zone=' + encodeURIComponent(zid); }

  /* download / print */
  function downloadSVG(svgStr, name) {
    var blob = new Blob([svgStr], { type: 'image/svg+xml' });
    var a = document.createElement('a');
    a.href = URL.createObjectURL(blob); a.download = name + '.svg';
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(function () { URL.revokeObjectURL(a.href); }, 1000);
  }
  function downloadPNG(svgStr, name) {
    var img = new Image();
    var blob = new Blob([svgStr], { type: 'image/svg+xml' });
    var url = URL.createObjectURL(blob);
    img.onload = function () {
      var cv = document.createElement('canvas');
      cv.width = 640; cv.height = 640;
      var cx = cv.getContext('2d');
      cx.fillStyle = '#fff'; cx.fillRect(0, 0, 640, 640);
      cx.drawImage(img, 0, 0, 640, 640);
      URL.revokeObjectURL(url);
      cv.toBlob(function (b) {
        var a = document.createElement('a');
        a.href = URL.createObjectURL(b); a.download = name + '.png';
        document.body.appendChild(a); a.click(); a.remove();
        setTimeout(function () { URL.revokeObjectURL(a.href); }, 1000);
      });
    };
    img.src = url;
  }

  /* ============ HOME ============ */
  function renderHome() {
    var box = el('m-buildings'); if (!box) return;
    el('m-stat-bld').textContent = buildings().length;
    var total = realTotalSeats();
    el('m-stat-free').textContent = fmtEst(total[0], total[1]);
    var rec = YC.read(YC.STORE_KEYS.CHECKIN, null);
    el('m-stat-use').textContent = rec ? rec.seat_id : '—';
    box.innerHTML = buildings().map(function (b, bi) {
      var bEst = surveySeats(b);
      return '<div class="m-card m-bld' + (bi === 0 ? ' is-open' : '') + '" data-bld="' + esc(b.code) + '">' +
        '<div class="m-bld-head" data-toggle="' + esc(b.code) + '"><h3>' + esc(b.short) + '</h3>' +
        '<span class="m-chip">' + (bEst[1] ? '约' + fmtEst(bEst[0], bEst[1]) + '席' : '无公共座位') + '</span><span class="m-caret">▸</span></div>' +
        '<p class="m-sub">' + esc(b.summary) + '</p>' +
        '<div class="m-bld-body">' +
        b.floors.map(function (f) {
          return '<div class="m-floor"><div class="m-floor-t">▤ ' + esc(f.label) + ' · ' + esc(f.zoning) + '</div>' +
            f.zones.map(function (z) {
              var zs = seatsOfZone(z.id);
              return '<a class="m-zone" href="seat.html?zone=' + encodeURIComponent(z.id) + '">' +
                '<span class="z-t">' + esc(z.name) + '<span class="z-est">约' + z.est + '座</span></span>' +
                '<span class="z-meta">' + (z.orientation ? esc(z.orientation) + ' · ' : '') + esc(z.desk) + '</span><br>' +
                (zs.length ? '<span class="z-free">空闲 ' + freeOf(zs) + '/' + zs.length + '</span> ' : '') +
                z.fac.slice(0, 3).map(function (x) { return '<span class="m-chip">' + esc(x) + '</span>'; }).join('') +
                '</a>';
            }).join('') +
            (f.zones.length ? '' : '<div class="m-note">' + esc(f.note || '') + '</div>' + planFigs(floorPhotos(f, b))) +
            '</div>';
        }).join('') +
        (b.floors.length ? '' : '<div class="m-note">' + esc(b.note || '') + '</div>' + planFigs(b.photos)) +
        '<div class="m-note">' + esc(b.tip) + '</div>' +
        '</div></div>';
    }).join('') +
    '<div class="m-card"><div class="m-h">其余楼栋</div><p class="m-sub">二教 / 三教 / 新太阳已接入实地考察分区与平面图/座位示意图（见上方列表）；四教 / 文史楼基本无零散自习座位，可前往「北大空间」预约或查「空闲教室」后自行进入自习（见上方列表）；哲学等待组员实地考察后补充。</p>' +
    '<a class="m-btn m-btn--sm" href="../pages/p02-01.html">在桌面版数字地图查看 →</a></div>';
    box.addEventListener('click', function (e) {
      var h = e.target.closest('[data-toggle]');
      if (h) h.closest('.m-bld').classList.toggle('is-open');
    });
  }

  /* ============ SEAT / ZONE ============ */
  function renderPicker(box) {
    /* 仅列有座位明细的楼栋，避免四教 / 文史楼等无零散座位楼栋出现空下拉 */
    var bs = buildings().filter(function (b) {
      return (b.floors || []).some(function (f) {
        return (f.zones || []).some(function (z) { return seatsOfZone(z.id).length > 0; });
      });
    });
    box.innerHTML = '<div class="m-card"><div class="m-h">▧ 我的座位</div>' +
      '<p class="m-sub">扫描桌面二维码可快速识别座位并签到；也可在此手动选择或输入编号到座。座位明细为<b>实地考察代表座位</b>（每分区至多 8 个），状态为前端演示，用于体验签到闭环。</p>' +
      '<div class="m-row" style="margin-bottom:10px"><a class="m-btn m-btn--primary" href="scan.html">◎ 打开扫码签到</a></div>' +
      '<label class="m-label">楼栋</label><select class="m-select" id="pk-b">' + bs.map(function (b) { return '<option value="' + b.code + '">' + esc(b.short) + '</option>'; }).join('') + '</select>' +
      '<label class="m-label">分区</label><select class="m-select" id="pk-z"></select>' +
      '<label class="m-label">座位</label><select class="m-select" id="pk-s"></select>' +
      '<div class="m-row" style="margin-top:10px"><button class="m-btn m-btn--primary" id="pk-go">到座签到 →</button></div>' +
      '<label class="m-label">或手动输入座位编号</label>' +
      '<input class="m-select" id="pk-input" type="text" placeholder="如 J1-104-R1-01 / J9-D09-A" autocomplete="off">' +
      '<div class="m-row"><button class="m-btn" id="pk-manual">手动到座</button></div>' +
      '<p class="m-sub" id="pk-err"></p></div>';
    function zones() {
      var b = bs.filter(function (x) { return x.code === el('pk-b').value; })[0];
      var out = []; (b.floors || []).forEach(function (f) { (f.zones || []).forEach(function (z) { out.push(z); }); });
      return out;
    }
    function fillZ() { el('pk-z').innerHTML = zones().map(function (z) { return '<option value="' + z.id + '">' + esc(z.name) + '</option>'; }).join(''); fillS(); }
    function fillS() {
      var zs = seatsOfZone(el('pk-z').value);
      el('pk-s').innerHTML = zs.map(function (s) { return '<option value="' + s.seat_id + '">' + esc(s.seat_id + ' · ' + s.status) + '</option>'; }).join('');
    }
    fillZ();
    el('pk-b').addEventListener('change', fillZ);
    el('pk-z').addEventListener('change', fillS);
    el('pk-go').addEventListener('click', function () { location.href = 'seat.html?seat=' + encodeURIComponent(el('pk-s').value); });
    el('pk-manual').addEventListener('click', function () {
      var v = el('pk-input').value.trim();
      var s = YC.getSeat(v);
      if (!s) { el('pk-err').textContent = '编号「' + v + '」不存在，请核对（示例 J1-104-R1-01）。'; return; }
      location.href = 'seat.html?seat=' + encodeURIComponent(v);
    });
  }
  function checkinRec() { return YC.read(YC.STORE_KEYS.CHECKIN, null); }
  function renderSeat() {
    var seatId = param('seat'), zoneId = param('zone');
    var box = el('m-seat-body'); if (!box) return;
    if (!seatId && !zoneId) return renderPicker(box);
    if (zoneId && !seatId) return renderZone(zoneId, box);
    var s = seatId ? YC.getSeat(seatId) : null;
    if (!s) {
      box.innerHTML = '<div class="m-card"><div class="m-empty">未找到座位「' + esc(seatId || '') + '」。<br>请核对编号或从首页选择分区。</div>' +
        '<a class="m-btn m-btn--block" href="index.html">返回到座首页</a></div>';
      return;
    }
    var z = findZone(s.parent_id);
    var sp = YC.getSpace(s.space_code);
    var rec = checkinRec();
    var mine = rec && rec.seat_id === s.seat_id;
    var h = '<a class="m-back" href="seat.html?zone=' + encodeURIComponent(s.parent_id) + '">← 返回分区</a>' +
      '<div class="m-card"><div class="m-h">' + esc(s.seat_id) + ' ' + tag(s.status) + '</div>' +
      '<p class="m-sub">' + esc((sp ? sp.name : s.space_name) + ' · ' + s.parent_name) + '</p>' +
      '<dl class="m-kv"><dt>位置</dt><dd>' + esc(s.position || '—') + ' · ' + esc(s.row) + ' ' + esc(s.row_index) + '</dd>' +
      '<dt>桌型</dt><dd>' + esc(s.type) + '</dd>' +
      '<dt>开放时段</dt><dd>' + esc(sp ? sp.hours : '—') + '</dd></dl>' +
      '<div>' + (s.facilities || '').split('/').filter(Boolean).map(function (f) { return '<span class="m-chip">' + esc(f) + '</span>'; }).join('') + '</div>' +
      (z ? '<div class="m-note">实地：' + esc(z.zone.note) + '（' + (z.zone.orientation ? esc(z.zone.orientation) + ' · ' : '') + '约' + z.zone.est + '座）</div>' : '') +
      '</div>';
    /* actions */
    h += '<div class="m-card"><div class="m-sec-t">使用操作</div><div class="m-row" id="m-actions"></div>' +
      '<p class="m-sub" id="m-use-note"></p>' +
      '<div class="m-row" style="margin-top:8px"><a class="m-btn m-btn--sm" href="scan.html">◎ 扫码签到其他座位</a></div></div>';
    box.innerHTML = h;
    paintActions(s, mine, rec);
  }
  function paintActions(s, mine, rec) {
    var box = el('m-actions'), note = el('m-use-note');
    if (!box) return;
    var btns = '';
    if (!rec) {
      var ok = s.status === '空闲' || s.status === '已预约';
      btns = '<button class="m-btn m-btn--primary" data-act="checkin"' + (ok ? '' : ' disabled') + '>签到使用</button>';
      note.textContent = ok ? '签到后座位转为「使用中」，与桌面版同步。' : '该座位当前为「' + s.status + '」，仅空闲 / 已预约可签到。';
    } else if (mine && rec.state === 'away') {
      btns = '<button class="m-btn m-btn--primary" data-act="return">返回确认</button>' +
        '<button class="m-btn" data-act="end">结束使用</button>';
      note.textContent = '临时离座保留中，返回后请点击「返回确认」。';
    } else if (mine) {
      btns = '<button class="m-btn" data-act="leave">临时离座</button>' +
        '<button class="m-btn m-btn--primary" data-act="end">结束使用</button>';
      note.textContent = '使用中。临时离座保留 60 分钟（期末周 30 分钟）。';
    } else {
      btns = '<a class="m-btn" href="seat.html?seat=' + encodeURIComponent(rec.seat_id) + '">查看正在使用的 ' + esc(rec.seat_id) + '</a>';
      note.textContent = '你当前正在使用另一座位，先结束它再签到本座。';
    }
    box.innerHTML = btns;
    box.onclick = function (e) {
      var b = e.target.closest('[data-act]'); if (!b) return;
      var act = b.getAttribute('data-act');
      if (act === 'checkin') { YC.checkin(s.seat_id); toast('签到成功：' + s.seat_id, 'success'); }
      if (act === 'leave') { YC.temporaryLeave(60); toast('已临时离座，保留 60 分钟', 'warning'); }
      if (act === 'return') { YC.returnConfirm(); toast('已返回，恢复使用中', 'success'); }
      if (act === 'end') { YC.endUse(); toast('已结束使用，座位释放为空闲', 'success'); }
      renderSeat();
    };
  }
  function renderZone(zid, box) {
    var z = findZone(zid);
    if (!z) { box.innerHTML = '<div class="m-card"><div class="m-empty">未找到分区。</div><a class="m-btn m-btn--block" href="index.html">返回首页</a></div>'; return; }
    var zs = seatsOfZone(zid);
    var h = '<a class="m-back" href="index.html">← 到座首页</a>' +
      '<div class="m-card"><div class="m-h">' + esc(z.zone.name) + '</div>' +
      '<p class="m-sub">' + esc(z.b.short + ' · ' + z.floor.label) + (z.zone.orientation ? ' · ' + esc(z.zone.orientation) : '') + '</p>' +
      '<dl class="m-kv"><dt>估算席数</dt><dd>约' + z.zone.est + '座</dd><dt>桌型</dt><dd>' + esc(z.zone.desk) + '</dd>' +
      '<dt>分区方式</dt><dd>' + esc(z.floor.zoning) + '</dd><dt>开放时段</dt><dd>' + esc(z.floor.hours) + '</dd></dl>' +
      '<div>' + z.zone.fac.map(function (f) { return '<span class="m-chip">' + esc(f) + '</span>'; }).join('') + '</div>' +
      '<div class="m-note">实地考察估算：约 ' + z.zone.est + ' 座。' + esc(z.zone.note) + '</div>' +
      planFigs(floorPhotos(z.floor, z.b)) +
      '<div class="m-row" style="margin-top:12px"><a class="m-btn m-btn--primary" href="scan.html">◎ 扫码签到</a></div>' +
      (zs.length ? '<details class="m-demo"><summary>▸ 座位明细（' + zs.length + ' 个实地考察代表座位 · 状态为演示 · 点击到座）</summary>' +
        '<p class="m-sub">以下座位为实地考察抽取的代表座位（每分区至多 8 个），分区总席数以估算为准；状态为前端演示，用于体验「扫码 → 签到 → 临时离座 → 结束」流程。</p>' +
        '<div class="m-seats">' + zs.map(function (s) {
          return '<a class="m-seat" data-s="' + esc(s.status) + '" href="seat.html?seat=' + encodeURIComponent(s.seat_id) + '">' +
            esc(s.seat_id.split('-').pop()) + '<small>' + esc(s.status) + '</small></a>';
        }).join('') + '</div>' +
        '<div class="m-legend">' + YC.STATUS.map(function (st) {
          return '<span><i style="background:var(--' + ({ '空闲': 'free', '已预约': 'booked', '使用中': 'using', '临时保留': 'hold', '暂停使用': 'stop' })[st] + ')"></i>' + st + '</span>';
        }).join('') + '</div></details>' : '') +
      '</div>';
    box.innerHTML = h;
  }

  /* ============ QR WALL ============ */
  var qB = '', qF = '', qZ = '', qS = '', qMode = 'seat';
  function renderQR() {
    var box = el('m-qr-body'); if (!box) return;
    if (!isAdmin()) {
      box.innerHTML = '<div class="m-card"><div class="m-h">管理者专用</div>' +
        '<p class="m-sub">座位二维码仅对管理者开放生成与打印，用户端不展示二维码。请到座位现场扫描贴在桌面的二维码签到。</p>' +
        '<div class="m-row"><a class="m-btn m-btn--primary" href="scan.html">◎ 扫码签到</a>' +
        '<a class="m-btn" href="index.html">返回首页</a></div>' +
        '<p class="m-note">若你是管理者，请先在桌面版「个人中心 → 账号与系统 → 身份切换」切换为管理者身份后重新打开本页。</p>' +
        '<a class="m-back" href="../pages/p05-01.html">前往桌面版身份切换 →</a></div>';
      return;
    }
    /* 仅列有楼层分区的楼栋；四教 / 文史楼无零散座位，不参与二维码生成 */
    var bs = buildings().filter(function (b) { return (b.floors || []).length > 0; });
    var pSeat = param('seat') ? YC.getSeat(param('seat')) : null;
    var pZone = param('zone') ? findZone(param('zone')) : null;
    qB = (pZone ? pZone.b.code : (pSeat ? pSeat.space_code : '')) || bs[0].code;
    if (!bs.some(function (b) { return b.code === qB; })) qB = bs[0].code;
    var b = bs.filter(function (x) { return x.code === qB; })[0];
    var anchor = pZone || (pSeat ? findZone(pSeat.parent_id) : null);
    qF = String(anchor ? anchor.floor.floor : b.floors[0].floor);
    qZ = anchor ? anchor.zone.id : b.floors[0].zones[0].id;
    qS = pSeat ? pSeat.seat_id : '';
    box.innerHTML =
      '<div class="m-card m-no-print"><div class="m-h">管理者专用 · 二维码生成与打印</div>' +
      '<p class="m-sub">本页供管理者生成、下载并打印桌面二维码，用户端无需展示二维码。' + QR_FILE_TIP + '四教 / 文史楼无零散自习座位，不参与二维码生成。</p>' +
      '<label class="m-label">楼栋</label><select class="m-select" id="q-b">' + bs.map(function (x) { return '<option value="' + x.code + '"' + (x.code === qB ? ' selected' : '') + '>' + esc(x.short) + '</option>'; }).join('') + '</select>' +
      '<label class="m-label">楼层</label><select class="m-select" id="q-f"></select>' +
      '<label class="m-label">分区</label><select class="m-select" id="q-z"></select>' +
      '<label class="m-label">粒度</label><select class="m-select" id="q-mode"><option value="seat">单座位</option><option value="zone">整分区入口</option></select>' +
      '<div id="q-seatwrap"><label class="m-label">座位</label><select class="m-select" id="q-s"></select></div>' +
      '</div>' +
      '<div class="m-card"><div class="m-qrbox" id="q-big"></div><div class="m-qr-id" id="q-id"></div>' +
      '<div class="m-qr-cap" id="q-url"></div>' +
      '<div class="m-row m-no-print" style="margin-top:10px">' +
      '<button class="m-btn m-btn--sm" id="q-svg">下载 SVG</button>' +
      '<button class="m-btn m-btn--sm" id="q-png">下载 PNG</button>' +
      '<button class="m-btn m-btn--sm" id="q-print">打印</button></div></div>' +
      '<div class="m-card"><div class="m-sec-t" id="q-wall-t">' + esc(b.short) + ' · 分区二维码墙（可整页打印张贴）</div>' +
      '<div class="m-qrwall" id="q-wall"></div></div>';
    fillFloors(); fillZones(); fillSeats(); paintBig(); paintWall();
    el('q-b').addEventListener('change', function () { qB = this.value; var bb = bs.filter(function (x) { return x.code === qB; })[0]; qF = String(bb.floors[0].floor); qZ = bb.floors[0].zones[0].id; qS = ''; fillFloors(); fillZones(); fillSeats(); paintBig(); paintWall(); });
    el('q-f').addEventListener('change', function () { qF = this.value; var f = curB().floors.filter(function (x) { return String(x.floor) === qF; })[0]; qZ = f.zones[0].id; qS = ''; fillZones(); fillSeats(); paintBig(); });
    el('q-z').addEventListener('change', function () { qZ = this.value; qS = ''; fillSeats(); paintBig(); });
    el('q-mode').addEventListener('change', function () { qMode = this.value; el('q-seatwrap').style.display = qMode === 'seat' ? '' : 'none'; paintBig(); });
    el('q-s').addEventListener('change', function () { qS = this.value; paintBig(); });
    el('q-svg').addEventListener('click', function () { downloadSVG(bigSVG(), 'yc-qr-' + bigLabel()); toast('SVG 已下载', 'success'); });
    el('q-png').addEventListener('click', function () { downloadPNG(bigSVG(), 'yc-qr-' + bigLabel()); toast('PNG 已下载', 'success'); });
    el('q-print').addEventListener('click', function () { window.print(); });
  }
  function curB() { return buildings().filter(function (x) { return x.code === qB; })[0] || buildings()[0]; }
  function curF() {
    var fs = (curB().floors || []);
    return fs.filter(function (x) { return String(x.floor) === qF; })[0] || fs[0] || { zones: [] };
  }
  /* 无分区楼层（如二教5层无教室外自习座位）不生成二维码 */
  function fillFloors() { el('q-f').innerHTML = curB().floors.filter(function (f) { return f.zones.length; }).map(function (f) { return '<option value="' + f.floor + '"' + (String(f.floor) === qF ? ' selected' : '') + '>' + esc(f.label) + '</option>'; }).join(''); }
  function fillZones() { el('q-z').innerHTML = curF().zones.map(function (z) { return '<option value="' + z.id + '"' + (z.id === qZ ? ' selected' : '') + '>' + esc(z.name) + '</option>'; }).join(''); }
  function fillSeats() {
    var zs = seatsOfZone(qZ);
    if (!zs.some(function (s) { return s.seat_id === qS; })) qS = zs[0] ? zs[0].seat_id : '';
    el('q-s').innerHTML = zs.map(function (s) { return '<option value="' + s.seat_id + '"' + (s.seat_id === qS ? ' selected' : '') + '>' + esc(s.seat_id + ' · ' + s.status) + '</option>'; }).join('');
  }
  function bigURL() { return qMode === 'zone' ? zoneURL(qZ) : seatURL(qS); }
  function bigLabel() { return qMode === 'zone' ? qZ : qS; }
  function bigSVG() { return qrSVG(bigURL(), bigLabel()); }
  function paintBig() {
    el('q-big').innerHTML = bigSVG();
    el('q-id').textContent = bigLabel();
    el('q-url').textContent = bigURL();
  }
  function paintWall() {
    var b = curB();
    var t = el('q-wall-t'); if (t) t.textContent = b.short + ' · 分区二维码墙（可整页打印张贴）';
    var zones = [];
    b.floors.forEach(function (f) { f.zones.forEach(function (z) { zones.push(z); }); });
    el('q-wall').innerHTML = zones.map(function (z) {
      return '<div><div class="m-qrbox">' + qrSVG(zoneURL(z.id), z.name) + '</div>' +
        '<div class="m-qr-id">' + esc(z.name) + '</div><div class="m-qr-cap">' + esc(b.short) + ' · 约' + z.est + '座</div></div>';
    }).join('');
  }

  YC.initShell = function () { initTheme(); initTab(); };
  function boot() {
    var page = (location.pathname.split('/').pop() || 'index.html');
    if (page === 'scan.html') return;   /* 扫码页由 js/scan.js 通过 YC.initShell() 初始化 */
    initTheme(); initTab();
    if (page === 'index.html') renderHome();
    else if (page === 'seat.html') renderSeat();
    else if (page === 'qr.html') renderQR();
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();
})();