import { parseSync, transformSync } from '@babel/core';
import type { NodePath, PluginObj, types as BabelTypes } from '@babel/core';
import { API_RENAME_MAP, CONTEXT_MANAGERS, PARAM_RENAME_MAP } from '../rules';
import { getWxApiAdapterSource } from './adapters';
import type { CalledApis } from '../types';

type CallNode = BabelTypes.CallExpression | BabelTypes.OptionalCallExpression;
type MemberExpression = BabelTypes.MemberExpression | BabelTypes.OptionalMemberExpression;

const WX_GLOBAL = 'wx';
const MA_GLOBAL = 'ma';
const STRING_LITERAL_TYPE = 'StringLiteral';
const EXPRESSION_STATEMENT_TYPE = 'ExpressionStatement';
const CALL_EXPRESSION_TYPE = 'CallExpression';
const ASSIGNMENT_EXPRESSION_TYPE = 'AssignmentExpression';

function isMemberExpression(node: BabelTypes.Node): node is MemberExpression {
  return node.type === 'MemberExpression' || node.type === 'OptionalMemberExpression';
}

function isIdentifier(node: BabelTypes.Node | undefined | null): node is BabelTypes.Identifier {
  return node?.type === 'Identifier';
}

function findAssignedTargetName(node: BabelTypes.Node): string | undefined {
  let targetName: string | undefined;
  const visit = (current: BabelTypes.Node | null | undefined): void => {
    if (!current || targetName) return;
    if (
      current.type === 'AssignmentExpression' &&
      isMemberExpression(current.left) &&
      isIdentifier(current.left.object)
    ) {
      targetName = current.left.object.name;
      return;
    }
    if (current.type === 'BlockStatement') {
      for (const stmt of current.body) visit(stmt);
    } else if (current.type === 'ExpressionStatement') {
      visit(current.expression);
    } else if (current.type === 'IfStatement') {
      visit(current.consequent);
      visit(current.alternate);
    } else if (current.type === 'LogicalExpression') {
      visit(current.left);
      visit(current.right);
    }
  };
  visit(node);
  return targetName;
}
const MACLE_SQ_PATCH_CODE = `(function() {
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
    var __macleEvs = ["tap","longpress","touchstart","touchmove","touchend","touchcancel","input","change","confirm","submit","focus","blur","scroll"];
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

function getManagerPrefix(node: BabelTypes.Node | undefined | null): string | undefined {
  if (!node || node.type !== CALL_EXPRESSION_TYPE || !isMemberExpression(node.callee))
    return undefined;
  if (!isIdentifier(node.callee.object) || node.callee.object.name !== WX_GLOBAL) return undefined;
  if (!isIdentifier(node.callee.property)) return undefined;
  return CONTEXT_MANAGERS[node.callee.property.name];
}

function resolveManagerPrefix(
  astPath: NodePath<CallNode>,
  objName: string,
  trackedInstances: Record<string, string>,
): string | undefined {
  if (trackedInstances[objName]) return trackedInstances[objName];

  const binding = astPath.scope.getBinding(objName);
  if (!binding) return undefined;

  let managerPrefix: string | undefined;
  const bindingNode = binding.path.node;
  if (bindingNode.type === 'VariableDeclarator') {
    managerPrefix = getManagerPrefix(bindingNode.init);
  }

  if (!managerPrefix) {
    for (const violation of binding.constantViolations) {
      const vNode = violation.node;
      if (
        vNode.type === ASSIGNMENT_EXPRESSION_TYPE &&
        isIdentifier(vNode.left) &&
        vNode.left.name === objName
      ) {
        managerPrefix = getManagerPrefix(vNode.right);
        if (managerPrefix) break;
      }
    }
  }

  if (managerPrefix) trackedInstances[objName] = managerPrefix;
  return managerPrefix;
}

function recordLine(calledApis: CalledApis, key: string, sourceLine: number | undefined): void {
  calledApis[key] = calledApis[key] || { props: [], lines: [] };
  if (sourceLine && !calledApis[key].lines?.includes(sourceLine)) {
    calledApis[key].lines?.push(sourceLine);
  }
}

function recordAndRenameWxApi(
  member: MemberExpression,
  args: CallNode['arguments'],
  propName: string,
  sourceLine: number | undefined,
  calledApis: CalledApis,
): void {
  recordLine(calledApis, propName, sourceLine);

  const paramRules = PARAM_RENAME_MAP[propName];
  const options = args[0];
  if (options?.type === 'ObjectExpression') {
    for (const prop of options.properties) {
      if (prop.type !== 'ObjectProperty') continue;
      let originalKey: string | undefined;
      if (!prop.computed && isIdentifier(prop.key)) {
        originalKey = prop.key.name;
      } else if (prop.key.type === STRING_LITERAL_TYPE || prop.key.type === 'NumericLiteral') {
        originalKey = String(prop.key.value);
      }
      if (!originalKey) continue;
      // recordLine() above guarantees that the entry for propName exists.
      calledApis[propName]!.props.push(originalKey);
      const replacement = paramRules?.[originalKey];
      if (!replacement) continue;
      if (isIdentifier(prop.key)) prop.key.name = replacement;
      else if (prop.key.type === STRING_LITERAL_TYPE) prop.key.value = replacement;
    }
  }

  const renamedApi = API_RENAME_MAP[propName];
  if (!renamedApi) return;
  if (member.computed && member.property.type === STRING_LITERAL_TYPE) {
    member.property.value = renamedApi;
  } else if (isIdentifier(member.property)) {
    member.property.name = renamedApi;
  }
}

function parseExpression(source: string): BabelTypes.Expression | undefined {
  const ast = parseSync(source);
  const stmt = ast?.program.body[0];
  return stmt?.type === EXPRESSION_STATEMENT_TYPE ? stmt.expression : undefined;
}

function wrapComponentCall(astPath: NodePath<BabelTypes.CallExpression>): boolean {
  const { callee, arguments: args } = astPath.node;
  if (
    !isIdentifier(callee) ||
    callee.name !== 'Component' ||
    args.length !== 1 ||
    (astPath.node as unknown as { __macleWrapped?: boolean }).__macleWrapped
  ) {
    return false;
  }
  const patchExpr = parseExpression(MACLE_PAGE_PATCH_FN);
  if (!patchExpr) return false;
  const wrappedCall: BabelTypes.CallExpression = {
    type: CALL_EXPRESSION_TYPE,
    callee: patchExpr,
    // args.length === 1 is checked above, so the single argument is defined.
    arguments: [args[0]!],
  };
  (wrappedCall as unknown as { __macleWrapped?: boolean }).__macleWrapped = true;
  astPath.replaceWith(wrappedCall);
  astPath.skip();
  return true;
}

function rewriteMemberExpression(astPath: NodePath<BabelTypes.MemberExpression>): void {
  const { object, property, computed } = astPath.node;
  if (computed || !isIdentifier(object) || !isIdentifier(property)) return;

  if (
    object.name === WX_GLOBAL &&
    !astPath.scope.hasBinding(WX_GLOBAL) &&
    property.name.startsWith('$')
  ) {
    const cacheExpr = parseExpression(
      '(globalThis.__macleUniCache || (globalThis.__macleUniCache = {}))',
    );
    if (cacheExpr) astPath.node.object = cacheExpr;
    return;
  }

  if (
    (object.name === 'globalThis' || object.name === 'window' || object.name === 'self') &&
    !astPath.scope.hasBinding(object.name, true) &&
    property.name === WX_GLOBAL
  ) {
    const isAssignTarget =
      astPath.parent.type === ASSIGNMENT_EXPRESSION_TYPE && astPath.parent.left === astPath.node;
    if (!isAssignTarget) {
      property.name = MA_GLOBAL;
    }
  }
}

function rewriteForInWx(astPath: NodePath<BabelTypes.ForInStatement>): void {
  const { right, body } = astPath.node;
  if (!isIdentifier(right) || right.name !== WX_GLOBAL || astPath.scope.hasBinding(WX_GLOBAL))
    return;
  const targetName = findAssignedTargetName(body);
  if (!targetName) return;
  const replacementAst = parseSync(
    `Object.setPrototypeOf(${targetName}, typeof Proxy === "function" ? new Proxy({}, { get(_, prop) { return ${MA_GLOBAL}[prop]; }, has(_, prop) { return prop in ${MA_GLOBAL}; } }) : ${MA_GLOBAL});`,
  );
  const stmt = replacementAst?.program.body[0];
  if (stmt) {
    astPath.replaceWith(stmt);
    astPath.skip();
  }
}

function transformJsToMacle(
  code: unknown,
  filename = 'unknown.js',
): { code: string; calledApis: CalledApis } {
  const source = typeof code === 'string' ? code : '';
  const calledApis: CalledApis = Object.create(null) as CalledApis;
  const trackedInstances: Record<string, string> = Object.create(null) as Record<string, string>;

  try {
    const result = transformSync(source, {
      filename,
      compact: false,
      plugins: [
        (): PluginObj => {
          const inspectCall = (astPath: NodePath<CallNode>): void => {
            const { callee, arguments: args } = astPath.node;
            if (!isMemberExpression(callee) || !isIdentifier(callee.object)) return;

            const objName = callee.object.name;
            const propName =
              isIdentifier(callee.property) && !callee.computed
                ? callee.property.name
                : callee.computed && callee.property.type === STRING_LITERAL_TYPE
                  ? callee.property.value
                  : undefined;
            if (!propName || (objName === WX_GLOBAL && propName === 'createPage')) return;

            const sourceLine = astPath.node.loc?.start.line;
            const managerPrefix = resolveManagerPrefix(astPath, objName, trackedInstances);
            if (managerPrefix) {
              recordLine(calledApis, `${managerPrefix}.${propName}`, sourceLine);
              return;
            }

            if (objName !== WX_GLOBAL || astPath.scope.hasBinding(WX_GLOBAL)) return;
            recordAndRenameWxApi(callee, args, propName, sourceLine, calledApis);

            const adapterSource = getWxApiAdapterSource(propName);
            if (adapterSource) {
              const adapterExpr = parseExpression(adapterSource);
              if (adapterExpr) {
                const wrappedCall: BabelTypes.CallExpression = {
                  type: CALL_EXPRESSION_TYPE,
                  callee: adapterExpr,
                  arguments: args,
                };
                astPath.replaceWith(wrappedCall);
                astPath.skip();
              }
            }
          };

          return {
            visitor: {
              Scopable(astPath: NodePath<BabelTypes.Scopable>) {
                if (astPath.scope.hasOwnBinding(MA_GLOBAL)) {
                  astPath.scope.rename(MA_GLOBAL, astPath.scope.generateUid('macleMa'));
                }
              },
              ForInStatement: rewriteForInWx,
              MemberExpression: rewriteMemberExpression,
              VariableDeclarator(astPath: NodePath<BabelTypes.VariableDeclarator>) {
                const { id, init } = astPath.node;
                if (isIdentifier(id) && !astPath.scope.hasBinding(WX_GLOBAL)) {
                  const prefix = getManagerPrefix(init);
                  if (prefix) trackedInstances[id.name] = prefix;
                }
              },
              CallExpression(astPath: NodePath<BabelTypes.CallExpression>) {
                if (wrapComponentCall(astPath)) return;
                inspectCall(astPath);
              },
              OptionalCallExpression: inspectCall,
              Identifier(astPath: NodePath<BabelTypes.Identifier>) {
                const parent = astPath.parent;
                const parentMember = isMemberExpression(parent) ? parent : undefined;
                const isMemberProperty =
                  parentMember !== undefined &&
                  parentMember.property === astPath.node &&
                  !parentMember.computed;
                const isObjectKey =
                  parent.type === 'ObjectProperty' &&
                  parent.key === astPath.node &&
                  !parent.computed;

                if (
                  astPath.node.name === WX_GLOBAL &&
                  !astPath.scope.hasBinding(WX_GLOBAL) &&
                  !isMemberProperty &&
                  !isObjectKey
                ) {
                  astPath.node.name = MA_GLOBAL;
                }
              },
            },
          };
        },
      ],
    });

    let outCode = result?.code ?? source;
    if (outCode.includes('createSelectorQuery')) {
      const strictMatch = outCode.match(/^(['"]use strict['"];?\s*)/);
      if (strictMatch) {
        // The prologue pattern has exactly one capture group, so a match always carries group 1.
        const prologue = strictMatch[1]!;
        outCode = prologue + MACLE_SQ_PATCH_CODE + '\n' + outCode.slice(prologue.length);
      } else {
        outCode = MACLE_SQ_PATCH_CODE + '\n' + outCode;
      }
    }
    return { code: outCode, calledApis };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.warn(`[uni-mp-macle] Babel skip on ${filename}: ${message}`);
    return { code: source, calledApis };
  }
}

export { transformJsToMacle };
