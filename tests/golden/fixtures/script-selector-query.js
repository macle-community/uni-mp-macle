// Characterization fixture: files that reference createSelectorQuery get the selector-query patch
// prepended once.
const q = wx.createSelectorQuery();
q.in(this).select('#a').boundingClientRect();
wx.createSelectorQuery().in(comp).exec(() => {});
