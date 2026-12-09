// Characterization fixture: the Component()/Page() runtime wrapper and its lifetimes,
// observers, behaviours and dynamic-event dispatchers.
Component({
  behaviors: ['wx://form-field', 'custom-behavior'],
  properties: {
    uP: { type: null, value: '' },
    a: String,
    obj: { type: Object, value: {} },
    n: null,
    obs: { type: String, observer: function (v) { this.x = v; } },
  },
  lifetimes: { attached() { this.attachedCalled = true; }, ready() { this.readyCalled = true; }, detached() {} },
  pageLifetimes: { show() {} },
  observers: {
    uP() { this.upCalls = 1; },
    'a, obj.nested'() { this.multi = 1; },
    '**'() { this.wild = 1; },
    missing() { this.m = 1; },
    notFn: 42,
  },
  methods: { onTap() { this.triggerEvent('tap'); } },
});
const Wrapped = Component({ options: { addGlobalClass: true }, data: { x: 1 } });
exports.default = Component({ properties: {}, data: {} });
Component();
Component({}, 1);
function createLater() {
  return Component({ lifetimes: { created() {} } });
}
Component({
  data: {},
  methods: { onLoad() { this.loaded = true; }, onReady() {}, onUnload() {}, onTap() {} },
  lifetimes: { attached() {}, ready() {}, detached() {} },
});
Page({ data: {}, onLoad() { wx.getSystemInfoSync(); } });
