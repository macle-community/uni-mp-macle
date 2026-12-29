/* global Component, ma, setTimeout, clearTimeout */
var PARKED_STYLE = 'transform:translate3d(-9999px,-9999px,0);opacity:0';
var EPHEMERAL = { burst: 1, floatUp: 1, fadeOut: 1 };
var DEFAULT_DURS = {
  pop: 280, pulse: 360, shake: 340, recoil: 240, floatUp: 700,
  burst: 480, flip: 420, arcTo: 420, bounce: 460, spring: 380,
  spin: 520, fadeIn: 240, fadeOut: 240, slideTo: 260
};

function makeEmptySlot(id) {
  return {
    id: id, style: PARKED_STYLE, innerStyle: '', imgSrc: '', imgCls: '',
    spriteStyle: '', spriteCls: '', text: '', textStyle: '', slideCls: '', animCls: '', alt: false
  };
}

function clampPool(size) {
  var n = Math.floor(Number(size) || 32);
  return Math.max(0, Math.min(128, n));
}

function buildPool(size) {
  var n = clampPool(size);
  var out = [];
  for (var i = 0; i < n; i++) out.push(makeEmptySlot(i));
  return out;
}

function buildOrbitCls(mode, orbitLayer) {
  if (mode !== 'orbit') return 'ms-orbit-hit ms-hidden';
  return orbitLayer === 'back' ? 'ms-orbit-hit ms-orbit-back' : 'ms-orbit-hit';
}

function countActive(pool) {
  var active = 0;
  for (var i = 0; i < pool.length; i++) {
    if (pool[i] && pool[i].style !== PARKED_STYLE) active++;
  }
  return active;
}

function toViewNode(cur, node) {
  return {
    id: node.id,
    style: node.style !== undefined ? node.style : cur.style,
    innerStyle: node.innerStyle !== undefined ? node.innerStyle : cur.innerStyle,
    imgSrc: node.src !== undefined ? node.src : cur.imgSrc,
    imgCls: node.imgCls !== undefined ? node.imgCls : cur.imgCls,
    spriteStyle: node.spriteStyle !== undefined ? node.spriteStyle : cur.spriteStyle,
    spriteCls: node.spriteCls !== undefined ? node.spriteCls : cur.spriteCls,
    text: node.text !== undefined ? node.text : cur.text,
    textStyle: node.textStyle !== undefined ? node.textStyle : cur.textStyle,
    slideCls: node.slideCls !== undefined ? node.slideCls : cur.slideCls,
    animCls: node.animCls !== undefined ? node.animCls : cur.animCls,
    alt: cur.alt
  };
}

function patchPoolViews(current, nodes, clearedIds) {
  var patch = current.slice();
  if (Array.isArray(clearedIds)) {
    for (var c = 0; c < clearedIds.length; c++) {
      var cid = clearedIds[c];
      if (cid >= 0 && cid < patch.length) patch[cid] = makeEmptySlot(cid);
    }
  }
  if (Array.isArray(nodes)) {
    for (var i = 0; i < nodes.length; i++) {
      var node = nodes[i];
      if (node && node.id >= 0 && node.id < patch.length) {
        patch[node.id] = toViewNode(patch[node.id], node);
      }
    }
  }
  return patch;
}

function buildAnimVars(anim) {
  var parts = [];
  if (typeof anim.durationMs === 'number') parts.push('--ms-dur:' + Math.round(anim.durationMs) + 'ms');
  if (typeof anim.dx === 'number') parts.push('--ms-dx:' + Math.round(anim.dx) + 'px');
  if (typeof anim.dy === 'number') parts.push('--ms-dy:' + Math.round(anim.dy) + 'px');
  if (typeof anim.scale === 'number') parts.push('--ms-sc:' + anim.scale);
  if (typeof anim.rotateDeg === 'number') parts.push('--ms-rot:' + anim.rotateDeg + 'deg');
  return parts.join(';');
}

function delayBucket(delayMs) {
  if (!delayMs || delayMs <= 0) return '';
  var idx = Math.min(23, Math.floor(delayMs / 35));
  return 'ms-d' + idx;
}

function applyAnim(cur, anim) {
  var vars = buildAnimVars(anim);
  var dCls = delayBucket(anim.delayMs);
  if (anim.preset === 'slideTo') {
    var outerBase = (cur.style || '').split(';--ms-')[0];
    return Object.assign({}, cur, {
      slideCls: dCls ? 'ms-slide ' + dCls : 'ms-slide',
      style: vars ? outerBase + ';' + vars : outerBase,
      animCls: ''
    });
  }
  var nextAlt = !cur.alt;
  var name = nextAlt ? 'ms-anim-' + anim.preset + '-b' : 'ms-anim-' + anim.preset;
  var innerBase = (cur.innerStyle || '').split(';--ms-')[0];
  var innerStyle = innerBase;
  if (vars) innerStyle = innerBase ? innerBase + ';' + vars : vars;
  return Object.assign({}, cur, {
    alt: nextAlt,
    slideCls: '',
    animCls: dCls ? name + ' ' + dCls : name,
    innerStyle: innerStyle
  });
}

