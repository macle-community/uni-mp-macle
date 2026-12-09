import type { Rule, RuleSet } from '../domain/types';

function safeLookup(map: Record<string, Rule> | undefined, key: string): Rule | undefined {
  if (!map || !Object.prototype.hasOwnProperty.call(map, key)) return undefined;
  return map[key];
}

export class RuleCatalog {
  constructor(private readonly rules: RuleSet) {}

  getApiRule(apiName: string): Rule | undefined {
    return safeLookup(this.rules.apis, apiName);
  }

  getComponentRule(tagName: string): Rule | undefined {
    return safeLookup(this.rules.components, tagName);
  }

  getGlobalConfigRule(key: string): Rule | undefined {
    return safeLookup(this.rules.globalconfig, key);
  }

  getPageConfigRule(key: string): Rule | undefined {
    return safeLookup(this.rules.pageconfig, key);
  }

  getConfigRule(isPageJson: boolean, key: string): Rule | undefined {
    return isPageJson ? this.getPageConfigRule(key) : this.getGlobalConfigRule(key);
  }
}
