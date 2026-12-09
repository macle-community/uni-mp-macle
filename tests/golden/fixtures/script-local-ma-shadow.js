// Characterization fixture: local `ma` bindings are renamed so they never shadow the Macle global.
const ma = [1, 2, 3];
const out = ma.slice();
wx.createApp({ hooks: ma });
function byParam(ma) {
  return ma.length;
}
const byArrow = (ma) => ma + 1;
{
  let ma = 1;
  console.log(ma);
}
function maFn() {
  return 'fn';
}
class MaClass {
  run() {
    const ma = 2;
    return ma;
  }
}
try {
  throw new Error('x');
} catch (ma) {
  console.log(ma.message);
}
for (const ma of [1]) {
  console.log(ma);
}
const obj = { ma: 'key stays', method() { return this.ma; } };
if (true) {
  const _macleMa = 'already used';
  wx.getSystemInfoSync();
}
