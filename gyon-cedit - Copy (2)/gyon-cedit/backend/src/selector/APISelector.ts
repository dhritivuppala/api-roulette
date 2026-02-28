import { APIMetadata, APISelectionResult, SelectionOptions } from '../types/api.types';
import { APIRegistry } from '../registry/APIRegistry';
import { InsufficientAPIsError, InsufficientCategoriesError } from '../errors/CustomErrors';
import { logger } from '../utils/errorLogger';

/**
 * API Selector — selects conceptually coherent API combinations using
 * pairwise compatibility scoring, combination ranking, and semi-random
 * selection from the top 30% of scored combinations.
 */
export class APISelector {
  private registry: APIRegistry;

  // ---------------------------------------------------------------------------
  // Category-level compatibility map
  // Score 0–10: 0 = completely incompatible, 10 = perfect fit.
  // Symmetric: if [A][B] is defined we use it; otherwise we check [B][A].
  // Unlisted pairs default to 1 (unrelated but not actively harmful).
  // ---------------------------------------------------------------------------
  private readonly categoryCompatibilityMap: Record<string, Record<string, number>> = {
    weather: { maps: 10, travel: 8, agriculture: 8, environment: 9, news: 5, health: 5, outdoor: 9 },
    music: { fitness: 9, health: 7, entertainment: 8, social: 7, video: 6, mood: 8 },
    maps: { travel: 10, weather: 10, business: 8, logistics: 9, social: 6, geography: 9, transport: 9 },
    travel: { maps: 10, weather: 8, business: 6, food: 7, finance: 5 },
    finance: { business: 9, news: 8, payments: 10, analytics: 7, government: 6 },
    payments: { finance: 10, business: 9, identity: 7, maps: 0 },
    health: { fitness: 10, sports: 8, food: 8, science: 6 },
    fitness: { health: 10, music: 9, sports: 10, food: 7 },
    food: { health: 8, fitness: 7, social: 8, travel: 7, business: 8 },
    social: { news: 8, entertainment: 9, music: 7, video: 8, images: 8 },
    business: { finance: 9, payments: 9, maps: 8, analytics: 8, news: 7 },
    news: { finance: 8, social: 8, weather: 5, travel: 5, education: 6 },
    gaming: { entertainment: 10, video: 9, social: 8, developer: 5, finance: 0, agriculture: 0 },
    developer: { utilities: 9, ai: 9, social: 4, science: 7 },
    ai: { developer: 9, utilities: 8, education: 8, science: 8, finance: 6 },
    science: { ai: 8, education: 10, environment: 9 },
    education: { science: 10, ai: 8, news: 6, utilities: 5 },
    images: { social: 8, design: 10, entertainment: 7 },
    design: { images: 10, utilities: 7, developer: 5 },
    video: { social: 8, gaming: 9, entertainment: 10, music: 6 },
    entertainment: { gaming: 10, video: 10, social: 9, music: 8 },
    agriculture: { weather: 8, finance: 6, environment: 7, gaming: 0 },
    environment: { weather: 9, science: 9, agriculture: 7 },
    logistics: { maps: 9, business: 7, travel: 6, transport: 9 },
    government: { identity: 8, finance: 6, demographics: 8, business: 6 },
    identity: { government: 8, finance: 7, payments: 7 },
    demographics: { government: 8, maps: 7, analytics: 9 },
    transport: { maps: 9, logistics: 9, travel: 8 },
    utilities: { developer: 9, ai: 8, design: 7 },
    analytics: { business: 8, finance: 7, demographics: 9 },
    geography: { maps: 9, demographics: 7, science: 6, travel: 8 },
    sports: { fitness: 10, health: 8, social: 7, video: 6 },
    quotes: { education: 7, social: 6, entertainment: 5 },
    calendar: { travel: 6, utilities: 7, business: 7 },
    communication: { social: 8, business: 7, developer: 6 },
    animals: { education: 7, entertainment: 6, social: 5 },
  };

  // ---------------------------------------------------------------------------
  // Tag-level compatibility map (fine-grained)
  // Tags can be added to APIs in the registry for bonus scoring.
  // ---------------------------------------------------------------------------
  private readonly tagAffinityGroups: string[][] = [
    ['realtime', 'live', 'streaming', 'websocket'],
    ['location', 'geolocation', 'gps', 'mapping', 'geocoding'],
    ['social', 'community', 'sharing', 'feed'],
    ['media', 'images', 'video', 'audio', 'music'],
    ['finance', 'payments', 'crypto', 'stock'],
    ['health', 'fitness', 'wellness', 'medical'],
    ['entertainment', 'gaming', 'movies', 'tv'],
    ['ai', 'ml', 'nlp', 'automation'],
    ['weather', 'outdoor', 'environment', 'climate'],
    ['food', 'recipes', 'nutrition', 'restaurants'],
    ['travel', 'flights', 'hotels', 'transport'],
    ['developer', 'code', 'utilities', 'tools'],
    ['education', 'science', 'research', 'knowledge'],
  ];

