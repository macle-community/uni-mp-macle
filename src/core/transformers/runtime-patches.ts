import type { NodePath, types as BabelTypes } from '@babel/core';
import { macleDynamicEventNamesJs } from '../domain/macle-events';
import { CALL_EXPRESSION_TYPE, isIdentifier, parseExpression } from './babel-utils';

export const MACLE_SQ_PATCH_CODE = `(function() {
  var __g = typeof globalThis !== "undefined" ? globalThis : {};
  if (typeof ma !== "undefined" && typeof ma.createSelectorQuery === "function" && !__g.__macleSqPatched) {
    __g.__macleSqPatched = true;
    var __origCreateSQ = ma.createSelectorQuery;
    ma.createSelectorQuery = function() {
      var q = __origCreateSQ.apply(this, arguments);
      if (q && typeof q.in === "function") {
        var __origIn = q.in;
        q.in = function(comp) {
          var target = comp && comp.$scope ? comp.$scope : comp;
          if (target && !target.$vm && (target.__maExparserNodeId__ || target.__wxExparserNodeId__)) {
            return __origIn.call(this, target);
          }
          return this;
        };
      }
      return q;
    };
  }
})();`;

const MACLE_PAGE_PATCH_FN = `(function(opts) {
  ${MACLE_SQ_PATCH_CODE}
  if (opts && (!opts.data || typeof opts.data !== "object")) {
    opts.data = {};
  }
  if (opts) {
    opts.methods = opts.methods || {};
    var __macleEvs = ${macleDynamicEventNamesJs()};
    for (var ei = 0; ei < __macleEvs.length; ei++) {
      (function(evName, dsKey) {
        var methodName = "__macle_ev_" + evName;
        if (typeof opts.methods[methodName] !== "function") {
          opts.methods[methodName] = function(e) {
            var fnName = e && e.currentTarget && e.currentTarget.dataset && e.currentTarget.dataset[dsKey];
            if (fnName && typeof this[fnName] === "function") {
              return this[fnName].call(this, e);
            }
          };
        }
      })(__macleEvs[ei], "macleEv" + __macleEvs[ei].charAt(0).toUpperCase() + __macleEvs[ei].slice(1));
    }
  }
  if (opts && opts.methods && typeof opts.methods.onLoad === "function" && opts.lifetimes && typeof opts.lifetimes.attached === "function") {
    var origOnLoad = opts.methods.onLoad;
    var origOnReady = opts.methods.onReady;
    var origOnUnload = opts.methods.onUnload;
    var attached = opts.lifetimes.attached;
    var ready = opts.lifetimes.ready;
    var detached = opts.lifetimes.detached;
    opts.methods.onLoad = function(options) {
      if (!this.$vm) {
        this.properties = {};
        this.triggerEvent = function() {};
        this.selectAllComponents = this.selectAllComponents || function() { return []; };
        attached.call(this);
      }
      return origOnLoad.call(this, options);
    };
    if (typeof ready === "function") {
      opts.methods.onReady = function() {
        if (this.$vm && !this.__macleReadyCalled) {
          this.__macleReadyCalled = true;
          ready.call(this);
        }
        return origOnReady ? origOnReady.call(this) : undefined;
      };
    }
    if (typeof detached === "function") {
      opts.methods.onUnload = function() {
        if (this.$vm && !this.__macleDetachedCalled) {
          this.__macleDetachedCalled = true;
          detached.call(this);
        }
        return origOnUnload ? origOnUnload.call(this) : undefined;
      };
    }
    opts.onLoad = opts.methods.onLoad;
    if (typeof opts.methods.onReady === "function") opts.onReady = opts.methods.onReady;
    if (typeof opts.methods.onUnload === "function") opts.onUnload = opts.methods.onUnload;
    for (var k in opts.methods) {
      if (typeof opts.methods[k] === "function" && typeof opts[k] !== "function") {
        opts[k] = opts.methods[k];
      }
    }
    return Page(opts);
  }
  if (opts && opts.lifetimes) {
    if (!opts.created && typeof opts.lifetimes.created === "function") opts.created = opts.lifetimes.created;
    if (!opts.attached && typeof opts.lifetimes.attached === "function") opts.attached = opts.lifetimes.attached;
    if (!opts.ready && typeof opts.lifetimes.ready === "function") opts.ready = opts.lifetimes.ready;
    if (!opts.detached && typeof opts.lifetimes.detached === "function") opts.detached = opts.lifetimes.detached;
  }
  if (opts && Array.isArray(opts.behaviors)) {
    opts.behaviors = opts.behaviors.filter(function(b) {
      return typeof b !== "string" || b.indexOf("wx://") !== 0;
    });
  }
  if (opts && opts.observers && opts.properties) {
    var attachObsToProp = function(pName, obs) {
      var pDef = opts.properties[pName];
      if (!pDef) return;
      var prevObs = typeof pDef === "object" && typeof pDef.observer === "function" ? pDef.observer : null;
      var wrappedObs = function(newVal) {
        if (this.properties && newVal !== undefined) {
          this.properties[pName] = newVal;
        }
        if (prevObs) prevObs.apply(this, arguments);
        return obs.apply(this, arguments);
      };
      if (typeof pDef === "function" || pDef === null) {
        opts.properties[pName] = { type: pDef, observer: wrappedObs };
      } else if (typeof pDef === "object") {
        pDef.observer = wrappedObs;
      }
    };
    for (var ok in opts.observers) {
      if (!Object.prototype.hasOwnProperty.call(opts.observers, ok)) continue;
      (function(rawKey, obs) {
        if (typeof obs !== "function") return;
        var keys = String(rawKey).split(",");
        for (var ki = 0; ki < keys.length; ki++) {
          var token = keys[ki].trim();
          if (!token) continue;
          if (token === "**") {
            for (var allProp in opts.properties) {
              if (!Object.prototype.hasOwnProperty.call(opts.properties, allProp)) continue;
              if (allProp === "uP" || allProp === "uS") continue;
              attachObsToProp(allProp, obs);
            }
            continue;
          }
          var rootProp = token.split(".")[0].trim();
          if (rootProp) attachObsToProp(rootProp, obs);
        }
      })(ok, opts.observers[ok]);
    }
    if (typeof opts.observers.uP === "function") {
      var origCompReady = opts.ready;
      var uPObs = opts.observers.uP;
      opts.ready = function() {
        if (this.$vm && this.properties && this.properties.uP) {
          uPObs.call(this);
        }
        return origCompReady ? origCompReady.apply(this, arguments) : undefined;
      };
    }
  }
  return Component(opts);
})`;

