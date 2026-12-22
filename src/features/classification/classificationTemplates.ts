import type {
  ClassificationCatalog,
  ClassificationValueDerivation,
  ClassificationValuePrice,
  ClassificationValueRates,
} from "../../types/domain";
import { classificationNameKey } from "../../utils/classificationNames";
import {
  canonicalRates,
  hasValidRates,
  isCurrencyCode,
  ratesByValueId,
} from "../../utils/classificationRates";

export interface ClassificationTemplateRates {
  value: string;
  derivation: ClassificationValueDerivation | null;
  price: ClassificationValuePrice | null;
  wastePercent?: number;
  slopeFactor?: number;
}

export interface ClassificationTemplateDimension {
  name: string;
  values: string[];
  rates: ClassificationTemplateRates[];
}

export interface ClassificationTemplate {
  id: string;
  name: string;
  currency: string | null;
  dimensions: ClassificationTemplateDimension[];
}

export type TemplateConflictPolicy = "keep" | "replace";

export function validNames(names: unknown[]): names is string[] {
  return (
    names.every((name) => typeof name === "string" && !!name.trim() && name === name.trim()) &&
    new Set((names as string[]).map(classificationNameKey)).size === names.length
  );
}

export function validCurrency(currency: unknown): currency is string | null {
  return currency === null || isCurrencyCode(currency);
}

export function validTemplateDimensions(
  value: unknown,
): value is ClassificationTemplateDimension[] {
  if (!Array.isArray(value) || !value.length) return false;
  return (
    value.every(
      (dimension) =>
        dimension &&
        typeof dimension === "object" &&
        Array.isArray(dimension.values) &&
        validNames(dimension.values) &&
        Array.isArray(dimension.rates) &&
        dimension.rates.every(
          (entry: unknown) =>
            entry &&
            typeof entry === "object" &&
            "value" in entry &&
            "derivation" in entry &&
            "price" in entry &&
            dimension.values.includes(entry.value) &&
            hasValidRates(
              entry.derivation,
              entry.price,
              "wastePercent" in entry ? entry.wastePercent : undefined,
              "slopeFactor" in entry ? entry.slopeFactor : undefined,
            ),
        ) &&
        validNames(dimension.rates.map((entry: { value: unknown }) => entry.value)),
    ) && validNames(value.map((dimension) => dimension.name))
  );
}

export interface TemplateConflict {
  dimension: string;
  value: string;
}

/** Merge by name without replacing IDs, archive states, or measurement assignments. */
export function applyTemplateDimensions(
  catalog: ClassificationCatalog,
  rates: ClassificationValueRates[],
  currency: string | null,
  template: Pick<ClassificationTemplate, "currency" | "dimensions">,
  createId: () => string = () => crypto.randomUUID(),
  policy: TemplateConflictPolicy = "keep",
): {
  catalog: ClassificationCatalog;
  rates: ClassificationValueRates[];
  currency: string | null;
  conflicts: TemplateConflict[];
  /** Conflicts whose existing price "replace" removes. */
  lostPrices: TemplateConflict[];
  pricesSkipped: boolean;
} {
  const { dimensions } = template;
  if (!validTemplateDimensions(dimensions) || !validCurrency(template.currency))
    throw new Error("This template is invalid.");
  const next = catalog.dimensions.map((dimension) => ({
    ...dimension,
    values: [...dimension.values],
  }));
  let changed = false;
  const ids = new Set(
    catalog.dimensions.flatMap((dimension) => [
      dimension.id,
      ...dimension.values.map((value) => value.id),
    ]),
  );
  function newId() {
    const id = createId();
    if (!id || ids.has(id))
      throw new Error("Could not create unique classification IDs. Try again.");
    ids.add(id);
    return id;
  }
  const incoming: {
    id: string;
    dimension: string;
    value: string;
    rates: ClassificationTemplateRates;
  }[] = [];
  for (const source of dimensions) {
    const matches = next.filter(
      (dimension) => classificationNameKey(dimension.name) === classificationNameKey(source.name),
    );
    if (matches.length > 1)
      throw new Error("Rename duplicate project dimensions before applying a template.");
    let target = matches[0];
    if (target?.archived)
      throw new Error(`Restore dimension “${target.name}” before applying this template.`);
    if (!target) {
      target = { id: newId(), name: source.name, archived: false, values: [] };
      next.push(target);
      changed = true;
    }
    for (const name of source.values) {
      const values = target.values.filter(
        (value) => classificationNameKey(value.name) === classificationNameKey(name),
      );
      if (values.length > 1)
        throw new Error("Rename duplicate project values before applying a template.");
      if (values[0]?.archived)
        throw new Error(
          `Restore value “${values[0].name}” in “${target.name}” before applying this template.`,
        );
      let match = values[0];
      if (!match) {
        match = { id: newId(), name, archived: false };
        target.values.push(match);
        changed = true;
      }
      const entry = source.rates.find((item) => item.value === name);
      if (entry)
        incoming.push({ id: match.id, dimension: target.name, value: match.name, rates: entry });
    }
  }
  // A project with no currency and no prices adopts the template's; otherwise currencies must match.
  const adopt = currency === null && !rates.some((entry) => entry.price);
  const pricesApply = adopt || template.currency === currency;
  const byId = new Map(ratesByValueId(rates));
  const conflicts: TemplateConflict[] = [];
  const lostPrices: TemplateConflict[] = [];
  let pricesSkipped = false;
  let ratesChanged = false;
  for (const { id, dimension, value, rates: source } of incoming) {
    const existing = byId.get(id);
    let price = source.price;
    if (!pricesApply) {
      pricesSkipped ||= price !== null;
      price = existing?.price ?? null;
    }
    if (!hasValidRates(source.derivation, price, source.wastePercent, source.slopeFactor)) {
      price = null;
    }
    if (!source.derivation && !price) continue;
    const entry = canonicalRates(
      id,
      source.derivation,
      price,
      source.wastePercent,
      source.slopeFactor,
    );
    if (existing) {
      const current = canonicalRates(
        id,
        existing.derivation,
        existing.price,
        existing.wastePercent,
        existing.slopeFactor,
      );
      if (JSON.stringify(current) === JSON.stringify(entry)) continue;
      conflicts.push({ dimension, value });
      if (current.price && !entry.price) lostPrices.push({ dimension, value });
      if (policy === "keep") continue;
    }
    byId.set(id, entry);
    ratesChanged = true;
  }
  return {
    catalog: changed ? { dimensions: next } : catalog,
    rates: ratesChanged
      ? next.flatMap((dimension) => dimension.values.flatMap((value) => byId.get(value.id) ?? []))
      : rates,
    currency:
      adopt && [...byId.values()].some((entry) => entry.price) ? template.currency : currency,
    conflicts,
    lostPrices,
    pricesSkipped,
  };
}