  constructor(registry: APIRegistry) {
    this.registry = registry;
  }

  // ---------------------------------------------------------------------------
  // Public: selectAPIs — returns raw array (backward compatible)
  // ---------------------------------------------------------------------------

  /**
   * Select a specified number of conceptually coherent APIs from different
   * categories. Scores all possible combinations, filters zero-score ones,
   * and picks randomly from the top 30%.
   *
   * @param count   Number of APIs to select (default: 3)
   * @param options Optional selection criteria
   * @returns Array of selected APIMetadata (backward compatible)
   */
  selectAPIs(count: number = 3, options?: SelectionOptions): APIMetadata[] {
    return this.selectAPIsWithResult(count, options).apis;
  }

  /**
   * Same as selectAPIs but returns the full APISelectionResult including
   * compatibilityScore and a generated explanation.
   */
  selectAPIsWithResult(count: number = 3, options?: SelectionOptions): APISelectionResult {
    let availableAPIs = this.applyFilters(this.registry.getAllAPIs(), options);

    if (availableAPIs.length < count) {
      logger.logWarning('Insufficient APIs for selection', {
        required: count,
        available: availableAPIs.length,
        options,
      });
      throw new InsufficientAPIsError(count, availableAPIs.length);
    }

    // Group by category for diversity check
    const categories = new Set(availableAPIs.map(a => a.category.toLowerCase()));
    if (categories.size < count) {
      logger.logWarning('Insufficient categories for selection', {
        required: count,
        available: categories.size,
        options,
      });
      throw new InsufficientCategoriesError(count, categories.size);
    }

    // Generate all unique N-API combinations from different categories
    const combinations = this.generateCombinations(availableAPIs, count);

    // Score and filter
    const scored = combinations
      .map(combo => ({
        apis: combo,
        score: this.scoreCombination(combo),
      }))
      .filter(c => c.score > 0)
      .sort((a, b) => b.score - a.score);

    if (scored.length === 0) {
      // Fallback: return random diverse APIs if every combination has score 0
      logger.logWarning('All combinations had score 0, falling back to random diverse selection');
      const fallback = this.fallbackRandomDiverse(availableAPIs, count);
      return {
        apis: fallback,
        compatibilityScore: 0,
        explanation: this.generateExplanation(fallback, 0),
      };
    }

    // Pick randomly from top 30% (ensures variety while keeping quality)
    const topSlice = Math.max(1, Math.ceil(scored.length * 0.3));
    const candidates = scored.slice(0, topSlice);
    const chosen = candidates[Math.floor(Math.random() * candidates.length)];

    const result: APISelectionResult = {
      apis: chosen.apis,
      compatibilityScore: chosen.score,
      explanation: this.generateExplanation(chosen.apis, chosen.score),
    };

    logger.logInfo('Smart API selection completed', {
      totalCombinations: combinations.length,
      scoredCombinations: scored.length,
      topSliceSize: topSlice,
      selected: result.apis.map(a => ({ id: a.id, name: a.name, category: a.category })),
      compatibilityScore: result.compatibilityScore,
    });

    return result;
  }

  // ---------------------------------------------------------------------------
  // Public: scoreCombination — scores a set of APIs
  // ---------------------------------------------------------------------------

  /**
   * Score a combination of APIs based on:
   *  +2 per shared category between any pair
   *  +1 per shared tag between any pair
   *  Uses the categoryCompatibilityMap for pair strength (0–10 scale).
   *
   * Returns 0 if any pair is explicitly incompatible (map score === 0).
   */
  scoreCombination(apis: APIMetadata[]): number {
    let totalScore = 0;

    for (let i = 0; i < apis.length; i++) {
      for (let j = i + 1; j < apis.length; j++) {
        const pairScore = this.calculatePairScore(apis[i], apis[j]);
        if (pairScore === 0) return 0; // Hard incompatibility — reject whole combo
        totalScore += pairScore;
      }
    }

    return totalScore;
  }