/**
 * The generated page-patch source, exposed for the syntax-validation test. Like the
 * adapter snippets this is JavaScript held in a TypeScript template literal, so only a
 * parser can catch a mistake in it.
 */
export const MACLE_PAGE_PATCH_SOURCE: string = MACLE_PAGE_PATCH_FN;

export function wrapComponentCall(astPath: NodePath<BabelTypes.CallExpression>): boolean {
  const { callee, arguments: args } = astPath.node;
  const firstArg = args[0];
  if (
    !isIdentifier(callee) ||
    callee.name !== 'Component' ||
    args.length !== 1 ||
    !firstArg ||
    (astPath.node as unknown as { __macleWrapped?: boolean }).__macleWrapped
  ) {
    return false;
  }
  const patchExpr = parseExpression(MACLE_PAGE_PATCH_FN);
  if (!patchExpr) return false;
  const wrappedCall: BabelTypes.CallExpression = {
    type: CALL_EXPRESSION_TYPE,
    callee: patchExpr,
    arguments: [firstArg],
  };
  (wrappedCall as unknown as { __macleWrapped?: boolean }).__macleWrapped = true;
  astPath.replaceWith(wrappedCall);
  astPath.skip();
  return true;
}

export function prependSelectorQueryPatchIfNeeded(outCode: string): string {
  if (!outCode.includes('createSelectorQuery')) return outCode;
  const match = leadingDirectiveMatch(outCode);
  if (match) {
    const { prologue, insertAt } = match;
    return prologue + MACLE_SQ_PATCH_CODE + '\n' + outCode.slice(insertAt);
  }
  return MACLE_SQ_PATCH_CODE + '\n' + outCode;
}

/**
 * Locates a leading `'use strict'` / `"use strict"` directive that may be preceded by
 * banner or line comments and whitespace. Returns the text up to and including the
 * directive (so it stays first) plus the index at which the patch should be inserted.
 */
function leadingDirectiveMatch(outCode: string): { prologue: string; insertAt: number } | null {
  const prologuePattern = /^(?:\s+|\/\*[\s\S]*?\*\/|\/\/[^\n]*\n)*/;
  const prologueMatch = prologuePattern.exec(outCode);
  const insertAt = prologueMatch ? prologueMatch[0].length : 0;
  const directivePattern = /^(['"])use strict\1;?/;
  const directiveMatch = directivePattern.exec(outCode.slice(insertAt));
  if (!directiveMatch) return null;
  const end = insertAt + directiveMatch[0].length;
  const hasNewline = outCode[end] === '\n';
  return {
    prologue: outCode.slice(0, end) + '\n',
    insertAt: hasNewline ? end + 1 : end,
  };
}
