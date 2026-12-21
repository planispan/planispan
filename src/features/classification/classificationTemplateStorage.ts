import type { ClassificationCatalog, ClassificationValueRates } from "../../types/domain";
import { canonicalRates, ratesByValueId } from "../../utils/classificationRates";
import {
  type ClassificationTemplate,
  type ClassificationTemplateDimension,
  validNames,
  validCurrency,
  validTemplateDimensions,
} from "./classificationTemplates";

export const CLASSIFICATION_TEMPLATES_STORAGE_KEY = "plan-measure.classification-templates";

/** Active structure plus the rates of active values. */
export function templateDimensions(
  catalog: ClassificationCatalog,
  rates: readonly ClassificationValueRates[],
): ClassificationTemplateDimension[] {
  const byId = ratesByValueId(rates);
  return catalog.dimensions
    .filter((dimension) => !dimension.archived)
    .map((dimension) => {
      const values = dimension.values.filter((value) => !value.archived);
      return {
        name: dimension.name,
        values: values.map((value) => value.name),
        rates: values.flatMap((value) => {
          const entry = byId.get(value.id);
          if (!entry) return [];
          const { derivation, price, wastePercent, slopeFactor } = canonicalRates(
            value.id,
            entry.derivation,
            entry.price,
            entry.wastePercent,
            entry.slopeFactor,
          );
          return {
            value: value.name,
            derivation,
            price,
            ...(wastePercent !== undefined ? { wastePercent } : {}),
            ...(slopeFactor !== undefined ? { slopeFactor } : {}),
          };
        }),
      };
    });
}

/** Version 1 templates carried no rates or currency. */
function upgradeTemplateV1(template: unknown): unknown {
  if (!template || typeof template !== "object" || !("dimensions" in template)) return template;
  const { dimensions } = template;
  return {
    ...template,
    currency: null,
    dimensions: Array.isArray(dimensions)
      ? dimensions.map((dimension) =>
          dimension && typeof dimension === "object" ? { ...dimension, rates: [] } : dimension,
        )
      : dimensions,
  };
}

export function readClassificationTemplates(): {
  templates: ClassificationTemplate[];
  error: string | null;
} {
  try {
    const raw = window.localStorage.getItem(CLASSIFICATION_TEMPLATES_STORAGE_KEY);
    if (!raw) return { templates: [], error: null };
    const data: unknown = JSON.parse(raw);
    if (
      !data ||
      typeof data !== "object" ||
      !("version" in data) ||
      (data.version !== 1 && data.version !== 2) ||
      !("templates" in data) ||
      !Array.isArray(data.templates)
    ) {
      throw new Error("Invalid template library");
    }
    const templates: ClassificationTemplate[] = (
      data.version === 1 ? data.templates.map(upgradeTemplateV1) : data.templates
    ) as ClassificationTemplate[];
    if (
      !templates.every(
        (template) =>
          template &&
          typeof template === "object" &&
          typeof template.id === "string" &&
          !!template.id &&
          validCurrency(template.currency) &&
          validTemplateDimensions(template.dimensions),
      ) ||
      !validNames(templates.map((template) => template.name)) ||
      new Set(templates.map((template) => template.id)).size !== templates.length
    ) {
      throw new Error("Invalid template library");
    }
    return { templates, error: null };
  } catch {
    return {
      templates: [],
      error: "Saved templates could not be loaded. Your project is still available.",
    };
  }
}

export function writeClassificationTemplates(templates: ClassificationTemplate[]): string | null {
  try {
    window.localStorage.setItem(
      CLASSIFICATION_TEMPLATES_STORAGE_KEY,
      JSON.stringify({ version: 2, templates }),
    );
    return null;
  } catch {
    return "Templates could not be saved. Check your browser storage and try again.";
  }
}