  /**
   * Calculate the compatibility score between two APIs.
   * Rules:
   *   - Base score comes from categoryCompatibilityMap (0 = reject)
   *   - +2 per shared category keyword (if multi-category tags are used)
   *   - +1 per shared tag within a known affinity group
   */
  calculatePairScore(apiA: APIMetadata, apiB: APIMetadata): number {
    const catScore = this.getCategoryScore(apiA.category, apiB.category);
    if (catScore === 0) return 0; // Explicitly incompatible — propagates to combo

    let score = catScore * 2; // Scale category score to give it weight

    // +1 for each shared tag within affinity groups
    const tagsA = (apiA.tags ?? []).map(t => t.toLowerCase());
    const tagsB = (apiB.tags ?? []).map(t => t.toLowerCase());

    for (const group of this.tagAffinityGroups) {
      const aInGroup = tagsA.some(t => group.includes(t));
      const bInGroup = tagsB.some(t => group.includes(t));
      if (aInGroup && bInGroup) score += 1;
    }

    // +2 for exact shared tags (very specific alignment)
    const sharedTags = tagsA.filter(t => tagsB.includes(t));
    score += sharedTags.length * 2;

    return score;
  }

  // ---------------------------------------------------------------------------
  // Public: selectSpecificAPIs (unchanged, for custom selection)
  // ---------------------------------------------------------------------------

  selectSpecificAPIs(apiIds: string[]): APIMetadata[] {
    const allAPIs = this.registry.getAllAPIs();
    const selectedAPIs: APIMetadata[] = [];

    for (const id of apiIds) {
      const api = allAPIs.find(a => a.id === id);
      if (!api) {
        logger.logWarning('API not found for manual selection', { apiId: id });
        throw new Error(`API with ID "${id}" not found`);
      }
      selectedAPIs.push(api);
    }

    if (!this.ensureUniqueness(selectedAPIs)) {
      throw new Error('Duplicate APIs selected');
    }

    logger.logInfo('Specific APIs selected successfully', {
      count: selectedAPIs.length,
      apis: selectedAPIs.map(api => ({ id: api.id, name: api.name })),
    });

    return selectedAPIs;
  }

  // ---------------------------------------------------------------------------
  // Public: validation helpers
  // ---------------------------------------------------------------------------

  ensureUniqueness(apis: APIMetadata[]): boolean {
    const ids = new Set<string>();
    for (const api of apis) {
      if (ids.has(api.id)) return false;
      ids.add(api.id);
    }
    return true;
  }

  ensureDiversity(apis: APIMetadata[]): boolean {
    const cats = new Set<string>();
    for (const api of apis) {
      const cat = api.category.toLowerCase();
      if (cats.has(cat)) return false;
      cats.add(cat);
    }
    return true;
  }

  // ---------------------------------------------------------------------------
  // Public: utility getters
  // ---------------------------------------------------------------------------

  getAvailableCategories(): string[] {
    return [...new Set(this.registry.getAllAPIs().map(a => a.category))].sort();
  }

  getAPIsByCategory(): Map<string, APIMetadata[]> {
    const map = new Map<string, APIMetadata[]>();
    for (const api of this.registry.getAllAPIs()) {
      if (!map.has(api.category)) map.set(api.category, []);
      map.get(api.category)!.push(api);
    }
    return map;
  }

  // ---------------------------------------------------------------------------
  // Private helpers
  // ---------------------------------------------------------------------------

  /** Apply all SelectionOptions filters to an API list */
  private applyFilters(apis: APIMetadata[], options?: SelectionOptions): APIMetadata[] {
    let filtered = apis;

    if (options?.excludeCategories?.length) {
      const excl = options.excludeCategories.map(c => c.toLowerCase());
      filtered = filtered.filter(api => !excl.includes(api.category.toLowerCase()));
    }
    if (options?.excludeAPIIds?.length) {
      filtered = filtered.filter(api => !options.excludeAPIIds!.includes(api.id));
    }
    if (options?.corsOnly) {
      filtered = filtered.filter(api => api.corsCompatible);
    }
    if (options?.requireAuth === true) {
      filtered = filtered.filter(api => api.authType === 'apikey' || api.authType === 'oauth');
    } else if (options?.requireAuth === false) {
      filtered = filtered.filter(api => api.authType === 'none');
    }

    return filtered;
  }