function formatDebug(pool, count, lastBatch) {
  return countActive(pool) + '/' + count + ' nodes · last=' + lastBatch;
}

function hitTestGrid(x, y, rect, rows, cols) {
  if (!rect || rect.width <= 0 || rect.height <= 0 || rows <= 0 || cols <= 0) return null;
  var col = Math.floor(((x - rect.left) / rect.width) * cols);
  var row = Math.floor(((y - rect.top) / rect.height) * rows);
  if (row < 0 || row >= rows || col < 0 || col >= cols) return null;
  return { row: row, col: col };
}

function handleGesture(comp, payload) {
  if (payload.type === 'end') {
    comp._lastRow = -1;
    comp._lastCol = -1;
    comp.triggerEvent('gesture', { type: 'end', x: -1, y: -1, row: -1, col: -1, changedCell: false });
    return;
  }
  if (payload.type === 'orbit' && typeof payload.rx === 'number' && typeof payload.ry === 'number') {
    comp.setData({ camStyle: 'transform:rotateX(' + payload.rx + 'deg) rotateY(' + payload.ry + 'deg)' });
    comp.triggerEvent('gesture', payload);
    return;
  }
  var hasGrid = comp.data.rows > 0 && comp.data.cols > 0;
  var cell = hasGrid ? hitTestGrid(payload.x, payload.y, comp._rootRect, comp.data.rows, comp.data.cols) : null;
  var row = cell ? cell.row : -1;
  var col = cell ? cell.col : -1;
  var changedCell = row !== comp._lastRow || col !== comp._lastCol;
  if (payload.type === 'move' && comp.data.cellOnlyMove && hasGrid && !changedCell) return;
  if (payload.type === 'start' || changedCell) {
    comp._lastRow = row;
    comp._lastCol = col;
  }
  comp.triggerEvent('gesture', { type: payload.type, x: payload.x, y: payload.y, row: row, col: col, changedCell: changedCell });
}