  /**
   * Generate all unique combinations of `size` APIs from `apis`,
   * ensuring each combination uses a different category per slot.
   * To avoid combinatorial explosion on large registries, we pre-deduplicate
   * by picking ONE representative API per category first.
   */
  private generateCombinations(apis: APIMetadata[], size: number): APIMetadata[][] {
    // Build one-representative-per-category pool to keep combinations manageable
    const categoryMap = new Map<string, APIMetadata[]>();
    for (const api of apis) {
      const cat = api.category.toLowerCase();
      if (!categoryMap.has(cat)) categoryMap.set(cat, []);
      categoryMap.get(cat)!.push(api);
    }

    // For each category, pick a random representative
    const representatives: APIMetadata[] = Array.from(categoryMap.values()).map(
      group => group[Math.floor(Math.random() * group.length)]
    );

    // Now generate all size-combinations from representatives
    const results: APIMetadata[][] = [];
    const pick = (start: number, current: APIMetadata[]) => {
      if (current.length === size) {
        results.push([...current]);
        return;
      }
      const remaining = size - current.length;
      for (let i = start; i <= representatives.length - remaining; i++) {
        pick(i + 1, [...current, representatives[i]]);
      }
    };
    pick(0, []);

    return results;
  }

  /** Look up raw category compatibility score (0–10) */
  private getCategoryScore(cat1: string, cat2: string): number {
    const c1 = cat1.toLowerCase();
    const c2 = cat2.toLowerCase();

    if (c1 === c2) return 5; // Same category: slightly discouraged but ok

    const s1 = this.categoryCompatibilityMap[c1]?.[c2];
    if (s1 !== undefined) return s1;

    const s2 = this.categoryCompatibilityMap[c2]?.[c1];
    if (s2 !== undefined) return s2;

    return 1; // Unknown pair — allow but low score
  }

  /**
   * Generate a human-readable explanation for why the selected APIs work
   * together. Driven by shared categories, affinity tags, and category
   * compatibility entries — no hardcoded API names.
   */
  private generateExplanation(apis: APIMetadata[], score: number): string {
    if (apis.length === 0) return 'No APIs selected.';

    const names = apis.map(a => a.name);
    const cats = apis.map(a => a.category);

    // Find shared affinity groups across all APIs
    const allTags = apis.map(a => (a.tags ?? []).map(t => t.toLowerCase()));
    const sharedGroups: string[] = [];

    for (const group of this.tagAffinityGroups) {
      const groupLabel = group[0]; // Use first tag as label
      const allInGroup = apis.every((_a, idx) =>
        allTags[idx].some(t => group.includes(t))
      );
      if (allInGroup) sharedGroups.push(groupLabel);
    }

    // Find strong category pairs
    const strongPairs: string[] = [];
    for (let i = 0; i < apis.length; i++) {
      for (let j = i + 1; j < apis.length; j++) {
        const s = this.getCategoryScore(cats[i], cats[j]);
        if (s >= 7) {
          strongPairs.push(`${cats[i]} + ${cats[j]}`);
        }
      }
    }

    const parts: string[] = [];

    // Opening: list all APIs
    parts.push(`${names.join(', ')} form a cohesive mashup with a compatibility score of ${score}.`);

    // Category relationships
    if (strongPairs.length > 0) {
      parts.push(
        `The ${strongPairs.join(' and ')} pairing${strongPairs.length > 1 ? 's are' : ' is'} ` +
        `especially complementary, enabling features that naturally bridge those domains.`
      );
    }

    // Shared tag themes
    if (sharedGroups.length > 0) {
      parts.push(
        `All three APIs share a focus on ${sharedGroups.join(', ')}, ` +
        `which creates a unified user experience around those themes.`
      );
    }

    // Contextual sentence per API
    apis.forEach(api => {
      parts.push(`${api.name} contributes its ${api.category} capabilities: ${api.description}`);
    });

    return parts.join(' ');
  }

  /** Fallback: pick random diverse APIs (one per category) */
  private fallbackRandomDiverse(apis: APIMetadata[], count: number): APIMetadata[] {
    const byCategory = new Map<string, APIMetadata[]>();
    for (const api of apis) {
      const cat = api.category.toLowerCase();
      if (!byCategory.has(cat)) byCategory.set(cat, []);
      byCategory.get(cat)!.push(api);
    }

    const categories = [...byCategory.keys()];
    // Fisher-Yates shuffle
    for (let i = categories.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [categories[i], categories[j]] = [categories[j], categories[i]];
    }

    const selected: APIMetadata[] = [];
    for (const cat of categories.slice(0, count)) {
      const group = byCategory.get(cat)!;
      selected.push(group[Math.floor(Math.random() * group.length)]);
    }
    return selected;
  }
}