Component({
  wxsCallMethods: ['onSceneEvent'],
  properties: {
    poolSize: { type: Number, value: 64 },
    rows: { type: Number, value: 0 },
    cols: { type: Number, value: 0 },
    showCursor: { type: Boolean, value: true },
    showTrail: { type: Boolean, value: false },
    cellOnlyMove: { type: Boolean, value: true },
    mode: { type: String, value: 'drag' },
    orbitLayer: { type: String, value: 'front' },
    perspective: { type: Number, value: 950 },
    debug: { type: Boolean, value: false },
    svgSrc: { type: String, value: '' }
  },
  data: {
    denseCls: '',
    rootStyle: '',
    camStyle: '',
    camShakeCls: '',
    flashCls: '',
    flashStyle: '',
    waveCls: '',
    waveStyle: '',
    orbitCls: 'ms-orbit-hit ms-hidden',
    debugText: '0/64 nodes · last=0',
    poolViews: buildPool(64)
  },
  attached: function () {
    this._camAlt = false;
    this._flashAlt = false;
    this._waveAlt = false;
    this._fxTimer = null;
    this._pending = {};
    this._rootRect = null;
    this._lastRow = -1;
    this._lastCol = -1;
    this._lastBatch = 0;
    var count = clampPool(this.data.poolSize);
    this.setData({
      denseCls: count >= 64 ? 'ms-dense' : '',
      rootStyle: this.data.mode === 'orbit' ? 'perspective:' + this.data.perspective + 'px' : '',
      orbitCls: buildOrbitCls(this.data.mode, this.data.orbitLayer),
      poolViews: buildPool(count),
      debugText: '0/' + count + ' nodes · last=0'
    });
    this.remeasure();
  },
  detached: function () {
    if (this._fxTimer !== null) {
      clearTimeout(this._fxTimer);
      this._fxTimer = null;
    }
    this._pending = {};
  },
  methods: {
    remeasure: function (after) {
      try {
        var q = ma.createSelectorQuery();
        if (q && typeof q.in === 'function') q = q.in(this);
        q.select('#ms-root').boundingClientRect(function (rect) {
          if (rect && rect.width > 0 && rect.height > 0) this._rootRect = rect;
          if (typeof after === 'function') after();
        }.bind(this)).exec();
      } catch {
        // Ignore when createSelectorQuery is unavailable in non-mini-program environments.
        if (typeof after === 'function') after();
      }
    },
    onSceneEvent: function (payload) {
      if (!payload) return;
      var needsRect = (payload.type === 'start' || payload.type === 'tap') && this.data.rows > 0 && this.data.cols > 0 && !this._rootRect;
      if (needsRect) {
        this.remeasure(function () { handleGesture(this, payload); }.bind(this));
        return;
      }
      handleGesture(this, payload);
    },
    onAnimEnd: function (event) {
      var ds = event && event.currentTarget && event.currentTarget.dataset;
      var id = ds && typeof ds.id === 'number' ? ds.id : Number(ds && ds.id);
      if (Number.isNaN(id) || id < 0 || !this._pending[id]) return;
      var preset = this._pending[id];
      delete this._pending[id];
      var patch = this.data.poolViews.slice();
      var cur = patch[id];
      if (cur) patch[id] = EPHEMERAL[preset] ? makeEmptySlot(id) : Object.assign({}, cur, { animCls: '', slideCls: '' });
      this.setData({ poolViews: patch });
      this.triggerEvent('animEnd', { id: id, preset: preset });
    },
    setSvg: function (svgSrc) {
      this.setData({ svgSrc: svgSrc || '' });
    },
    setCamera: function (rx, ry, extra) {
      var style = 'transform:rotateX(' + rx + 'deg) rotateY(' + ry + 'deg)' + (extra ? ' ' + extra : '');
      this.setData({ camStyle: style });
    },
    resetCamera: function () {
      this.setData({ camStyle: 'transition:transform 260ms ease-out;transform:rotateX(0deg) rotateY(0deg) scale(1)' });
    },
    shakeCamera: function (intensity, durationMs) {
      var dx = Math.round(intensity || 7);
      var dur = Math.round(durationMs || 280);
      this._camAlt = !this._camAlt;
      var base = (this.data.camStyle || '').split(';--ms-')[0];
      this.setData({
        camStyle: base + ';--ms-dx:' + dx + 'px;--ms-dur:' + dur + 'ms',
        camShakeCls: this._camAlt ? 'ms-camera-shake' : 'ms-camera-shake-b'
      });
      if (this._fxTimer !== null) clearTimeout(this._fxTimer);
      this._fxTimer = setTimeout(function () {
        this.setData({ camShakeCls: '' });
        this._fxTimer = null;
      }.bind(this), dur + 40);
    },
    flashCamera: function (color, durationMs) {
      this._flashAlt = !this._flashAlt;
      this.setData({
        flashStyle: 'background:' + (color || '#ffffff') + ';--ms-dur:' + Math.round(durationMs || 220) + 'ms',
        flashCls: this._flashAlt ? 'go' : 'go-b'
      });
    },
    spawnShockwave: function (cx, cy, radius, color, durationMs) {
      var r = radius || 64;
      var size = Math.round(r * 2);
      this._waveAlt = !this._waveAlt;
      this.setData({
        waveStyle: 'left:' + Math.round(cx - r) + 'px;top:' + Math.round(cy - r) + 'px;width:' + size + 'px;height:' + size + 'px;border-color:' + (color || '#82c93c') + ';--ms-dur:' + Math.round(durationMs || 460) + 'ms',
        waveCls: this._waveAlt ? 'go' : 'go-b'
      });
    },
    animateNode: function (id, anim) {
      if (id < 0 || id >= this.data.poolViews.length || !anim) return;
      var patch = this.data.poolViews.slice();
      patch[id] = applyAnim(patch[id], anim);
      this._pending[id] = anim.preset;
      this.setData({ poolViews: patch });
      var dur = (anim.durationMs || DEFAULT_DURS[anim.preset] || 280) + (anim.delayMs || 0) + 40;
      setTimeout(function () {
        if (this._pending[id] === anim.preset) this.onAnimEnd({ currentTarget: { dataset: { id: id } } });
      }.bind(this), dur);
    },
    applyFrame: function (payload) {
      if (!payload) return;
      var next = {};
      if (typeof payload.svgDataUri === 'string') next.svgSrc = payload.svgDataUri;
      if (Array.isArray(payload.nodes) || Array.isArray(payload.clearedIds)) {
        var patch = patchPoolViews(this.data.poolViews, payload.nodes, payload.clearedIds);
        this._lastBatch = (payload.nodes ? payload.nodes.length : 0) + (payload.clearedIds ? payload.clearedIds.length : 0);
        next.poolViews = patch;
        if (this.data.debug) next.debugText = formatDebug(patch, patch.length, this._lastBatch);
      }
      this.setData(next);
    },
    clearNode: function (id) {
      if (id < 0 || id >= this.data.poolViews.length) return;
      delete this._pending[id];
      var patch = this.data.poolViews.slice();
      patch[id] = makeEmptySlot(id);
      this.setData({ poolViews: patch });
    },
    clearPool: function () {
      this._pending = {};
      var count = clampPool(this.data.poolSize);
      this.setData({ poolViews: buildPool(count), debugText: '0/' + count + ' nodes · last=0' });
    }
  }
});
